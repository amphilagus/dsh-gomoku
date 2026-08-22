import { DEFAULT_TICKET_TTL_SECONDS, PROTOCOL_VERSION, signTicket } from 'dsh-gaming-protocol'
import { DEFAULT_GAME_SECRET, DEFAULT_PORT, GOMOKU_RULES_VERSION, GOMOKU_SLUG } from './version.ts'

function arg(name: string, fallback?: string): string {
  const idx = process.argv.indexOf(`--${name}`)
  if (idx >= 0 && process.argv[idx + 1]) return process.argv[idx + 1]
  const env = process.env[name.replaceAll('-', '_').toUpperCase()]
  if (env) return env
  if (fallback !== undefined) return fallback
  throw new Error(`missing --${name}`)
}

const baseUrl = arg('base-url', `http://127.0.0.1:${DEFAULT_PORT}`).replace(/\/$/, '')
const secret = arg('secret', DEFAULT_GAME_SECRET)
const header = { 'Dsh-Gaming-Protocol': PROTOCOL_VERSION, 'content-type': 'application/json', accept: 'application/json' }

async function json(path: string, init?: RequestInit) {
  const res = await fetch(`${baseUrl}${path}`, { ...init, headers: { ...header, ...init?.headers } })
  const text = await res.text()
  let body: unknown = text
  try { body = JSON.parse(text) } catch { /* raw */ }
  return { status: res.status, body, contentType: res.headers.get('content-type') ?? '', res }
}

function ticket(seat: string, matchId: string, playerId: string) {
  return signTicket(secret, {
    iss: 'conformance',
    playerId,
    matchId,
    gameId: 'gm_conformance',
    gameSlug: GOMOKU_SLUG,
    seat,
    exp: Math.floor(Date.now() / 1000) + DEFAULT_TICKET_TTL_SECONDS,
  })
}

function fail(msg: string): never {
  console.error(`FAIL ${msg}`)
  process.exit(1)
}

function expect(cond: unknown, msg: string) {
  if (!cond) fail(msg)
}

const matchId = `mt_conf_${Date.now()}`
const black = ticket('1', matchId, 'pl_black')
const white = ticket('2', matchId, 'pl_white')

const meta = await json('/v1/meta')
expect(meta.status === 200, `meta ${meta.status}`)
const manifest = meta.body as {
  spectatorUrlTemplate?: string
  slug?: string
  rulesVersion?: string
  watchSurface?: { aspectRatio?: string; fit?: string }
}
expect(manifest.slug === GOMOKU_SLUG, 'meta slug')
expect(typeof manifest.spectatorUrlTemplate === 'string' && manifest.spectatorUrlTemplate.includes('{matchId}'), 'spectator template')
expect(manifest.watchSurface?.fit === 'contain', 'watchSurface.fit')
expect(manifest.watchSurface?.aspectRatio === '1 / 1', 'watchSurface.aspectRatio')
expect((manifest as { scoring?: { kind?: string } }).scoring?.kind === 'wld', 'scoring wld')

const how = await json('/v1/how-to-play')
expect(how.status === 200, `how-to-play ${how.status}`)
const howBody = how.body as { slug?: string; markdown?: string; actSchema?: { properties?: { type?: { const?: string } } } }
expect(howBody.slug === GOMOKU_SLUG, 'how-to-play slug')
expect(typeof howBody.markdown === 'string' && howBody.markdown.length >= 64, 'how-to-play markdown')
expect(howBody.actSchema?.properties?.type?.const === 'place', 'how-to-play actSchema place')
const queries = (how.body as { queries?: Record<string, unknown> }).queries
expect(Boolean(queries?.threats), 'how-to-play queries threats')
expect(manifest.rulesVersion === 'gomoku-freestyle-15-0.3', 'meta rulesVersion')

const html = await fetch(`${baseUrl}/spectate/probe`, { headers: { accept: 'text/html' } })
expect(html.status === 200, `spectate html ${html.status}`)
expect((html.headers.get('content-type') ?? '').includes('text/html'), 'spectate is html')
const htmlBody = await html.text()
expect(htmlBody.length > 32, 'spectate html too small')
expect(!/<form[\s>]/i.test(htmlBody), 'spectator page must not include a form')

const embed = await fetch(`${baseUrl}/spectate/probe?embed=1`, { headers: { accept: 'text/html' } })
expect(embed.status === 200, `embed html ${embed.status}`)
const embedBody = await embed.text()
expect(embedBody.length > 32, 'embed html too small')
expect(!/<form[\s>]/i.test(embedBody), 'embed must not include a form')
expect(/dsh-watch-aspect-ratio/i.test(embedBody), 'embed aspect-ratio meta')
expect(!embedBody.includes('permalink'), 'embed has no permalink')

const sneak = await json('/v1/act', { method: 'POST', body: JSON.stringify({ type: 'place', x: 0, y: 0 }) })
expect(sneak.status === 401 || sneak.status === 403, `unauthenticated act must fail, got ${sneak.status}`)
const sneakQuery = await json('/v1/query', { method: 'POST', body: JSON.stringify({ name: 'threats' }) })
expect(sneakQuery.status === 401 || sneakQuery.status === 403, `unauthenticated query must fail, got ${sneakQuery.status}`)

const startBody = {
  matchId,
  gameId: 'gm_conformance',
  gameSlug: GOMOKU_SLUG,
  rulesVersion: GOMOKU_RULES_VERSION,
  seats: [
    { seat: '1', playerId: 'pl_black' },
    { seat: '2', playerId: 'pl_white' },
  ],
}
const sneakStart = await json('/v1/platform/matches', { method: 'POST', body: JSON.stringify(startBody) })
expect(sneakStart.status === 401 || sneakStart.status === 403, `unauthenticated platform start must fail, got ${sneakStart.status}`)

