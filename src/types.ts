export type Seat = 'black' | 'white'

/** Empty, black, white. */
export type Cell = 0 | 1 | 2

export interface GomokuObservation {
  [key: string]: unknown
  kind: 'gomoku'
  rulesVersion: string
  size: number
  board: Cell[][]
  toMove: Seat | null
  lastMove: { x: number; y: number; seat: Seat } | null
}

export interface GomokuAct {
  type: 'place'
  x: number
  y: number
}
