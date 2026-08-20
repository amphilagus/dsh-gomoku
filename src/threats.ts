import { BOARD_SIZE } from './version.ts'
import { colorOf, inBounds, winsAt, type Cell, type Seat } from './engine.ts'

export type ThreatKind = 'live_four' | 'dead_four' | 'live_three'

export interface Threat {
  kind: ThreatKind
  seat: Seat
  cells: Array<{ x: number; y: number }>
  winPoints: Array<{ x: number; y: number }>
}

export interface ThreatReport {
  liveThrees: Threat[]
  deadFours: Threat[]
  liveFours: Threat[]
}

const DIRS: Array<[number, number]> = [[1, 0], [0, 1], [1, 1], [1, -1]]

export interface GomokuPlyEvent {
  ply: number
  actor: Seat
  kind: ThreatKind
  text: string
  data: { cells: Array<{ x: number; y: number }>; winPoints: Array<{ x: number; y: number }> }
}

function pointKey(p: { x: number; y: number }): string {
  return `${p.x},${p.y}`
}

function cellsKey(cells: Array<{ x: number; y: number }>): string {
  return cells.map(pointKey).sort().join(';')
}

function sortCells(cells: Array<{ x: number; y: number }>): Array<{ x: number; y: number }> {
  return [...cells].sort((a, b) => a.y - b.y || a.x - b.x)
}

function threatKey(t: Threat): string {
  return `${t.kind}:${t.seat}:${cellsKey(t.cells)}`
}

function window(
  board: Cell[][],
  x: number,
  y: number,
  dx: number,
  dy: number,
  n: number,
): { cells: Array<{ x: number; y: number }>; values: Cell[] } | null {
  const cells: Array<{ x: number; y: number }> = []
  const values: Cell[] = []
  for (let i = 0; i < n; i++) {
    const cx = x + i * dx
    const cy = y + i * dy
    if (!inBounds(cx, cy)) return null
    cells.push({ x: cx, y: cy })
    values.push(board[cy][cx])
  }
  return { cells, values }
}

function eachStart(fn: (x: number, y: number, dx: number, dy: number) => void) {
  for (const [dx, dy] of DIRS) {
    for (let y = 0; y < BOARD_SIZE; y++) {
      for (let x = 0; x < BOARD_SIZE; x++) {
        fn(x, y, dx, dy)
      }
    }
  }
}

function findLiveFours(board: Cell[][], seat: Seat): Threat[] {
  const color = colorOf(seat)
  const out: Threat[] = []
  const seen = new Set<string>()
  eachStart((x, y, dx, dy) => {
    const w = window(board, x, y, dx, dy, 6)
    if (!w) return
    const [a, b, c, d, e, f] = w.values
    if (a === 0 && f === 0 && b === color && c === color && d === color && e === color) {
      const threat: Threat = {
        kind: 'live_four',
        seat,
        cells: sortCells(w.cells.slice(1, 5)),
        winPoints: sortCells([w.cells[0], w.cells[5]]),
      }
      const key = threatKey(threat)
      if (!seen.has(key)) {
        seen.add(key)
        out.push(threat)
      }
    }
  })
  return out
}

function findDeadFours(board: Cell[][], seat: Seat, liveFours: Threat[]): Threat[] {
  const color = colorOf(seat)
  const out: Threat[] = []
  const seen = new Set<string>()
  const liveWin = new Set(liveFours.flatMap((t) => t.winPoints.map(pointKey)))
  eachStart((x, y, dx, dy) => {
    const w = window(board, x, y, dx, dy, 5)
    if (!w) return
    let stones = 0
    let empties = 0
    let other = 0
    const emptyCells: Array<{ x: number; y: number }> = []
    const stoneCells: Array<{ x: number; y: number }> = []
    for (let i = 0; i < 5; i++) {
      if (w.values[i] === color) {
        stones++
        stoneCells.push(w.cells[i])
      } else if (w.values[i] === 0) {
        empties++
        emptyCells.push(w.cells[i])
      } else {
        other++
      }
    }
    if (other !== 0 || stones !== 4 || empties !== 1) return
    const win = emptyCells[0]
    if (liveWin.has(pointKey(win))) return
    const threat: Threat = { kind: 'dead_four', seat, cells: sortCells(stoneCells), winPoints: [win] }
    const key = threatKey(threat)
    if (!seen.has(key)) {
      seen.add(key)
      out.push(threat)
    }
  })
  return out
}

