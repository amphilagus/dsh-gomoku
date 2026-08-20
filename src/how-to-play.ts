import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { HowToPlay } from 'dsh-gaming-protocol'
import { GOMOKU_RULES_VERSION, GOMOKU_SLUG } from './version.ts'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')

function readJson(rel: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(root, rel), 'utf8')) as Record<string, unknown>
}

export function gomokuHowToPlay(): HowToPlay {
  return {
    slug: GOMOKU_SLUG,
    rulesVersion: GOMOKU_RULES_VERSION,
    markdown: readFileSync(join(here, 'how-to-play.md'), 'utf8'),
    actSchema: readJson('json-schema/gomoku-act.json'),
    observationSchema: readJson('json-schema/gomoku-view.json'),
    queries: {
      threats: {
        description: 'Whole-board live threes, dead fours, and live fours. Optional seat filters to that color. This game has no forbidden-hand rules; these names are threats only.',
        parametersSchema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            seat: { type: 'string', enum: ['black', 'white'] },
          },
        },
        resultSchema: {
          type: 'object',
          required: ['liveThrees', 'deadFours', 'liveFours'],
          properties: {
            liveThrees: { type: 'array' },
            deadFours: { type: 'array' },
            liveFours: { type: 'array' },
          },
        },
      },
    },
  }
}
