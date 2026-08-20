/** Catalog slug. Stable; do not change without a migration story. */
export const GOMOKU_SLUG = 'gomoku'

/**
 * Freestyle 15×15. Black starts. An unbroken line of five or more stones
 * wins (overline included). No forbidden-hand (三三 / 四四 / 长连禁手) rules.
 * Bump this string when those rules change, including how-to-play query/event docs.
 */
export const GOMOKU_RULES_VERSION = 'gomoku-freestyle-15-0.3'

export const BOARD_SIZE = 15
export const WIN_LENGTH = 5
export const DEFAULT_PORT = 8792
export const DEFAULT_GAME_SECRET = 'dev-gomoku-secret'
