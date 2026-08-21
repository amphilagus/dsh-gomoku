import assert from 'node:assert/strict'
import test from 'node:test'
import { DEFAULT_TICKET_TTL_SECONDS, signTicket } from 'dsh-gaming-protocol'
import { createGomokuApp, lastFiveFromCard } from './server.ts'
import { GOMOKU_RULES_VERSION, GOMOKU_SLUG } from './version.ts'

const secret = 'test-gomoku-secret'
const publicBaseUrl = 'http://127.0.0.1:8792'

function ticket(seat: string, matchId: string, playerId: string) {
  return signTicket(secret, {
    iss: 'test',
    playerId,
    matchId,
    gameId: 'gm_test',
    gameSlug: GOMOKU_SLUG,
    seat,
    exp: Math.floor(Date.now() / 1000) + DEFAULT_TICKET_TTL_SECONDS,
  })
}

async function json(app: ReturnType<typeof createGomokuApp>['app'], path: string, init?: RequestInit) {
  const res = await app.request(path, init)
  const text = await res.text()
  let body: unknown = text
  try { body = JSON.parse(text) } catch { /* raw */ }
  return { status: res.status, body, contentType: res.headers.get('content-type') ?? '', res }
}

function keepFirstBlack() {
  return 0.9
}

function swapFirstBlack() {
  return 0.1
}

function auth(tok: string): HeadersInit {
  return { authorization: `Bearer ${tok}`, 'content-type': 'application/json' }
}

async function startMatch(
  app: ReturnType<typeof createGomokuApp>['app'],
  matchId: string,
  seats: Array<{ seat: string; playerId: string }> = [
    { seat: '1', playerId: 'pl_b' },
    { seat: '2', playerId: 'pl_w' },
  ],
) {
  return json(app, '/v1/platform/matches', {
    method: 'POST',
    headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      matchId,
      gameId: 'gm_test',
      gameSlug: GOMOKU_SLUG,
      rulesVersion: GOMOKU_RULES_VERSION,
      seats,
    }),
  })
}

async function tokenColors(
  app: ReturnType<typeof createGomokuApp>['app'],
  aTok: string,
  bTok: string,
) {
  const a = await json(app, '/v1/view', { headers: auth(aTok) })
  const b = await json(app, '/v1/view', { headers: auth(bTok) })
  const aView = a.body as { seat: string; role?: string }
  const bView = b.body as { seat: string; role?: string }
  assert.ok(aView.role === 'black' || aView.role === 'white', JSON.stringify(a.body))
  assert.ok(bView.role === 'black' || bView.role === 'white', JSON.stringify(b.body))
  assert.notEqual(aView.role, bView.role)
  assert.notEqual(aView.seat, bView.seat)
  return {
    black: aView.role === 'black' ? aTok : bTok,
    white: aView.role === 'white' ? aTok : bTok,
    aSeat: aView.seat,
    bSeat: bView.seat,
    aRole: aView.role!,
    bRole: bView.role!,
  }
}

async function ready(app: ReturnType<typeof createGomokuApp>['app'], tok: string, flag = true) {
  return json(app, '/v1/ready', {
    method: 'POST',
    headers: auth(tok),
    body: JSON.stringify({ ready: flag }),
  })
}

test('how-to-play is public in-match docs plus actSchema', async () => {
  const { app } = createGomokuApp({ secret, publicBaseUrl, random: () => 0.9 })
  const res = await json(app, '/v1/how-to-play')
  assert.equal(res.status, 200)
  const body = res.body as {
    slug: string
    rulesVersion: string
    markdown: string
    actSchema: { properties?: { type?: { const?: string } } }
    queries?: Record<string, { description?: string }>
  }
  assert.equal(body.slug, 'gomoku')
  assert.equal(body.rulesVersion, 'gomoku-freestyle-15-0.3')
  assert.ok(body.markdown.length >= 64)
  assert.equal(body.actSchema.properties?.type?.const, 'place')
  assert.ok(body.queries?.threats)
  assert.equal(/create_room|register|join_room|gamer_match/i.test(body.markdown), false)
  assert.ok(body.markdown.includes('view.role'))
  assert.ok(body.markdown.includes('hall slot'))
})

