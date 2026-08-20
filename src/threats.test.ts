import assert from 'node:assert/strict'
import test from 'node:test'
import { emptyBoard } from './engine.ts'
import { findThreats, plyThreatEvents, type Threat } from './threats.ts'
import type { Cell } from './types.ts'

function paint(board: Cell[][], color: Cell, cells: Array<[number, number]>) {
  for (const [x, y] of cells) board[y][x] = color
}

function cellSet(cells: Array<{ x: number; y: number }>): string {
  return cells.map((p) => `${p.x},${p.y}`).sort().join(';')
}

function hasCells(list: Threat[], cells: Array<[number, number]>): boolean {
  const want = cells.map(([x, y]) => `${x},${y}`).sort().join(';')
  return list.some((t) => cellSet(t.cells) === want)
}

test('open three .XXX. is a live three with two make-points', () => {
  const board = emptyBoard()
  paint(board, 1, [[5, 7], [6, 7], [7, 7]])
  const report = findThreats(board, 'black')
  assert.equal(report.liveFours.length, 0)
  assert.equal(report.deadFours.length, 0)
  assert.equal(report.liveThrees.length, 1)
  const t = report.liveThrees[0]
  assert.equal(cellSet(t.cells), '5,7;6,7;7,7')
  assert.equal(cellSet(t.winPoints), '4,7;8,7')
})

test('jump three .XX.X. is a live three', () => {
  const board = emptyBoard()
  paint(board, 1, [[5, 7], [6, 7], [8, 7]])
  const report = findThreats(board, 'black')
  assert.ok(hasCells(report.liveThrees, [[5, 7], [6, 7], [8, 7]]))
  const t = report.liveThrees.find((row) => cellSet(row.cells) === '5,7;6,7;8,7')
  assert.ok(t?.winPoints.some((p) => p.x === 7 && p.y === 7))
})

test('live four .XXXX. has two win points and is not a dead four', () => {
  const board = emptyBoard()
  paint(board, 1, [[5, 7], [6, 7], [7, 7], [8, 7]])
  const report = findThreats(board, 'black')
  assert.equal(report.liveFours.length, 1)
  assert.equal(cellSet(report.liveFours[0].winPoints), '4,7;9,7')
  assert.equal(report.deadFours.length, 0)
})

test('blocked four is a dead four with one win point', () => {
  const board = emptyBoard()
  paint(board, 1, [[5, 7], [6, 7], [7, 7], [8, 7]])
  paint(board, 2, [[4, 7]])
  const report = findThreats(board, 'black')
  assert.equal(report.liveFours.length, 0)
  assert.equal(report.deadFours.length, 1)
  assert.equal(cellSet(report.deadFours[0].winPoints), '9,7')
})

test('jump four XXX.X is a dead four', () => {
  const board = emptyBoard()
  paint(board, 1, [[5, 7], [6, 7], [7, 7], [9, 7]])
  paint(board, 2, [[4, 7], [10, 7]])
  const report = findThreats(board, 'black')
  assert.ok(hasCells(report.deadFours, [[5, 7], [6, 7], [7, 7], [9, 7]]))
  const t = report.deadFours.find((row) => cellSet(row.cells) === '5,7;6,7;7,7;9,7')
  assert.equal(cellSet(t!.winPoints), '8,7')
})

test('plyThreatEvents emits only new actor threats', () => {
  const prev = emptyBoard()
  paint(prev, 1, [[5, 7], [6, 7]])
  paint(prev, 2, [[0, 0], [1, 0]])
  const next = emptyBoard()
  paint(next, 1, [[5, 7], [6, 7], [7, 7]])
  paint(next, 2, [[0, 0], [1, 0]])
  const events = plyThreatEvents(prev, next, 'black', 5)
  assert.ok(events.some((e) => e.kind === 'live_three' && e.actor === 'black'))
  assert.equal(events.every((e) => e.kind !== 'dead_four' && e.kind !== 'live_four'), true)
})