function cloneBoard(board: Cell[][]): Cell[][] {
  return board.map((row) => row.slice()) as Cell[][]
}

function findLiveThrees(board: Cell[][], seat: Seat): Threat[] {
  const color = colorOf(seat)
  const before = findLiveFours(board, seat)
  const beforeKeys = new Set(before.map((t) => cellsKey(t.cells)))
  const byKey = new Map<string, Threat>()
  for (let y = 0; y < BOARD_SIZE; y++) {
    for (let x = 0; x < BOARD_SIZE; x++) {
      if (board[y][x] !== 0) continue
      const next = cloneBoard(board)
      next[y][x] = color
      if (winsAt(next, x, y, color)) continue
      for (const four of findLiveFours(next, seat)) {
        if (beforeKeys.has(cellsKey(four.cells))) continue
        if (!four.cells.some((p) => p.x === x && p.y === y)) continue
        const stones = sortCells(four.cells.filter((p) => !(p.x === x && p.y === y)))
        if (stones.length !== 3) continue
        const key = `${seat}:${cellsKey(stones)}`
        const existing = byKey.get(key)
        if (existing) {
          if (!existing.winPoints.some((p) => p.x === x && p.y === y)) {
            existing.winPoints = sortCells([...existing.winPoints, { x, y }])
          }
        } else {
          byKey.set(key, {
            kind: 'live_three',
            seat,
            cells: stones,
            winPoints: [{ x, y }],
          })
        }
      }
    }
  }
  return [...byKey.values()]
}

export function findThreats(board: Cell[][], seat?: Seat): ThreatReport {
  const seats: Seat[] = seat ? [seat] : ['black', 'white']
  const liveThrees: Threat[] = []
  const deadFours: Threat[] = []
  const liveFours: Threat[] = []
  for (const s of seats) {
    const fours = findLiveFours(board, s)
    liveFours.push(...fours)
    deadFours.push(...findDeadFours(board, s, fours))
    liveThrees.push(...findLiveThrees(board, s))
  }
  return { liveThrees, deadFours, liveFours }
}

export function newThreatsForSeat(before: ThreatReport, after: ThreatReport, seat: Seat): Threat[] {
  const prior = new Set(
    [...before.liveThrees, ...before.deadFours, ...before.liveFours]
      .filter((t) => t.seat === seat)
      .map(threatKey),
  )
  const out: Threat[] = []
  for (const t of [...after.liveThrees, ...after.deadFours, ...after.liveFours]) {
    if (t.seat !== seat) continue
    if (!prior.has(threatKey(t))) out.push(t)
  }
  return out
}

export function threatEventText(t: Threat): string {
  const who = t.seat === 'black' ? 'Black' : 'White'
  if (t.kind === 'live_four') return `${who} made a live four.`
  if (t.kind === 'dead_four') return `${who} made a dead four.`
  return `${who} made a live three.`
}

export function plyThreatEvents(
  prevBoard: Cell[][],
  nextBoard: Cell[][],
  seat: Seat,
  ply: number,
): GomokuPlyEvent[] {
  const added = newThreatsForSeat(findThreats(prevBoard), findThreats(nextBoard), seat)
  return added.map((t) => ({
    ply,
    actor: seat,
    kind: t.kind,
    text: threatEventText(t),
    data: { cells: t.cells, winPoints: t.winPoints },
  }))
}