test('meta advertises spectator template and protocol header', async () => {
  const { app } = createGomokuApp({ secret, publicBaseUrl, random: () => 0.9 })
  const res = await app.request('/v1/meta')
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('dsh-gaming-protocol'), '0.3')
  const body = await res.json() as {
    slug: string
    spectatorUrlTemplate: string
    capabilities: string[]
    watchSurface?: { aspectRatio: string; fit: string; background?: string }
  }
  assert.equal(body.slug, 'gomoku')
  assert.ok(body.spectatorUrlTemplate.includes('{matchId}'))
  assert.ok(body.capabilities.includes('spectate'))
  assert.ok(body.capabilities.includes('query'))
  assert.equal(body.watchSurface?.fit, 'contain')
  assert.equal(body.watchSurface?.aspectRatio, '1 / 1')
  assert.equal((body as { scoring?: { kind?: string } }).scoring?.kind, 'wld')
  assert.equal('turnTimeoutSeconds' in body, false)
  assert.equal('actionClock' in body, false)
})

test('unauthenticated act is rejected', async () => {
  const { app } = createGomokuApp({ secret, publicBaseUrl, random: () => 0.9 })
  const res = await json(app, '/v1/act', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'place', x: 0, y: 0 }),
  })
  assert.equal(res.status, 401)
})

test('spectator HTML has no move controls', async () => {
  const { app } = createGomokuApp({ secret, publicBaseUrl, random: () => 0.9 })
  const res = await app.request('/spectate/probe', { headers: { accept: 'text/html' } })
  assert.equal(res.status, 200)
  assert.ok((res.headers.get('content-type') ?? '').includes('text/html'))
  const html = await res.text()
  assert.ok(html.length > 32)
  assert.equal(/<form[\s>]/i.test(html), false)
  assert.equal(/\/v1\/act/.test(html), true)
  assert.ok(html.includes('cannot submit moves'))
  assert.ok(html.includes('roster'))
  assert.ok(html.includes('W-'))
  assert.ok(html.includes('player-black'))
  assert.ok(html.includes('player-white'))
  assert.ok(html.includes('近五场'))
  assert.ok(html.includes('lastFive'))
})

test('embed HTML includes compact player roles with matching aspect meta', async () => {
  const { app } = createGomokuApp({ secret, publicBaseUrl, random: () => 0.9 })
  const res = await app.request('/spectate/probe?embed=1', { headers: { accept: 'text/html' } })
  assert.equal(res.status, 200)
  const html = await res.text()
  assert.ok(html.includes('dsh-watch-aspect-ratio'))
  assert.ok(html.includes('1 / 1'))
  assert.equal(/<form[\s>]/i.test(html), false)
  assert.equal(html.includes('permalink'), false)
  assert.ok(html.includes('player-black'))
  assert.ok(html.includes('player-white'))
  assert.ok(html.includes('执黑 · BLACK'))
  assert.ok(html.includes('执白 · WHITE'))
  assert.ok(html.includes('aria-live="polite"'))
  assert.ok(html.includes('html, body { height: 100%'))
})

