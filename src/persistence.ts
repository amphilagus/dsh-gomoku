import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { mkdir, open, readFile, rename, unlink } from 'node:fs/promises'
import { basename, join } from 'node:path'
import {
  assertMatchEvent,
  verifyEvent,
  type LastFiveMark,
  type MatchEvent,
  type MatchOutcome,
  type PlayerRecord,
  type SpectatorView,
} from 'dsh-gaming-protocol'
import type { EngineState, Seat } from './engine.ts'
import type { GomokuPlyEvent } from './threats.ts'
import { BOARD_SIZE, GOMOKU_RULES_VERSION, GOMOKU_SLUG } from './version.ts'

export interface PersistedRosterEntry {
  seat: Seat
  playerId: string
  username?: string
  record?: PlayerRecord
  wins?: number
  losses?: number
  draws?: number
  lastFive?: LastFiveMark[]
}

export interface FinalSpectatorView extends SpectatorView {
  roster?: PersistedRosterEntry[]
}

export type SignedMatchEvent = MatchEvent & { sig: string }

export interface PersistedEndedMatch {
  formatVersion: 1
  finalState: {
    matchId: string
    gameId: string
    gameSlug: string
    status: 'ended'
    spectatorUrl: string
    engine: EngineState
    outcome: MatchOutcome
    ticketSeats: Array<{ seat: string; playerId: string }>
    roles: Array<{ role: Seat; playerId: string }>
    roster: PersistedRosterEntry[]
    eventsBySeat: Array<{ seat: Seat; events: GomokuPlyEvent[] }>
    departureIds: string[]
  }
  spectator: FinalSpectatorView
  outbox: {
    event: SignedMatchEvent
    delivered: boolean
  }
}

function recordName(matchId: string): string {
  return `${createHash('sha256').update(matchId).digest('hex')}.json`
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

function assertEngine(engine: EngineState): void {
  if (!engine || !Array.isArray(engine.board) || engine.board.length !== BOARD_SIZE) {
    throw new Error('invalid persisted gomoku board')
  }
  for (const row of engine.board) {
    if (!Array.isArray(row) || row.length !== BOARD_SIZE || row.some((cell) => cell !== 0 && cell !== 1 && cell !== 2)) {
      throw new Error('invalid persisted gomoku board')
    }
  }
  if (!Number.isInteger(engine.plyCount) || engine.plyCount < 0 || engine.toMove !== null) {
    throw new Error('invalid persisted terminal engine')
  }
}

function assertRows(
  rows: Array<{ seat?: string; role?: Seat; playerId?: string }>,
  key: 'seat' | 'role',
): void {
  if (!Array.isArray(rows) || rows.length !== 2) throw new Error('invalid persisted gomoku seats')
  const ids = new Set<string>()
  const players = new Set<string>()
  for (const row of rows) {
    const id = row[key]
    if (!id || !row.playerId || ids.has(id) || players.has(row.playerId)) {
      throw new Error('invalid persisted gomoku seats')
    }
    ids.add(id)
    players.add(row.playerId)
  }
}

function parseRecord(secret: string, text: string, source: string): PersistedEndedMatch {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new Error(`invalid persisted gomoku JSON: ${source}`)
  }
  if (!value || typeof value !== 'object') throw new Error(`invalid persisted gomoku record: ${source}`)
  const record = value as PersistedEndedMatch
  const state = record.finalState
  if (
    record.formatVersion !== 1
    || !state
    || state.status !== 'ended'
    || !state.matchId
    || !state.gameId
    || state.gameSlug !== GOMOKU_SLUG
    || !state.spectatorUrl
    || !state.outcome
  ) {
    throw new Error(`invalid persisted gomoku record: ${source}`)
  }
  assertEngine(state.engine)
  assertRows(state.ticketSeats, 'seat')
  assertRows(state.roles, 'role')
  const ticketPlayers = new Set(state.ticketSeats.map((row) => row.playerId))
  if (state.roles.some((row) => !ticketPlayers.has(row.playerId))) {
    throw new Error(`inconsistent persisted gomoku participants: ${source}`)
  }
  if (!Array.isArray(state.roster) || !Array.isArray(state.eventsBySeat) || !Array.isArray(state.departureIds)) {
    throw new Error(`invalid persisted gomoku state: ${source}`)
  }
  if (
    !record.spectator
    || record.spectator.matchId !== state.matchId
    || record.spectator.status !== 'ended'
    || record.spectator.spectatorUrl !== state.spectatorUrl
    || !sameJson(record.spectator.observation, {
      kind: 'gomoku',
      rulesVersion: GOMOKU_RULES_VERSION,
      size: BOARD_SIZE,
      board: state.engine.board,
      toMove: state.engine.toMove,
      lastMove: state.engine.lastMove,
    })
    || !sameJson(record.spectator.ended, state.outcome)
  ) {
    throw new Error(`inconsistent persisted gomoku spectator: ${source}`)
  }
  if (!record.outbox || typeof record.outbox.delivered !== 'boolean' || !record.outbox.event?.sig) {
    throw new Error(`invalid persisted gomoku outbox: ${source}`)
  }
  const event = verifyEvent(secret, record.outbox.event)
  assertMatchEvent(event, { requireCompleteOutcome: true })
  const expectedSeats = state.ticketSeats.map((row) => ({
    ...row,
    role: state.roles.find((role) => role.playerId === row.playerId)?.role,
  }))
  if (
    event.kind !== 'match_ended'
    || event.matchId !== state.matchId
    || event.gameId !== state.gameId
    || event.gameSlug !== state.gameSlug
    || event.rulesVersion !== GOMOKU_RULES_VERSION
    || event.spectatorUrl !== state.spectatorUrl
    || event.plyCount !== state.engine.plyCount
    || !sameJson(event.seats, expectedSeats)
    || !sameJson(event.outcome, state.outcome)
  ) {
    throw new Error(`inconsistent persisted gomoku event: ${source}`)
  }
  return record
}

