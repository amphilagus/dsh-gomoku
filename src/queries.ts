import type { Cell, Seat } from './types.ts'
import { findThreats, type Threat } from './threats.ts'

function serialize(t: Threat) {
  return { seat: t.seat, cells: t.cells, winPoints: t.winPoints }
}

export function runGomokuQuery(board: Cell[][], name: string, args: Record<string, unknown>): unknown {
  if (name === 'threats') {
    const seat = args.seat
    if (seat !== undefined && seat !== 'black' && seat !== 'white') {
      throw Object.assign(new Error('seat must be black or white, or omitted'), { code: 'bad_args' })
    }
    const report = findThreats(board, seat as Seat | undefined)
    return {
      liveThrees: report.liveThrees.map(serialize),
      deadFours: report.deadFours.map(serialize),
      liveFours: report.liveFours.map(serialize),
    }
  }
  throw Object.assign(new Error(`unknown query ${name}`), { code: 'unknown_query' })
}