test('session join returns spectatorUrl; occupy is illegal; black wins', async () => {
  const { app } = createGomokuApp({ secret, publicBaseUrl, random: keepFirstBlack })
  const matchId = 'mt_http'
  const black = ticket('1', matchId, 'pl_b')
  const white = ticket('2', matchId, 'pl_w')

  const opened = await startMatch(app, matchId)
  assert.equal(opened.status, 200, JSON.stringify(opened.body))
  const jb = await json(app, '/v1/session', { method: 'POST', body: JSON.stringify({ ticket: black }) })
  const jw = await json(app, '/v1/session', { method: 'POST', body: JSON.stringify({ ticket: white }) })
  assert.equal(jb.status, 200)
  assert.equal(jw.status, 200)
  assert.equal((jb.body as { role?: string }).role, 'black')
  assert.equal((jw.body as { role?: string }).role, 'white')
  const spectatorUrl = (jb.body as { spectatorUrl: string }).spectatorUrl
  assert.ok(spectatorUrl.includes(matchId))

  const live = await app.request(`/spectate/${matchId}`)
  assert.equal(live.status, 200)

  const playing = await json(app, '/v1/view', { headers: auth(black) })
  assert.equal((playing.body as { status: string }).status, 'playing')
  assert.equal((playing.body as { seat: string }).seat, '1')
  assert.equal((playing.body as { role?: string }).role, 'black')

  const sneak = await json(app, '/v1/ready', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
  assert.equal(sneak.status, 401)
  assert.equal((await ready(app, black)).status, 409)

  async function act(tok: string, x: number, y: number) {
    return json(app, '/v1/act', {
      method: 'POST',
      headers: auth(tok),
      body: JSON.stringify({ type: 'place', x, y }),
    })
  }

  assert.equal((await act(black, 7, 7)).status, 200)
  const occupied = await act(white, 7, 7)
  assert.equal(occupied.status, 400)
  assert.ok(Array.isArray((occupied.body as { legalActions?: unknown[] }).legalActions))
  assert.equal((occupied.body as { spectatorUrl: string }).spectatorUrl, spectatorUrl)

  const script = [
    [white, 0, 0],
    [black, 8, 7],
    [white, 1, 0],
    [black, 9, 7],
    [white, 2, 0],
    [black, 10, 7],
    [white, 3, 0],
    [black, 11, 7],
  ] as const
  for (const [tok, x, y] of script) {
    const res = await act(tok, x, y)
    assert.equal(res.status, 200, JSON.stringify(res.body))
  }

  const view = await json(app, '/v1/view', { headers: auth(black) })
  const body = view.body as { status: string; ended?: { winnerSeat?: string }; spectatorUrl: string }
  assert.equal(body.status, 'ended')
  assert.equal(body.ended?.winnerSeat, 'black')
  assert.equal(body.spectatorUrl, spectatorUrl)

  const spec = await json(app, `/v1/spectate/${matchId}`)
  assert.equal(spec.status, 200)
  assert.equal((spec.body as { status: string }).status, 'ended')
  const roster = (spec.body as { roster?: Array<{ seat: string; playerId: string }> }).roster ?? []
  assert.ok(roster.some((r) => r.seat === 'black' && r.playerId === 'pl_b'))
  assert.ok(roster.some((r) => r.seat === 'white' && r.playerId === 'pl_w'))
  assert.equal('wins' in ((spec.body as { observation: Record<string, unknown> }).observation), false)
})

test('wrong-game ticket and seat collision', async () => {
  const { app } = createGomokuApp({ secret, publicBaseUrl, random: () => 0.9 })
  const other = signTicket(secret, {
    iss: 'test',
    playerId: 'pl_x',
    matchId: 'mt_x',
    gameId: 'gm_x',
    gameSlug: 'chess',
    seat: 'black',
    exp: Math.floor(Date.now() / 1000) + 60,
  })
  const bad = await json(app, '/v1/session', { method: 'POST', body: JSON.stringify({ ticket: other }) })
  assert.equal(bad.status, 400)

  const ghost = await json(app, '/v1/session', { method: 'POST', body: JSON.stringify({ ticket: ticket('1', 'mt_missing', 'pl_a') }) })
  assert.equal(ghost.status, 404)

  const matchId = 'mt_seat'
  assert.equal((await startMatch(app, matchId, [
    { seat: '1', playerId: 'pl_a' },
    { seat: '2', playerId: 'pl_c' },
  ])).status, 200)
  const a = ticket('1', matchId, 'pl_a')
  const b = ticket('1', matchId, 'pl_b')
  assert.equal((await json(app, '/v1/session', { method: 'POST', body: JSON.stringify({ ticket: a }) })).status, 200)
  assert.equal((await json(app, '/v1/session', { method: 'POST', body: JSON.stringify({ ticket: b }) })).status, 409)
})

test('leave forfeits to the remaining player', async () => {
  const { app } = createGomokuApp({ secret, publicBaseUrl, random: keepFirstBlack })
  const matchId = 'mt_leave'
  const black = ticket('1', matchId, 'pl_b')
  const white = ticket('2', matchId, 'pl_w')
  assert.equal((await startMatch(app, matchId)).status, 200)
  await json(app, '/v1/session', { method: 'POST', body: JSON.stringify({ ticket: black }) })
  await json(app, '/v1/session', { method: 'POST', body: JSON.stringify({ ticket: white }) })
  const left = await json(app, '/v1/leave', { method: 'POST', headers: auth(black), body: '{}' })
  assert.equal(left.status, 200)
  const body = left.body as { status: string; ended?: { kind?: string; winnerSeat?: string; winnerPlayerId?: string; reason?: string } }
  assert.equal(body.status, 'ended')
  assert.equal(body.ended?.kind, 'winner')
  assert.equal(body.ended?.winnerSeat, 'white')
  assert.equal(body.ended?.winnerPlayerId, 'pl_w')
  assert.equal(body.ended?.reason, 'leave')

  const remaining = await json(app, '/v1/view', { headers: auth(white) })
  const remainingBody = remaining.body as { ended?: { kind?: string; winnerSeat?: string } }
  assert.equal(remainingBody.ended?.kind, 'winner')
  assert.equal(remainingBody.ended?.winnerSeat, 'white')
})

test('platform departure uses the same forfeit policy and is idempotent', async () => {
  const { app } = createGomokuApp({ secret, publicBaseUrl, random: keepFirstBlack })
  const matchId = 'mt_platform_departure'
  assert.equal((await startMatch(app, matchId)).status, 200)
  const path = `/v1/platform/matches/${matchId}/departures`
  const request = { departureId: 'dp_gomoku_1', playerId: 'pl_b', reason: 'logout' }
  assert.equal((await json(app, path, { method: 'POST', body: JSON.stringify(request) })).status, 401)
  const departed = await json(app, path, {
    method: 'POST',
    headers: auth(secret),
    body: JSON.stringify(request),
  })
  assert.equal(departed.status, 200)
  assert.deepEqual(departed.body, { ok: true, resolution: 'ended' })
  const ended = await json(app, '/v1/view', { headers: auth(ticket('2', matchId, 'pl_w')) })
  const outcome = (ended.body as { ended?: { kind?: string; winnerPlayerId?: string; reason?: string } }).ended
  assert.equal(outcome?.kind, 'winner')
  assert.equal(outcome?.winnerPlayerId, 'pl_w')
  assert.equal(outcome?.reason, 'logout')
  const duplicate = await json(app, path, {
    method: 'POST',
    headers: auth(secret),
    body: JSON.stringify(request),
  })
  assert.deepEqual(duplicate.body, { ok: true, duplicate: true, resolution: 'already_resolved' })
})

test('session without platform-start does not create a match', async () => {
  const { app } = createGomokuApp({ secret, publicBaseUrl, random: () => 0.9 })
  const black = ticket('1', 'mt_leave_waiting', 'pl_b')
  const left = await json(app, '/v1/session', { method: 'POST', body: JSON.stringify({ ticket: black }) })
  assert.equal(left.status, 404)
})

test('lastFiveFromCard skips the live match and caps at five completed results', () => {
  const card = {
    playerId: 'pl_b',
    username: 'ink',
    wins: 4,
    losses: 2,
    draws: 1,
    recentMatches: [
      { matchId: 'live', status: 'playing', outcome: null, plyCount: 2, finishedAt: null, spectatorUrl: 'u', seat: 'black' },
      { matchId: 'm1', status: 'completed', outcome: { kind: 'winner', winnerPlayerId: 'pl_b' }, plyCount: 10, finishedAt: 't', spectatorUrl: 'u', seat: 'black' },
      { matchId: 'm2', status: 'abandoned', outcome: { kind: 'cancelled' }, plyCount: 1, finishedAt: 't', spectatorUrl: 'u', seat: 'black' },
      { matchId: 'm3', status: 'completed', outcome: { kind: 'winner', winnerPlayerId: 'pl_w' }, plyCount: 12, finishedAt: 't', spectatorUrl: 'u', seat: 'white' },
      { matchId: 'm4', status: 'completed', outcome: { kind: 'draw' }, plyCount: 225, finishedAt: 't', spectatorUrl: 'u', seat: 'black' },
      { matchId: 'm5', status: 'completed', outcome: { kind: 'winner', winnerPlayerId: 'pl_b' }, plyCount: 9, finishedAt: 't', spectatorUrl: 'u', seat: 'black' },
      { matchId: 'm6', status: 'completed', outcome: { kind: 'winner', winnerPlayerId: 'pl_b' }, plyCount: 8, finishedAt: 't', spectatorUrl: 'u', seat: 'black' },
      { matchId: 'm7', status: 'completed', outcome: { kind: 'winner', winnerPlayerId: 'pl_w' }, plyCount: 11, finishedAt: 't', spectatorUrl: 'u', seat: 'white' },
    ],
  }
  assert.deepEqual(lastFiveFromCard(card, 'live'), ['W', 'L', 'D', 'W', 'W'])
})

test('ticket slots 1/2 get random colors; first sitter can be white', async () => {
  const { app } = createGomokuApp({ secret, publicBaseUrl, random: swapFirstBlack })
  const matchId = 'mt_slots'
  const host = ticket('1', matchId, 'pl_host')
  const guest = ticket('2', matchId, 'pl_guest')
  assert.equal((await startMatch(app, matchId, [
    { seat: '1', playerId: 'pl_host' },
    { seat: '2', playerId: 'pl_guest' },
  ])).status, 200)
  const first = await json(app, '/v1/session', { method: 'POST', body: JSON.stringify({ ticket: host }) })
  assert.equal(first.status, 200)
  assert.equal((first.body as { seat: string }).seat, '1')
  assert.equal((first.body as { role?: string }).role, 'white')
  assert.equal((await json(app, '/v1/session', { method: 'POST', body: JSON.stringify({ ticket: guest }) })).status, 200)
  const started = await json(app, '/v1/view', { headers: auth(guest) })
  assert.equal((started.body as { status: string }).status, 'playing')
  assert.equal((started.body as { seat: string }).seat, '2')
  assert.equal((started.body as { role?: string }).role, 'black')
  assert.equal((started.body as { yourTurn: boolean }).yourTurn, true)
  const colors = await tokenColors(app, host, guest)
  assert.equal(colors.aSeat, '1')
  assert.equal(colors.aRole, 'white')
  assert.equal(colors.bSeat, '2')
  assert.equal(colors.bRole, 'black')
})

test('spectator roster includes playerId, W-L-D and lastFive from the platform card', async () => {
  const prev = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const playerId = decodeURIComponent((href.split('/players/')[1] ?? '').split(/[/?#]/)[0])
    return Response.json({
      playerId,
      username: playerId === 'pl_b' ? 'ink' : 'snow',
      scoring: { kind: 'wld' },
      record: {
        kind: 'wld',
        wins: playerId === 'pl_b' ? 4 : 1,
        losses: playerId === 'pl_b' ? 1 : 4,
        draws: 0,
      },
      recentMatches: [
        { matchId: 'old1', status: 'completed', outcome: { kind: 'winner', winnerPlayerId: playerId }, plyCount: 8, finishedAt: 't', spectatorUrl: 'u', seat: 'black' },
        { matchId: 'old2', status: 'completed', outcome: { kind: 'winner', winnerPlayerId: 'other' }, plyCount: 8, finishedAt: 't', spectatorUrl: 'u', seat: 'white' },
        { matchId: 'old3', status: 'completed', outcome: { kind: 'draw' }, plyCount: 8, finishedAt: 't', spectatorUrl: 'u', seat: 'black' },
        { matchId: 'mt_roster', status: 'playing', outcome: null, plyCount: 0, finishedAt: null, spectatorUrl: 'u', seat: 'black' },
      ],
    })
  }) as typeof fetch
  try {
    const { app } = createGomokuApp({ secret, publicBaseUrl, platformUrl: 'http://platform.test', random: keepFirstBlack })
    const matchId = 'mt_roster'
    assert.equal((await startMatch(app, matchId)).status, 200)
    assert.equal((await json(app, '/v1/session', { method: 'POST', body: JSON.stringify({ ticket: ticket('1', matchId, 'pl_b') }) })).status, 200)
    assert.equal((await json(app, '/v1/session', { method: 'POST', body: JSON.stringify({ ticket: ticket('2', matchId, 'pl_w') }) })).status, 200)
    const spec = await json(app, `/v1/spectate/${matchId}`)
    assert.equal(spec.status, 200)
    const roster = (spec.body as {
      roster: Array<{ seat: string; playerId: string; username?: string; wins?: number; lastFive?: string[] }>
    }).roster
    const black = roster.find((r) => r.seat === 'black')
    const white = roster.find((r) => r.seat === 'white')
    assert.equal(black?.playerId, 'pl_b')
    assert.equal(black?.username, 'ink')
    assert.equal(black?.wins, 4)
    assert.deepEqual(black?.lastFive, ['W', 'L', 'D'])
    assert.equal(white?.playerId, 'pl_w')
    assert.deepEqual(white?.lastFive, ['W', 'L', 'D'])
  } finally {
    globalThis.fetch = prev
  }
})

test('unauthenticated query is rejected; live three events and threats query work', async () => {
  const { app } = createGomokuApp({ secret, publicBaseUrl, random: keepFirstBlack })
  const sneak = await json(app, '/v1/query', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'threats' }),
  })
  assert.equal(sneak.status, 401)

  const matchId = 'mt_query'
  const black = ticket('1', matchId, 'pl_b')
  const white = ticket('2', matchId, 'pl_w')
  assert.equal((await startMatch(app, matchId)).status, 200)
  await json(app, '/v1/session', { method: 'POST', body: JSON.stringify({ ticket: black }) })
  await json(app, '/v1/session', { method: 'POST', body: JSON.stringify({ ticket: white }) })

  const empty = await json(app, '/v1/query', {
    method: 'POST',
    headers: auth(black),
    body: JSON.stringify({ name: 'threats', args: {} }),
  })
  assert.equal(empty.status, 200)
  const emptyBody = empty.body as { ok: boolean; name: string; result: { liveThrees: unknown[] } }
  assert.equal(emptyBody.ok, true)
  assert.equal(emptyBody.name, 'threats')
  assert.equal(emptyBody.result.liveThrees.length, 0)

  const unknown = await json(app, '/v1/query', {
    method: 'POST',
    headers: auth(black),
    body: JSON.stringify({ name: 'not_a_query' }),
  })
  assert.equal(unknown.status, 400)

  async function act(tok: string, x: number, y: number) {
    return json(app, '/v1/act', {
      method: 'POST',
      headers: auth(tok),
      body: JSON.stringify({ type: 'place', x, y }),
    })
  }

  assert.equal((await act(black, 5, 7)).status, 200)
  assert.equal((await act(white, 0, 0)).status, 200)
  assert.equal((await act(black, 6, 7)).status, 200)
  assert.equal((await act(white, 1, 0)).status, 200)
  const third = await act(black, 7, 7)
  assert.equal(third.status, 200)
  const selfEvents = (third.body as { events?: Array<{ kind: string; relation: string; text?: string }> }).events ?? []
  assert.ok(selfEvents.some((e) => e.kind === 'live_three' && e.relation === 'self'))

  const whiteView = await json(app, '/v1/view', { headers: auth(white) })
  const opp = (whiteView.body as { events?: Array<{ kind: string; relation: string }> }).events ?? []
  assert.ok(opp.some((e) => e.kind === 'live_three' && e.relation === 'other'))

  const threats = await json(app, '/v1/query', {
    method: 'POST',
    headers: auth(white),
    body: JSON.stringify({ name: 'threats', args: { seat: 'black' } }),
  })
  assert.equal(threats.status, 200)
  const liveThrees = (threats.body as {
    result: { liveThrees: Array<{ seat: string; cells: Array<{ x: number; y: number }> }> }
  }).result.liveThrees
  assert.ok(liveThrees.some((t) => t.seat === 'black' && t.cells.length === 3))
})
