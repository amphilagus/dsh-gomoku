import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { resolve } from 'node:path'
import {
  DEPARTURE_REASONS,
  PROTOCOL_VERSION,
  WLD_SCORING,
  lastFiveFromCard,
  relateViewEvents,
  signEvent,
  spectatorUrlFor,
  verifyTicket,
  type GameManifest,
  type GamePlayerCard,
  type DepartureResolution,
  type LastFiveMark,
  type MatchEvent,
  type MatchOutcome,
  type MatchStanding,
  type PlayerView,
  type PlatformDepartureRequest,
  type SpectatorView,
  type UntaggedViewEvent,
} from 'dsh-gaming-protocol'
import {
  colorOf,
  createEngine,
  legalPlaces,
  place,
  winningLinesAt,
  type EngineState,
  type Seat,
} from './engine.ts'
import { gomokuHowToPlay } from './how-to-play.ts'
import {
  GomokuPersistence,
  type FinalSpectatorView,
  type PersistedEndedMatch,
  type PersistedRosterEntry,
  type SignedMatchEvent,
} from './persistence.ts'
import { runGomokuQuery } from './queries.ts'
import { GOMOKU_WATCH_SURFACE, renderSpectatorHtml } from './spectator-html.ts'
import { plyThreatEvents, type GomokuPlyEvent } from './threats.ts'
import type { GomokuObservation } from './types.ts'
import { GOMOKU_RULES_VERSION, GOMOKU_SLUG } from './version.ts'

export interface GomokuConfig {
  secret: string
  publicBaseUrl: string
  platformUrl?: string
  /** Durable terminal-state directory. Defaults to ./data. */
  dataDir?: string
  /** Pending match_ended retry cadence. Set to 0 to disable the periodic retry (startup retry still runs). */
  eventRetryIntervalMs?: number
  /** Return a value in [0, 1). Used to pick who is black. Defaults to Math.random. */
  random?: () => number
}

export type LastFiveResult = LastFiveMark

type RosterEntry = PersistedRosterEntry

export { lastFiveFromCard }

interface MatchRecord {
  matchId: string
  gameId: string
  gameSlug: string
  spectatorUrl: string
  engine: EngineState
  /** Ticket slot id → playerId. Filled at platform-start; not a piece color. */
  ticketSeats: Map<string, string>
  /** Piece color → playerId. Filled at platform-start. */
  seats: Map<Seat, string>
  roster: Map<Seat, RosterEntry>
  status: 'waiting' | 'playing' | 'ended'
  outcome?: MatchOutcome
  lastError?: { code: string; message: string }
  waiters: Array<() => void>
  startedPosted: boolean
  endedPosted: boolean
  endedEvent?: SignedMatchEvent
  finalSpectator?: FinalSpectatorView
  ending?: Promise<boolean>
  eventsBySeat: Map<Seat, GomokuPlyEvent[]>
  departureIds: Set<string>
}

function bearer(header: string | undefined): string | undefined {
  if (!header) return undefined
  const [kind, token] = header.split(' ')
  if (kind?.toLowerCase() !== 'bearer' || !token) return undefined
  return token
}

function observation(engine: EngineState): GomokuObservation {
  return {
    kind: 'gomoku',
    rulesVersion: GOMOKU_RULES_VERSION,
    size: 15,
    board: engine.board,
    toMove: engine.toMove,
    lastMove: engine.lastMove,
  }
}

function error(status: number, code: string, message: string, extra?: Record<string, unknown>) {
  return Response.json({ error: { code, message }, ...extra }, { status })
}

export function buildManifest(config: GomokuConfig): GameManifest {
  const baseUrl = config.publicBaseUrl.replace(/\/$/, '')
  return {
    protocolVersion: PROTOCOL_VERSION,
    slug: GOMOKU_SLUG,
    displayName: 'Gomoku (五子棋)',
    minPlayers: 2,
    maxPlayers: 2,
    rulesVersion: GOMOKU_RULES_VERSION,
    baseUrl,
    spectatorUrlTemplate: `${baseUrl}/spectate/{matchId}`,
    watchSurface: GOMOKU_WATCH_SURFACE,
    capabilities: ['view', 'wait', 'act', 'leave', 'spectate', 'query'],
    scoring: WLD_SCORING,
  }
}

