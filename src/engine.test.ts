import assert from 'node:assert/strict'
import test from 'node:test'
import { BOARD_SIZE } from './version.ts'
import { createEngine, emptyBoard, legalPlaces, place, winsAt, type EngineState } from './engine.ts'

test('empty board: black to move, 225 legal places', () => {
  const s = createEngine()
  assert.equal(s.toMove, 'black')
  assert.equal(legalPlaces(s).length, BOARD_SIZE * BOARD_SIZE)
})

test('five in a row wins on all four axes', () => {
  const cases: Array<[number, number, number, number]> = [
    [1, 0, 3, 7],
    [0, 1, 7, 3],
    [1, 1, 2, 2],
    [1, -1, 10, 10],
  ]
  for (const [dx, dy, x0, y0] of cases) {
    const board = emptyBoard()
    for (let i = 0; i < 5; i++) board[y0 + i * dy][x0 + i * dx] = 1
    assert.equal(winsAt(board, x0, y0, 1), true, `axis ${dx},${dy}`)
    assert.equal(winsAt(board, x0 + 2 * dx, y0 + 2 * dy, 1), true)
  }
})

test('four in a row does not win', () => {
  const board = emptyBoard()
  for (let x = 0; x < 4; x++) board[7][x] = 1
  assert.equal(winsAt(board, 3, 7, 1), false)
})

test('overline (six) still wins in freestyle', () => {
  const board = emptyBoard()
  for (let x = 0; x < 6; x++) board[7][x] = 2
  assert.equal(winsAt(board, 0, 7, 2), true)
  assert.equal(winsAt(board, 5, 7, 2), true)
})

test('alternating turns and illegal occupy', () => {
  let s = createEngine()
  s = place(s, 'black', 7, 7)
  assert.equal(s.lastMove?.seat, 'black')
  assert.throws(() => place(s, 'black', 7, 8), /not_your_turn/)
  s = place(s, 'white', 0, 0)
  assert.throws(() => place(s, 'black', 7, 7), /illegal_action/)
})

test('out of bounds is illegal', () => {
  const s = createEngine()
  assert.throws(() => place(s, 'black', -1, 0), /illegal_action/)
  assert.throws(() => place(s, 'black', 15, 0), /illegal_action/)
  assert.throws(() => place(s, 'black', 1.5, 0), /illegal_action/)
})

test('black can win on the fifth stone', () => {
  let s = createEngine()
  const black = [[7, 7], [8, 7], [9, 7], [10, 7], [11, 7]] as const
  const white = [[0, 0], [1, 0], [2, 0], [3, 0]] as const
  for (let i = 0; i < 4; i++) {
    s = place(s, 'black', black[i][0], black[i][1])
    s = place(s, 'white', white[i][0], white[i][1])
  }
  s = place(s, 'black', 11, 7)
  assert.equal(s.winner, 'black')
  assert.equal(s.toMove, null)
  assert.equal(legalPlaces(s).length, 0)
  assert.throws(() => place(s, 'white', 4, 0), /game_over/)
})

test('constructed full board without a new five is a draw', () => {
  const board = emptyBoard()
  for (let y = 0; y < BOARD_SIZE; y++) {
    for (let x = 0; x < BOARD_SIZE; x++) {
      if (x === 0 && y === 0) continue
      board[y][x] = 1
    }
  }
  const s: EngineState = {
    board,
    toMove: 'white',
    lastMove: { x: 14, y: 14, seat: 'black' },
    winner: null,
    draw: false,
    plyCount: BOARD_SIZE * BOARD_SIZE - 1,
  }
  const next = place(s, 'white', 0, 0)
  assert.equal(next.winner, null)
  assert.equal(next.draw, true)
  assert.equal(next.toMove, null)
})