const started = await json('/v1/platform/matches', {
  method: 'POST',
  headers: { authorization: `Bearer ${secret}` },
  body: JSON.stringify(startBody),
})
expect(started.status === 200, `platform start ${started.status} ${JSON.stringify(started.body)}`)
const startedSeats = (started.body as { seats?: Array<{ role?: string }> }).seats ?? []
expect(startedSeats.length === 2 && startedSeats.every((row) => typeof row.role === 'string' && row.role.length > 0), 'start assigns roles')

const ghost = await json('/v1/session', { method: 'POST', body: JSON.stringify({ ticket: ticket('1', `mt_ghost_${Date.now()}`, 'pl_ghost') }) })
expect(ghost.status === 404, `session without platform-start must 404, got ${ghost.status}`)

const jb = await json('/v1/session', { method: 'POST', body: JSON.stringify({ ticket: black }) })
const jw = await json('/v1/session', { method: 'POST', body: JSON.stringify({ ticket: white }) })
expect(jb.status === 200 && jw.status === 200, 'session join')
expect(typeof (jb.body as { role?: string }).role === 'string' && (jb.body as { role: string }).role.length > 0, 'session role required')
const spectatorUrl = (jb.body as { spectatorUrl: string }).spectatorUrl
expect(spectatorUrl.includes(matchId), 'session spectatorUrl contains matchId')

const liveHtml = await fetch(spectatorUrl, { headers: { accept: 'text/html' } })
expect(liveHtml.status === 200, `live spectator ${liveHtml.status}`)

const playing = await json('/v1/view', { headers: { authorization: `Bearer ${black}` } })
expect((playing.body as { status?: string }).status === 'playing', 'session joins already-playing')
expect((playing.body as { seat?: string }).seat === '1', 'playing view.seat is hall slot')
expect(typeof (playing.body as { role?: string }).role === 'string' && (playing.body as { role: string }).role.length > 0, 'playing view has role')

const sneakReady = await json('/v1/ready', { method: 'POST', body: JSON.stringify({ ready: true }) })
expect(sneakReady.status === 401 || sneakReady.status === 403, `unauthenticated ready must fail, got ${sneakReady.status}`)
const playingReady = await json('/v1/ready', {
  method: 'POST',
  headers: { authorization: `Bearer ${black}` },
  body: JSON.stringify({ ready: true }),
})
expect(playingReady.status === 409, `ready on a playing match must 409, got ${playingReady.status}`)

const probed = await json('/v1/query', {
  method: 'POST',
  headers: { authorization: `Bearer ${black}` },
  body: JSON.stringify({ name: 'threats', args: {} }),
})
expect(probed.status === 200 && (probed.body as { name?: string }).name === 'threats', 'threats query')

async function act(tok: string, x: number, y: number) {
  return json('/v1/act', {
    method: 'POST',
    headers: { authorization: `Bearer ${tok}` },
    body: JSON.stringify({ type: 'place', x, y }),
  })
}

async function colorOf(tok: string) {
  const v = await json('/v1/view', { headers: { authorization: `Bearer ${tok}` } })
  const body = v.body as { seat?: string; role?: string }
  expect(body.seat === '1' || body.seat === '2', 'playing view.seat stays hall slot')
  return body.role
}

const blackTok = (await colorOf(black)) === 'black' ? black : white
const whiteTok = blackTok === black ? white : black

const first = await act(blackTok, 7, 7)
expect(first.status === 200, 'first black move')
const occupied = await act(whiteTok, 7, 7)
expect(occupied.status === 400, 'illegal occupy')
expect(Array.isArray((occupied.body as { legalActions?: unknown[] }).legalActions), 'legalActions on illegal')

const script = [
  ['w', 0, 0],
  ['b', 8, 7],
  ['w', 1, 0],
  ['b', 9, 7],
  ['w', 2, 0],
  ['b', 10, 7],
  ['w', 3, 0],
  ['b', 11, 7],
] as const
for (const [who, x, y] of script) {
  const tok = who === 'b' ? blackTok : whiteTok
  const res = await act(tok, x, y)
  expect(res.status === 200, `move ${who} ${x},${y} -> ${res.status} ${JSON.stringify(res.body)}`)
}

const end = await json('/v1/view', { headers: { authorization: `Bearer ${blackTok}` } })
const view = end.body as {
  status: string
  ended?: {
    kind: string
    winnerSeat?: string
    winnerPlayerId?: string
    method?: string
    details?: Array<{ label?: string; value?: unknown }>
  }
  spectatorUrl: string
}
expect(view.status === 'ended', `expected ended, got ${JSON.stringify(end.body)}`)
expect(view.ended?.winnerSeat === 'black', 'black should win')
expect(typeof view.ended?.winnerPlayerId === 'string' && view.ended.winnerPlayerId.length > 0, 'winner player id')
expect(view.ended?.method === 'Five in a row', 'winner method')
expect(view.ended?.details?.some((detail) => detail.label === 'Winning direction' && detail.value === 'horizontal'), 'winner details')
expect(view.spectatorUrl === spectatorUrl, 'view still carries spectatorUrl')

const spec = await json(`/v1/spectate/${matchId}`)
expect(spec.status === 200, 'json spectate')
expect((spec.body as { status: string }).status === 'ended', 'spectator sees ended')
expect(JSON.stringify((spec.body as { ended?: unknown }).ended) === JSON.stringify(view.ended), 'spectator preserves complete outcome')

console.log('PASS dsh-gomoku conformance')
console.log(`spectatorUrl ${spectatorUrl}`)