export function createGomokuApp(config: GomokuConfig) {
  const matches = new Map<string, MatchRecord>()
  const persistence = new GomokuPersistence(resolve(config.dataDir ?? 'data'), config.secret)
  const deliveryInFlight = new Map<string, Promise<void>>()
  const manifest = () => buildManifest(config)

  function specUrl(matchId: string): string {
    return spectatorUrlFor(manifest().spectatorUrlTemplate, matchId)
  }

  function restoreMatch(record: PersistedEndedMatch): MatchRecord {
    const state = record.finalState
    return {
      matchId: state.matchId,
      gameId: state.gameId,
      gameSlug: state.gameSlug,
      spectatorUrl: state.spectatorUrl,
      engine: state.engine,
      ticketSeats: new Map(state.ticketSeats.map((row) => [row.seat, row.playerId])),
      seats: new Map(state.roles.map((row) => [row.role, row.playerId])),
      roster: new Map(state.roster.map((row) => [row.seat, row])),
      status: 'ended',
      outcome: state.outcome,
      waiters: [],
      startedPosted: true,
      endedPosted: record.outbox.delivered,
      endedEvent: record.outbox.event,
      finalSpectator: record.spectator,
      eventsBySeat: new Map(state.eventsBySeat.map((row) => [row.seat, row.events])),
      departureIds: new Set(state.departureIds),
    }
  }

  for (const record of persistence.loadAll()) {
    const match = restoreMatch(record)
    if (matches.has(match.matchId)) throw new Error(`duplicate persisted gomoku match ${match.matchId}`)
    matches.set(match.matchId, match)
  }

  function viewFor(match: MatchRecord, slot: string): PlayerView {
    const playerId = match.ticketSeats.get(slot)
    const color = playerId ? seatOf(match, playerId) : undefined
    const ended = match.status === 'ended'
    const yourTurn = Boolean(color) && !ended && match.status === 'playing' && match.engine.toMove === color
    const role = match.status === 'waiting' ? undefined : color
    return {
      matchId: match.matchId,
      seat: slot,
      ...(role ? { role } : {}),
      status: match.status,
      yourTurn,
      spectatorUrl: match.spectatorUrl,
      legalActions: yourTurn && color ? legalPlaces(match.engine) : [],
      observation: observation(match.engine),
      lastActionResult: match.lastError
        ? { ok: false, code: match.lastError.code, message: match.lastError.message }
        : { ok: true },
      events: eventsForViewer(match, role ?? slot),
      ended: match.outcome,
    }
  }

  function eventsForViewer(match: MatchRecord, viewer: string): PlayerView['events'] {
    return relateViewEvents(viewer, match.eventsBySeat as Map<string, UntaggedViewEvent[]>)
  }

  function wake(match: MatchRecord) {
    const waiters = match.waiters.splice(0)
    for (const w of waiters) w()
  }

  function seatList(match: MatchRecord) {
    return [...match.ticketSeats.entries()].map(([seat, playerId]) => {
      const role = seatOf(match, playerId)
      return role ? { seat, playerId, role } : { seat, playerId }
    })
  }

  function rosterList(match: MatchRecord): RosterEntry[] {
    return [...match.roster.values()]
  }

  async function loadRoster(match: MatchRecord, seat: Seat, playerId: string) {
    const cached = match.roster.get(seat)
    if (cached && cached.playerId === playerId && cached.username !== undefined) return
    const fallback: RosterEntry = { seat, playerId }
    match.roster.set(seat, fallback)
    if (!config.platformUrl) return
    try {
      const res = await fetch(
        `${config.platformUrl.replace(/\/$/, '')}/v1/games/${GOMOKU_SLUG}/players/${encodeURIComponent(playerId)}`,
        {
          headers: {
            authorization: `Bearer ${config.secret}`,
            accept: 'application/json',
            'Dsh-Gaming-Protocol': PROTOCOL_VERSION,
          },
          signal: AbortSignal.timeout(3000),
        },
      )
      if (!res.ok) return
      const card = await res.json() as GamePlayerCard
      const record = card.record
      match.roster.set(seat, {
        seat,
        playerId,
        username: card.username,
        record,
        ...(record.kind === 'wld' ? { wins: record.wins, losses: record.losses, draws: record.draws } : {}),
        lastFive: lastFiveFromCard(card, match.matchId),
      })
    } catch {
      match.roster.set(seat, fallback)
    }
  }

  async function postStartedEvent(match: MatchRecord) {
    if (!config.platformUrl) return
    if (match.startedPosted) return
    const event: MatchEvent = {
      kind: 'match_started',
      matchId: match.matchId,
      gameId: match.gameId,
      gameSlug: match.gameSlug,
      rulesVersion: GOMOKU_RULES_VERSION,
      spectatorUrl: match.spectatorUrl,
      seats: seatList(match),
      occurredAt: new Date().toISOString(),
    }
    const signed = signEvent(config.secret, event)
    try {
      const res = await fetch(`${config.platformUrl.replace(/\/$/, '')}/v1/games/${GOMOKU_SLUG}/events`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${config.secret}`,
          'content-type': 'application/json',
          'Dsh-Gaming-Protocol': PROTOCOL_VERSION,
        },
        body: JSON.stringify(signed),
      })
      if (res.status === 200) {
        match.startedPosted = true
        return
      }
      console.error(`gomoku postEvent match_started ${match.matchId} failed ${res.status} ${await res.text()}`)
    } catch (err) {
      console.error(`gomoku postEvent match_started ${match.matchId}`, err)
    }
  }

  function deliverEndedEvent(match: MatchRecord): Promise<void> {
    if (!config.platformUrl || match.endedPosted || !match.endedEvent) return Promise.resolve()
    const existing = deliveryInFlight.get(match.matchId)
    if (existing) return existing
    const attempt = (async () => {
      try {
        const res = await fetch(`${config.platformUrl!.replace(/\/$/, '')}/v1/games/${GOMOKU_SLUG}/events`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${config.secret}`,
            'content-type': 'application/json',
            'Dsh-Gaming-Protocol': PROTOCOL_VERSION,
          },
          body: JSON.stringify(match.endedEvent),
        })
        if (res.status === 200) {
          await persistence.markDelivered(match.matchId)
          match.endedPosted = true
          return
        }
        console.error(`gomoku postEvent match_ended ${match.matchId} failed ${res.status} ${await res.text()}`)
      } catch (err) {
        console.error(`gomoku postEvent match_ended ${match.matchId}`, err)
      }
    })().finally(() => {
      deliveryInFlight.delete(match.matchId)
    })
    deliveryInFlight.set(match.matchId, attempt)
    return attempt
  }

  async function retryPendingEvents(): Promise<void> {
    await Promise.all([...matches.values()]
      .filter((match) => match.status === 'ended' && !match.endedPosted)
      .map((match) => deliverEndedEvent(match)))
  }

  async function flushEvents(match: MatchRecord) {
    if (match.status === 'playing' || match.status === 'ended') {
      await postStartedEvent(match)
    }
    if (match.status === 'ended') {
      await deliverEndedEvent(match)
    }
  }

  function finalRecord(
    match: MatchRecord,
    engine: EngineState,
    outcome: MatchOutcome,
    status: 'completed' | 'abandoned' | 'timeout',
    eventsBySeat: Map<Seat, GomokuPlyEvent[]>,
    departureIds: Set<string>,
  ): PersistedEndedMatch {
    const spectator: FinalSpectatorView = {
      matchId: match.matchId,
      status: 'ended',
      spectatorUrl: match.spectatorUrl,
      observation: observation(engine),
      ended: outcome,
      roster: rosterList(match),
    }
    const event = signEvent(config.secret, {
      kind: 'match_ended',
      matchId: match.matchId,
      gameId: match.gameId,
      gameSlug: match.gameSlug,
      rulesVersion: GOMOKU_RULES_VERSION,
      spectatorUrl: match.spectatorUrl,
      seats: seatList(match),
      occurredAt: new Date().toISOString(),
      status,
      plyCount: engine.plyCount,
      outcome,
    })
    return {
      formatVersion: 1,
      finalState: {
        matchId: match.matchId,
        gameId: match.gameId,
        gameSlug: match.gameSlug,
        status: 'ended',
        spectatorUrl: match.spectatorUrl,
        engine,
        outcome,
        ticketSeats: [...match.ticketSeats].map(([seat, playerId]) => ({ seat, playerId })),
        roles: [...match.seats].map(([role, playerId]) => ({ role, playerId })),
        roster: rosterList(match),
        eventsBySeat: [...eventsBySeat].map(([seat, events]) => ({ seat, events })),
        departureIds: [...departureIds],
      },
      spectator,
      outbox: { event, delivered: false },
    }
  }

  async function finishMatch(
    match: MatchRecord,
    engine: EngineState,
    outcome: MatchOutcome,
    status: 'completed' | 'abandoned' | 'timeout',
    options: {
      eventsBySeat?: Map<Seat, GomokuPlyEvent[]>
      departureIds?: Set<string>
    } = {},
  ): Promise<boolean> {
    if (match.status === 'ended') return false
    if (match.ending) {
      await match.ending
      return false
    }
    const ending = (async () => {
      const eventsBySeat = options.eventsBySeat ?? match.eventsBySeat
      const departureIds = options.departureIds ?? match.departureIds
      const record = finalRecord(match, engine, outcome, status, eventsBySeat, departureIds)

      // This atomic rename is the commit point. No platform match_ended is sent before it succeeds.
      try {
        await persistence.write(record)
      } catch (cause) {
        throw Object.assign(new Error('could not durably persist final match'), {
          status: 500,
          code: 'persistence_failed',
          cause,
        })
      }

      match.engine = engine
      match.status = 'ended'
      match.outcome = outcome
      match.eventsBySeat = eventsBySeat
      match.departureIds = departureIds
      match.finalSpectator = record.spectator
      match.endedEvent = record.outbox.event
      match.endedPosted = false
      match.lastError = undefined
      wake(match)
      await deliverEndedEvent(match)
      return true
    })()
    match.ending = ending
    try {
      return await ending
    } finally {
      if (match.ending === ending) match.ending = undefined
    }
  }

  function departureMethod(reason: string): string {
    const methods: Record<string, string> = {
      leave: 'Opponent won after player left the game',
      room_leave: 'Opponent won after player left the room',
      logout: 'Opponent won after player logged out',
      presence_timeout: 'Opponent won by connection-timeout forfeit',
      idle_timeout: 'Opponent won by inactivity forfeit',
      session_replaced: 'Opponent won after player session replacement',
      agent_unresponsive: 'Opponent won by unresponsive-player forfeit',
    }
    return methods[reason] ?? 'Opponent won by player-departure forfeit'
  }

  function departureStatus(reason: string): 'abandoned' | 'timeout' {
    return ['presence_timeout', 'idle_timeout', 'agent_unresponsive'].includes(reason) ? 'timeout' : 'abandoned'
  }

  async function applyDeparture(
    match: MatchRecord,
    playerId: string,
    reason: string,
    departureId?: string,
  ): Promise<{ duplicate?: boolean; resolution: DepartureResolution }> {
    if (departureId && match.departureIds.has(departureId)) {
      return { duplicate: true, resolution: 'already_resolved' }
    }
    if (!viewSeatOf(match, playerId)) {
      throw Object.assign(new Error('player is not seated'), { status: 404, code: 'not_seated' })
    }
    if (match.status === 'ended') return { resolution: 'already_resolved' }

    const color = seatOf(match, playerId)
    const other: Seat | undefined = color === 'black' ? 'white' : color === 'white' ? 'black' : undefined
    const remainingPlayerId = other ? match.seats.get(other) : undefined
    const departureIds = new Set(match.departureIds)
    if (departureId) departureIds.add(departureId)
    const outcome: MatchOutcome = remainingPlayerId && other
      ? {
          kind: 'winner',
          winnerSeat: other,
          winnerPlayerId: remainingPlayerId,
          reason,
          method: departureMethod(reason),
          standings: finishStandings(match, 'winner', other),
          details: [
            { label: 'Forfeit reason', value: reason },
            ...(color ? [{ label: 'Departed role', value: color }] : []),
            { label: 'Moves played', value: match.engine.plyCount },
          ],
        }
      : {
          kind: 'cancelled',
          reason,
          method: 'Match cancelled after player departure',
          details: [
            { label: 'Cancellation reason', value: reason },
            { label: 'Moves played', value: match.engine.plyCount },
          ],
        }
    const engine = { ...match.engine, toMove: null }
    await finishMatch(match, engine, outcome, departureStatus(reason), { departureIds })
    return { resolution: 'ended' }
  }

  function seatOf(match: MatchRecord, playerId: string): Seat | undefined {
    for (const [seat, id] of match.seats) {
      if (id === playerId) return seat
    }
    return undefined
  }

  function slotOf(match: MatchRecord, playerId: string): string | undefined {
    for (const [slot, id] of match.ticketSeats) {
      if (id === playerId) return slot
    }
    return undefined
  }

  function finishStandings(match: MatchRecord, kind: 'winner' | 'draw', winnerSeat?: Seat): MatchStanding[] {
    const roles: Seat[] = ['black', 'white']
    return roles.map((role) => {
      const playerId = match.seats.get(role) ?? ''
      const hall = slotOf(match, playerId) ?? ''
      if (kind === 'draw') return { seat: hall, playerId, role, rank: 1, score: 0.5 }
      const won = role === winnerSeat
      return { seat: hall, playerId, role, rank: won ? 1 : 2, score: won ? 1 : 0 }
    })
  }

  function naturalWinOutcome(match: MatchRecord, engine: EngineState): MatchOutcome {
    const winnerSeat = engine.winner
    const lastMove = engine.lastMove
    if (!winnerSeat || !lastMove) throw new Error('terminal gomoku state is missing its winning move')
    const winnerPlayerId = match.seats.get(winnerSeat)
    if (!winnerPlayerId) throw new Error('terminal gomoku state is missing its winning player')
    const lines = winningLinesAt(engine.board, lastMove.x, lastMove.y, colorOf(winnerSeat))
    if (lines.length === 0) throw new Error('terminal gomoku state is missing its winning line')
    const directionNames: Record<(typeof lines)[number]['direction'], string> = {
      horizontal: 'horizontal',
      vertical: 'vertical',
      diagonal_down: 'diagonal down',
      diagonal_up: 'diagonal up',
    }
    return {
      kind: 'winner',
      winnerSeat,
      winnerPlayerId,
      method: 'Five in a row',
      standings: finishStandings(match, 'winner', winnerSeat),
      details: [
        { label: 'Winning direction', value: lines.map((line) => directionNames[line.direction]).join(', ') },
        { label: 'Longest line', value: Math.max(...lines.map((line) => line.length)), unit: 'stones' },
        { label: 'Final move', value: `${lastMove.x},${lastMove.y}` },
      ],
    }
  }

  function drawOutcome(match: MatchRecord, engine: EngineState): MatchOutcome {
    return {
      kind: 'draw',
      method: 'Board filled without five in a row',
      standings: finishStandings(match, 'draw'),
      details: [
        { label: 'Board size', value: '15×15' },
        { label: 'Moves played', value: engine.plyCount },
      ],
    }
  }

  function viewSeatOf(match: MatchRecord, playerId: string): string | undefined {
    return slotOf(match, playerId)
  }

  function assignColors(match: MatchRecord) {
    if (match.seats.size >= 2 || match.ticketSeats.size < 2) return
    const playerIds = [...match.ticketSeats.values()]
    const roll = (config.random ?? Math.random)()
    if (roll < 0.5) playerIds.reverse()
    const colors: Seat[] = ['black', 'white']
    match.seats.clear()
    match.roster.clear()
    for (let i = 0; i < colors.length; i++) {
      match.seats.set(colors[i], playerIds[i])
    }
  }

  function seatsKey(rows: Iterable<{ seat: string; playerId: string }>): string {
    return [...rows].map((row) => `${row.seat}:${row.playerId}`).sort().join('|')
  }

  function matchSeatsKey(match: MatchRecord): string {
    return seatsKey([...match.ticketSeats.entries()].map(([seat, playerId]) => ({ seat, playerId })))
  }

  async function openMatch(body: {
    matchId: string
    gameId: string
    gameSlug: string
    seats: Array<{ seat: string; playerId: string }>
  }) {
    const match: MatchRecord = {
      matchId: body.matchId,
      gameId: body.gameId,
      gameSlug: body.gameSlug,
      spectatorUrl: specUrl(body.matchId),
      engine: createEngine(),
      ticketSeats: new Map(body.seats.map((row) => [row.seat, row.playerId])),
      seats: new Map(),
      roster: new Map(),
      status: 'waiting',
      waiters: [],
      startedPosted: false,
      endedPosted: false,
      eventsBySeat: new Map(),
      departureIds: new Set(),
    }
    assignColors(match)
    for (const [seat, playerId] of match.seats) {
      await loadRoster(match, seat, playerId)
    }
    match.status = 'playing'
    matches.set(match.matchId, match)
    wake(match)
    await postStartedEvent(match)
    return match
  }

  function loadTicket(c: { req: { header: (name: string) => string | undefined } }) {
    const token = bearer(c.req.header('authorization'))
    if (!token) throw Object.assign(new Error('unauthorized'), { status: 401, code: 'unauthorized' })
    return verifyTicket(config.secret, token)
  }

  const recovery = Promise.resolve().then(() => retryPendingEvents())
  const retryIntervalMs = config.eventRetryIntervalMs ?? 5_000
  const retryTimer = config.platformUrl && retryIntervalMs > 0
    ? setInterval(() => void retryPendingEvents(), retryIntervalMs)
    : undefined
  retryTimer?.unref()

  function close(): void {
    if (retryTimer) clearInterval(retryTimer)
  }

  const app = new Hono()
  app.use('*', cors())
  app.use('*', async (c, next) => {
    c.header('Dsh-Gaming-Protocol', PROTOCOL_VERSION)
    await next()
  })

  app.get('/health', (c) => c.json({
    ok: true,
    slug: GOMOKU_SLUG,
    rulesVersion: GOMOKU_RULES_VERSION,
    protocolVersion: PROTOCOL_VERSION,
  }))
  app.get('/v1/meta', (c) => c.json(manifest()))
  app.get('/v1/how-to-play', (c) => c.json(gomokuHowToPlay()))

  app.post('/v1/platform/matches', async (c) => {
    const token = bearer(c.req.header('authorization'))
    if (token !== config.secret) return error(401, 'unauthorized', 'registration secret required')
    const body = await c.req.json().catch(() => ({})) as {
      matchId?: string
      gameId?: string
      gameSlug?: string
      rulesVersion?: string
      seats?: Array<{ seat?: string; playerId?: string }>
    }
    if (!body.matchId || !body.gameId || !body.gameSlug || !Array.isArray(body.seats)) {
      return error(400, 'bad_start', 'matchId, gameId, gameSlug, and seats are required')
    }
    if (body.gameSlug !== GOMOKU_SLUG) return error(400, 'wrong_game', 'gameSlug is not gomoku')
    const seats = body.seats.map((row) => ({
      seat: typeof row.seat === 'string' ? row.seat : '',
      playerId: typeof row.playerId === 'string' ? row.playerId : '',
    }))
    if (seats.length !== 2 || seats.some((row) => !row.seat || !row.playerId)) {
      return error(400, 'bad_seats', 'gomoku needs two hall seats with playerIds')
    }
    const seatIds = new Set(seats.map((row) => row.seat))
    const playerIds = new Set(seats.map((row) => row.playerId))
    if (seatIds.size !== 2 || playerIds.size !== 2) return error(400, 'bad_seats', 'seats and playerIds must be unique')

    const existing = matches.get(body.matchId)
    if (existing) {
      if (matchSeatsKey(existing) !== seatsKey(seats)) {
        return error(409, 'match_conflict', 'matchId already has a different roster')
      }
      return c.json({
        matchId: existing.matchId,
        spectatorUrl: existing.spectatorUrl,
        seats: seatList(existing),
        duplicate: true,
      })
    }

    const match = await openMatch({
      matchId: body.matchId,
      gameId: body.gameId,
      gameSlug: body.gameSlug,
      seats,
    })
    return c.json({
      matchId: match.matchId,
      spectatorUrl: match.spectatorUrl,
      seats: seatList(match),
    })
  })

  app.post('/v1/platform/matches/:matchId/departures', async (c) => {
    if (bearer(c.req.header('authorization')) !== config.secret) {
      return error(401, 'unauthorized', 'registration secret required')
    }
    const body = await c.req.json().catch(() => ({})) as Partial<PlatformDepartureRequest>
    if (
      typeof body.departureId !== 'string' || !body.departureId
      || typeof body.playerId !== 'string' || !body.playerId
      || !DEPARTURE_REASONS.includes(body.reason as never)
    ) {
      return error(400, 'bad_departure', 'departureId, playerId, and a valid reason are required')
    }
    const match = matches.get(c.req.param('matchId'))
    if (!match) return error(404, 'no_match', 'unknown match')
    try {
      const result = await applyDeparture(match, body.playerId, body.reason!, body.departureId)
      return c.json({ ok: true, ...result })
    } catch (err) {
      return error(
        (err as { status?: number }).status ?? 400,
        (err as { code?: string }).code ?? 'bad_departure',
        err instanceof Error ? err.message : 'bad departure',
      )
    }
  })

  app.post('/v1/session', async (c) => {
    const body = await c.req.json().catch(() => ({})) as { ticket?: string }
    if (!body.ticket) return error(400, 'missing_ticket', 'ticket is required')
    let claims
    try {
      claims = verifyTicket(config.secret, body.ticket)
    } catch (err) {
      return error(401, 'bad_ticket', err instanceof Error ? err.message : 'bad ticket')
    }
    if (claims.gameSlug !== GOMOKU_SLUG) return error(400, 'wrong_game', 'ticket is not for gomoku')
    if (!claims.seat) return error(400, 'bad_seat', 'ticket seat is required')
    const slot = claims.seat
    const match = matches.get(claims.matchId)
    if (!match) return error(404, 'no_match', 'unknown match')
    if (match.status === 'ended') return error(409, 'match_ended', 'match has ended')
    const taken = match.ticketSeats.get(slot)
    if (!taken) return error(403, 'not_seated', 'ticket seat is not in this match')
    if (taken !== claims.playerId) return error(409, 'seat_taken', `${slot} is already seated`)
    wake(match)
    const role = seatOf(match, claims.playerId)
    if (!role) return error(409, 'not_playing', 'match has no role for this ticket')
    return c.json({
      matchId: match.matchId,
      seat: slot,
      role,
      rulesVersion: GOMOKU_RULES_VERSION,
      spectatorUrl: match.spectatorUrl,
      gameBaseUrl: config.publicBaseUrl.replace(/\/$/, ''),
    })
  })

  app.get('/v1/view', (c) => {
    try {
      const claims = loadTicket(c)
      const match = matches.get(claims.matchId)
      if (!match) return error(404, 'no_match', 'unknown match')
      const viewSeat = viewSeatOf(match, claims.playerId)
      if (!viewSeat) return error(403, 'not_seated', 'player is not seated in this match')
      return c.json(viewFor(match, viewSeat))
    } catch (err) {
      const status = (err as { status?: number }).status ?? 401
      return error(status, (err as { code?: string }).code ?? 'unauthorized', err instanceof Error ? err.message : 'unauthorized')
    }
  })

  app.post('/v1/query', async (c) => {
    try {
      const claims = loadTicket(c)
      const match = matches.get(claims.matchId)
      if (!match) return error(404, 'no_match', 'unknown match')
      const viewSeat = viewSeatOf(match, claims.playerId)
      if (!viewSeat) return error(403, 'not_seated', 'player is not seated in this match')
      const body = await c.req.json().catch(() => ({})) as { name?: unknown; args?: unknown }
      if (typeof body.name !== 'string' || body.name.length === 0) {
        return error(400, 'missing_query_name', 'query name is required')
      }
      const args = (body.args && typeof body.args === 'object' && !Array.isArray(body.args))
        ? body.args as Record<string, unknown>
        : {}
      try {
        const result = runGomokuQuery(match.engine.board, body.name, args)
        return c.json({ ok: true, name: body.name, result })
      } catch (err) {
        const code = (err as { code?: string }).code ?? 'bad_query'
        return error(400, code, err instanceof Error ? err.message : 'bad query')
      }
    } catch (err) {
      const status = (err as { status?: number }).status ?? 401
      return error(status, (err as { code?: string }).code ?? 'unauthorized', err instanceof Error ? err.message : 'unauthorized')
    }
  })

  app.post('/v1/ready', async (c) => {
    try {
      const claims = loadTicket(c)
      const match = matches.get(claims.matchId)
      if (!match) return error(404, 'no_match', 'unknown match')
      const viewSeat = viewSeatOf(match, claims.playerId)
      if (!viewSeat) return error(403, 'not_seated', 'player is not seated in this match')
      return error(409, 'not_waiting', 'ready is not a start gate')
    } catch (err) {
      const status = (err as { status?: number }).status ?? 401
      return error(status, (err as { code?: string }).code ?? 'unauthorized', err instanceof Error ? err.message : 'unauthorized')
    }
  })

  app.post('/v1/wait', async (c) => {
    try {
      const claims = loadTicket(c)
      const match = matches.get(claims.matchId)
      if (!match) return error(404, 'no_match', 'unknown match')
      const viewSeat = viewSeatOf(match, claims.playerId)
      if (!viewSeat) return error(403, 'not_seated', 'player is not seated in this match')
      await flushEvents(match)
      const body = await c.req.json().catch(() => ({})) as { timeoutSeconds?: number }
      const timeoutMs = Math.min(30, Math.max(1, body.timeoutSeconds ?? 8)) * 1000
      const current = viewFor(match, viewSeat)
      if (current.yourTurn || current.status === 'ended') return c.json(current)
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          match.waiters = match.waiters.filter((w) => w !== onWake)
          resolve()
        }, timeoutMs)
        const onWake = () => {
          clearTimeout(timer)
          resolve()
        }
        match.waiters.push(onWake)
      })
      return c.json(viewFor(match, viewSeatOf(match, claims.playerId)!))
    } catch (err) {
      const status = (err as { status?: number }).status ?? 401
      return error(status, (err as { code?: string }).code ?? 'unauthorized', err instanceof Error ? err.message : 'unauthorized')
    }
  })

  app.post('/v1/act', async (c) => {
    try {
      const claims = loadTicket(c)
      const match = matches.get(claims.matchId)
      if (!match) return error(404, 'no_match', 'unknown match')
      if (!viewSeatOf(match, claims.playerId)) return error(403, 'not_seated', 'player is not seated in this match')
      if (match.status !== 'playing') return error(409, 'not_playing', 'match is not in playing state')
      const seat = seatOf(match, claims.playerId)
      if (!seat) return error(409, 'not_playing', 'match is not in playing state')
      await flushEvents(match)
      const action = await c.req.json() as { type?: string; x?: number; y?: number }
      if (action.type !== 'place') {
        return error(400, 'illegal_action', 'expected { type: "place", x, y }', {
          legalActions: legalPlaces(match.engine),
          spectatorUrl: match.spectatorUrl,
        })
      }
      try {
        const prev = match.engine
        const nextEngine = place(match.engine, seat, action.x as number, action.y as number)
        const nextEventsBySeat = new Map(match.eventsBySeat)
        nextEventsBySeat.set(seat, plyThreatEvents(prev.board, nextEngine.board, seat, nextEngine.plyCount))
        if (nextEngine.winner) {
          await finishMatch(match, nextEngine, naturalWinOutcome(match, nextEngine), 'completed', {
            eventsBySeat: nextEventsBySeat,
          })
        } else if (nextEngine.draw) {
          await finishMatch(match, nextEngine, drawOutcome(match, nextEngine), 'completed', {
            eventsBySeat: nextEventsBySeat,
          })
        } else {
          match.engine = nextEngine
          match.eventsBySeat = nextEventsBySeat
          match.lastError = undefined
        }
      } catch (err) {
        if ((err as { status?: number }).status === 500) throw err
        const code = err instanceof Error ? err.message : 'illegal_action'
        match.lastError = { code, message: code }
        return error(400, code, code, {
          legalActions: legalPlaces(match.engine),
          spectatorUrl: match.spectatorUrl,
        })
      }
      wake(match)
      return c.json(viewFor(match, viewSeatOf(match, claims.playerId)!))
    } catch (err) {
      const status = (err as { status?: number }).status ?? 401
      return error(status, (err as { code?: string }).code ?? 'unauthorized', err instanceof Error ? err.message : 'unauthorized')
    }
  })

  app.post('/v1/leave', async (c) => {
    try {
      const claims = loadTicket(c)
      const match = matches.get(claims.matchId)
      if (!match) return error(404, 'no_match', 'unknown match')
      const viewSeat = viewSeatOf(match, claims.playerId)
      if (!viewSeat) return error(403, 'not_seated', 'player is not seated')
      await applyDeparture(match, claims.playerId, 'leave')
      return c.json(viewFor(match, viewSeatOf(match, claims.playerId) ?? viewSeat))
    } catch (err) {
      const status = (err as { status?: number }).status ?? 401
      return error(status, (err as { code?: string }).code ?? 'unauthorized', err instanceof Error ? err.message : 'unauthorized')
    }
  })

  app.get('/v1/spectate/:matchId', (c) => {
    const matchId = c.req.param('matchId')
    if (matchId === 'probe') {
      const empty = createEngine()
      const body: SpectatorView = {
        matchId: 'probe',
        status: 'waiting',
        spectatorUrl: specUrl('probe'),
        observation: observation(empty),
      }
      return c.json(body)
    }
    const match = matches.get(matchId)
    if (!match) return error(404, 'no_match', 'unknown match')
    if (match.status === 'ended' && match.finalSpectator) return c.json(match.finalSpectator)
    const body: SpectatorView & { roster?: RosterEntry[] } = {
      matchId: match.matchId,
      status: match.status,
      spectatorUrl: match.spectatorUrl,
      observation: observation(match.engine),
      ended: match.outcome,
      roster: rosterList(match),
    }
    return c.json(body)
  })

  app.get('/spectate/:matchId', (c) => {
    const matchId = c.req.param('matchId')
    const match = matches.get(matchId)
    const embed = c.req.query('embed') === '1'
    c.header('Content-Type', 'text/html; charset=utf-8')
    c.header('Content-Security-Policy', "frame-ancestors *")
    return c.body(renderSpectatorHtml(
      matchId,
      match?.spectatorUrl ?? specUrl(matchId),
      config.publicBaseUrl.replace(/\/$/, ''),
      { embed },
    ))
  })

  return { app, manifest, matches, persistence, recovery, retryPendingEvents, close }
}

