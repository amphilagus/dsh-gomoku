import { BOARD_SIZE, WIN_LENGTH } from './version.ts'
import type { Cell, Seat } from './types.ts'

export type { Cell, Seat }

export interface EngineState {
  board: Cell[][]
  toMove: Seat | null
  lastMove: { x: number; y: number; seat: Seat } | null
  winner: Seat | null
  draw: boolean
  plyCount: number
}

export function emptyBoard(): Cell[][] {
  return Array.from({ length: BOARD_SIZE }, () => Array<Cell>(BOARD_SIZE).fill(0))
}

export function createEngine(): EngineState {
  return {
    board: emptyBoard(),
    toMove: 'black',
    lastMove: null,
    winner: null,
    draw: false,
    plyCount: 0,
  }
}

export function colorOf(seat: Seat): Cell {
  return seat === 'black' ? 1 : 2
}

export function inBounds(x: number, y: number): boolean {
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && x < BOARD_SIZE && y >= 0 && y < BOARD_SIZE
}

export function legalPlaces(state: EngineState): { type: 'place'; x: number; y: number }[] {
  if (state.winner || state.draw || !state.toMove) return []
  const out: { type: 'place'; x: number; y: number }[] = []
  for (let y = 0; y < BOARD_SIZE; y++) {
    for (let x = 0; x < BOARD_SIZE; x++) {
      if (state.board[y][x] === 0) out.push({ type: 'place', x, y })
    }
  }
  return out
}

function countDir(board: Cell[][], x: number, y: number, color: Cell, dx: number, dy: number): number {
  let n = 0
  let cx = x + dx
  let cy = y + dy
  while (inBounds(cx, cy) && board[cy][cx] === color) {
    n++
    cx += dx
    cy += dy
  }
  return n
}

export type WinningDirection = 'horizontal' | 'vertical' | 'diagonal_down' | 'diagonal_up'

export interface WinningLine {
  direction: WinningDirection
  length: number
}

/** Every winning line completed by the stone at (x, y). A move may complete more than one. */
export function winningLinesAt(board: Cell[][], x: number, y: number, color: Cell): WinningLine[] {
  if (!inBounds(x, y) || board[y][x] !== color) return []
  const dirs: Array<{ direction: WinningDirection; dx: number; dy: number }> = [
    { direction: 'horizontal', dx: 1, dy: 0 },
    { direction: 'vertical', dx: 0, dy: 1 },
    { direction: 'diagonal_down', dx: 1, dy: 1 },
    { direction: 'diagonal_up', dx: 1, dy: -1 },
  ]
  const lines: WinningLine[] = []
  for (const { direction, dx, dy } of dirs) {
    const length = 1 + countDir(board, x, y, color, dx, dy) + countDir(board, x, y, color, -dx, -dy)
    if (length >= WIN_LENGTH) lines.push({ direction, length })
  }
  return lines
}

/** True if the stone at (x, y) belongs to an unbroken line of WIN_LENGTH or more. */
export function winsAt(board: Cell[][], x: number, y: number, color: Cell): boolean {
  return winningLinesAt(board, x, y, color).length > 0
}

export function place(state: EngineState, seat: Seat, x: number, y: number): EngineState {
  if (state.winner || state.draw) throw new Error('game_over')
  if (state.toMove !== seat) throw new Error('not_your_turn')
  if (!inBounds(x, y)) throw new Error('illegal_action')
  if (state.board[y][x] !== 0) throw new Error('illegal_action')
  const board = state.board.map((row) => row.slice()) as Cell[][]
  const color = colorOf(seat)
  board[y][x] = color
  const winner = winsAt(board, x, y, color) ? seat : null
  const plyCount = state.plyCount + 1
  const full = board.every((row) => row.every((c) => c !== 0))
  return {
    board,
    toMove: winner || full ? null : (seat === 'black' ? 'white' : 'black'),
    lastMove: { x, y, seat },
    winner,
    draw: !winner && full,
    plyCount,
  }
}