async function syncDirectory(path: string): Promise<void> {
  const handle = await open(path, 'r')
  try {
    await handle.sync()
  } finally {
    await handle.close()
  }
}

export class GomokuPersistence {
  readonly endedDir: string

  constructor(readonly dataDir: string, private readonly secret: string) {
    this.endedDir = join(dataDir, 'ended')
    mkdirSync(this.endedDir, { recursive: true })
  }

  loadAll(): PersistedEndedMatch[] {
    const records: PersistedEndedMatch[] = []
    for (const name of readdirSync(this.endedDir).filter((entry) => entry.endsWith('.json')).sort()) {
      const path = join(this.endedDir, name)
      records.push(parseRecord(this.secret, readFileSync(path, 'utf8'), path))
    }
    return records
  }

  async write(record: PersistedEndedMatch): Promise<void> {
    parseRecord(this.secret, JSON.stringify(record), record.finalState.matchId)
    await mkdir(this.endedDir, { recursive: true })
    const path = join(this.endedDir, recordName(record.finalState.matchId))
    const tempPath = join(this.endedDir, `.${basename(path)}.${process.pid}.${randomUUID()}.tmp`)
    let handle
    try {
      handle = await open(tempPath, 'wx', 0o600)
      await handle.writeFile(`${JSON.stringify(record)}\n`, 'utf8')
      await handle.sync()
      await handle.close()
      handle = undefined
      await rename(tempPath, path)
      try {
        await syncDirectory(this.endedDir)
      } catch (err) {
        // The fsynced file has already crossed the atomic rename commit point.
        // Some filesystems do not support directory fsync; keep memory aligned with the visible record.
        console.warn(`gomoku persistence directory sync failed for ${path}`, err)
      }
    } catch (err) {
      await handle?.close().catch(() => undefined)
      await unlink(tempPath).catch(() => undefined)
      throw err
    }
  }

  async markDelivered(matchId: string): Promise<void> {
    const path = join(this.endedDir, recordName(matchId))
    const record = parseRecord(this.secret, await readFile(path, 'utf8'), path)
    if (record.outbox.delivered) return
    record.outbox.delivered = true
    await this.write(record)
  }
}