/**
 * The platform probes `PUBLIC_BASE_URL` (usually 127.0.0.1). Binding 0.0.0.0
 * can succeed while another process already owns 127.0.0.1:PORT; this check
 * fails in that case instead of registering an unlistable game.
 */
export async function assertPublicSpectatorReachable(publicBaseUrl: string): Promise<void> {
  const url = `${publicBaseUrl.replace(/\/$/, '')}/spectate/probe`
  const res = await fetch(url, { headers: { Accept: 'text/html' }, redirect: 'manual' })
  const contentType = res.headers.get('content-type') ?? ''
  const protocol = res.headers.get('dsh-gaming-protocol')
  if (res.status === 200 && contentType.toLowerCase().includes('text/html') && protocol === PROTOCOL_VERSION) return
  throw new Error(
    `${url} is not this gomoku server (HTTP ${res.status}, content-type ${contentType || 'missing'}). `
    + 'Another process owns the host:port the platform will probe. Set PORT and PUBLIC_BASE_URL to a free port.',
  )
}

export async function registerWithPlatform(config: GomokuConfig): Promise<void> {
  if (!config.platformUrl) return
  const url = `${config.platformUrl.replace(/\/$/, '')}/v1/games/register`
  const probeBaseUrl = process.env.PROBE_BASE_URL
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'Dsh-Gaming-Protocol': PROTOCOL_VERSION },
    body: JSON.stringify({ manifest: buildManifest(config), secret: config.secret, probeBaseUrl }),
  })
  const text = await res.text()
  if (!res.ok) throw new Error(`game register failed ${res.status}: ${text}`)
  let body: { spectatorHealthy?: boolean; spectatorProbeError?: string; howToPlayHealthy?: boolean; howToPlayProbeError?: string } = {}
  try { body = text ? JSON.parse(text) as typeof body : {} } catch { /* ignore */ }
  if (body.spectatorHealthy === false) {
    throw new Error(`platform spectator probe failed: ${body.spectatorProbeError ?? text}`)
  }
  if (body.howToPlayHealthy === false) {
    throw new Error(`platform how-to-play probe failed: ${body.howToPlayProbeError ?? text}`)
  }
}

export async function heartbeat(config: GomokuConfig): Promise<void> {
  if (!config.platformUrl) return
  await fetch(`${config.platformUrl.replace(/\/$/, '')}/v1/games/${GOMOKU_SLUG}/heartbeat`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${config.secret}`,
      'content-type': 'application/json',
      'Dsh-Gaming-Protocol': PROTOCOL_VERSION,
    },
    body: JSON.stringify({}),
  })
}
