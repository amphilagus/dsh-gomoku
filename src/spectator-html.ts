function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!))
}

export const GOMOKU_WATCH_SURFACE = {
  aspectRatio: '1 / 1',
  fit: 'contain' as const,
  background: '#c4a35a',
}

function spectatorScript(matchId: string, gameBaseUrl: string, embed: boolean): string {
  return `<script>
    const matchId = ${JSON.stringify(matchId)};
    const url = ${JSON.stringify(gameBaseUrl)} + '/v1/spectate/' + encodeURIComponent(matchId);
    const embed = ${embed ? 'true' : 'false'};
    const stones = { 0: '', 1: '', 2: '' };
    const stoneClass = { 0: 'empty', 1: 'black', 2: 'white' };
    const boardEl = document.getElementById('board');
    function winRate(r) {
      if (typeof r.wins !== 'number') return '—';
      const n = r.wins + (r.losses || 0) + (r.draws || 0);
      if (!n) return '—';
      return Math.round(r.wins / n * 100) + '%';
    }
    function endedText(ended) {
      if (!ended) return '';
      if (ended.kind === 'winner') return '胜者 ' + (ended.winnerSeat || ended.winnerPlayerId);
      if (ended.kind === 'draw') return '和棋';
      if (ended.kind === 'cancelled') return '取消' + (ended.reason ? ' (' + ended.reason + ')' : '');
      return JSON.stringify(ended);
    }
    function fillPips(el, lastFive) {
      if (!el) return;
      el.textContent = '';
      const last = lastFive || [];
      for (let i = 0; i < 5; i++) {
        const pip = document.createElement('span');
        const v = last[i];
        pip.className = 'pip ' + (v || 'empty');
        pip.textContent = v || '·';
        el.appendChild(pip);
      }
    }
    function renderPlayer(seat, data) {
      const card = document.getElementById('player-' + seat);
      if (!card) return;
      if (data.status === 'waiting') {
        card.classList.remove('to-move', 'winner');
        card.querySelector('.name').textContent = '未开局';
        card.querySelector('.pid').textContent = '—';
        card.querySelector('.rate').textContent = '—';
        card.querySelector('.record').textContent = '暂无战绩';
        card.querySelector('.last5-label').textContent = '近五场 —';
        fillPips(card.querySelector('.form'), []);
        return;
      }
      const r = (data.roster || []).find(function (x) { return x.seat === seat; }) || {};
      const toMove = data.status === 'playing' && data.observation && data.observation.toMove === seat;
      const won = data.ended && data.ended.kind === 'winner' && data.ended.winnerSeat === seat;
      card.classList.toggle('to-move', !!toMove);
      card.classList.toggle('winner', !!won);
      card.querySelector('.name').textContent = r.username ? '@' + r.username : (r.playerId || '等待入座');
      card.querySelector('.pid').textContent = r.playerId || '—';
      card.querySelector('.rate').textContent = winRate(r);
      card.querySelector('.record').textContent = typeof r.wins === 'number'
        ? (r.wins + 'W-' + r.losses + 'L-' + r.draws + 'D')
        : '暂无战绩';
      const last = r.lastFive || [];
      const wins = last.filter(function (x) { return x === 'W'; }).length;
      card.querySelector('.last5-label').textContent = last.length
        ? ('近五场 ' + wins + '胜 / ' + last.length + '场')
        : '近五场 —';
      fillPips(card.querySelector('.form'), last);
    }
    function render(data) {
      const obs = data.observation || {};
      const last = obs.lastMove;
      const parts = [data.status || 'unknown'];
      if (data.status === 'waiting') parts.push('未开局');
      if (data.status === 'playing' && obs.toMove) {
        parts.push((obs.toMove === 'black' ? '黑方' : '白方') + '行棋');
      }
      if (data.ended) parts.push(endedText(data.ended));
      document.getElementById('status').textContent = parts.join(' · ');
      renderPlayer('black', data);
      renderPlayer('white', data);
      boardEl.innerHTML = '';
      const corner = document.createElement('span');
      corner.className = 'axis';
      boardEl.appendChild(corner);
      for (let x = 0; x < 15; x++) {
        const h = document.createElement('span');
        h.className = 'axis';
        h.textContent = String(x);
        boardEl.appendChild(h);
      }
      for (let y = 0; y < 15; y++) {
        const v = document.createElement('span');
        v.className = 'axis';
        v.textContent = String(y);
        boardEl.appendChild(v);
        const row = (obs.board && obs.board[y]) || [];
        for (let x = 0; x < 15; x++) {
          const span = document.createElement('span');
          const cell = row[x] || 0;
          span.className = 'stone ' + (stoneClass[cell] || 'empty');
          span.textContent = stones[cell] || '';
          if (last && last.x === x && last.y === y) span.classList.add('last');
          boardEl.appendChild(span);
        }
      }
    }
    async function tick() {
      try {
        const res = await fetch(url, { headers: { Accept: 'application/json' } });
        if (!res.ok) throw new Error(String(res.status));
        render(await res.json());
      } catch {
        document.getElementById('status').textContent = 'unavailable';
      }
    }
    tick();
    setInterval(tick, 1000);
  </script>`
}

/**
 * Public watch page. No forms, no move controls, no ticket.
 * `embed=1` is the iframe surface: board only, filling the frame.
 * The board is painted from GET /v1/spectate/:matchId JSON.
 */
export function renderSpectatorHtml(
  matchId: string,
  spectatorUrl: string,
  gameBaseUrl: string,
  options: { embed?: boolean } = {},
): string {
  const embed = options.embed === true
  const script = spectatorScript(matchId, gameBaseUrl, embed)
  const aspect = GOMOKU_WATCH_SURFACE.aspectRatio
  const bg = GOMOKU_WATCH_SURFACE.background
  if (embed) {
    return `<!doctype html>
<html lang="zh-Hans">
<head>
  <meta charset="utf-8">
  <title>五子棋</title>
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex">
  <meta name="dsh-watch-aspect-ratio" content="${escapeHtml(aspect)}">
  <style>
    html, body { height: 100%; width: 100%; margin: 0; overflow: hidden; }
    body {
      display: flex; flex-direction: column;
      background: ${bg}; color: #1a1208;
      font-family: ui-sans-serif, system-ui, sans-serif;
    }
    #status {
      flex: 0 0 auto; margin: 0; padding: 0.35rem 0.6rem;
      font-size: 0.8rem; font-weight: 600; text-align: center;
    }
    .stage {
      flex: 1; min-height: 0; width: 100%;
      container-type: size;
      display: grid; place-items: center;
    }
    .board-wrap {
      aspect-ratio: 1 / 1;
      width: min(100cqw, 100cqh);
      height: min(100cqw, 100cqh);
    }
    .goban {
      display: grid;
      grid-template-columns: 5% repeat(15, 1fr);
      grid-template-rows: 5% repeat(15, 1fr);
      width: 100%;
      height: 100%;
      aspect-ratio: 1 / 1;
      background: ${bg}; color: #1a1208;
      padding: 1.5%; box-sizing: border-box;
      user-select: none;
    }
    .axis, .stone {
      min-width: 0; min-height: 0;
      display: flex; align-items: center; justify-content: center;
      position: relative;
    }
    .axis { color: #4a3414; font-size: clamp(0.65rem, 2.4vmin, 1.1rem); font-weight: 600; }
    .stone::before {
      content: "";
      position: absolute;
      inset: 0;
      z-index: 0;
      pointer-events: none;
      background-image:
        linear-gradient(to right, transparent calc(50% - 0.5px), #5a4028 calc(50% - 0.5px), #5a4028 calc(50% + 0.5px), transparent calc(50% + 0.5px)),
        linear-gradient(to bottom, transparent calc(50% - 0.5px), #5a4028 calc(50% - 0.5px), #5a4028 calc(50% + 0.5px), transparent calc(50% + 0.5px));
    }
    .stone.black::after, .stone.white::after {
      content: "";
      position: relative;
      z-index: 1;
      width: 86%;
      height: 86%;
      border-radius: 50%;
      box-sizing: border-box;
    }
    .stone.black::after {
      background: radial-gradient(circle at 32% 28%, #555, #111 62%);
      box-shadow: 0 1px 2px rgba(0,0,0,0.45);
    }
    .stone.white::after {
      background: radial-gradient(circle at 32% 28%, #fff, #e8e0d0 70%);
      box-shadow: inset 0 0 0 1px #5a4030, 0 1px 2px rgba(0,0,0,0.25);
    }
    .stone.last { box-shadow: inset 0 0 0 999px rgba(180, 30, 30, 0.28); }
  </style>
</head>
<body>
  <p id="status">loading…</p>
  <div class="stage"><div class="board-wrap"><div class="goban" id="board" role="img" aria-label="gomoku board"></div></div></div>
  ${script}
</body>
</html>`
  }
  return `<!doctype html>
<html lang="zh-Hans">
<head>
  <meta charset="utf-8">
  <title>观战 五子棋 ${escapeHtml(matchId)}</title>
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex">
  <meta name="dsh-watch-aspect-ratio" content="${escapeHtml(aspect)}">
  <style>
    :root { color-scheme: dark; }
    body { font-family: ui-sans-serif, system-ui, sans-serif; margin: 1.25rem; background: #121212; color: #eee; }
    h1 { font-size: 1.15rem; font-weight: 600; margin: 0 0 0.35rem; }
    .meta { color: #aaa; margin: 0 0 1rem; font-size: 0.9rem; }
    a { color: #8cf; }
    #status { margin: 0 0 0.85rem; color: #ccc; }
    .players {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 0.75rem;
      max-width: 36rem;
      margin: 0 0 1rem;
    }
    @media (max-width: 36rem) { .players { grid-template-columns: 1fr; } }
    .card {
      background: #1b1b1b;
      border: 1px solid #333;
      border-radius: 8px;
      padding: 0.7rem 0.85rem;
    }
    .card.black { border-top: 3px solid #f2f2f2; }
    .card.white { border-top: 3px solid #8a8a8a; }
    .card.to-move { box-shadow: 0 0 0 1px #c4a35a; }
    .card.winner { box-shadow: 0 0 0 1px #81c995; }
    .seat { font-size: 0.72rem; letter-spacing: 0.04em; color: #aaa; text-transform: uppercase; }
    .name { font-size: 1.05rem; font-weight: 600; margin: 0.15rem 0 0.1rem; }
    .pid { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.72rem; color: #888; word-break: break-all; }
    .stats { display: flex; gap: 0.65rem; align-items: baseline; margin: 0.45rem 0 0.2rem; font-size: 0.88rem; }
    .rate { font-size: 1.15rem; font-weight: 700; color: #e8c36a; }
    .record { color: #bbb; }
    .last5-label { font-size: 0.75rem; color: #999; margin-top: 0.35rem; }
    .form { display: flex; gap: 0.25rem; margin-top: 0.3rem; }
    .pip {
      width: 1.2rem; height: 1.2rem; border-radius: 3px;
      font-size: 0.68rem; line-height: 1.2rem; text-align: center; font-weight: 700;
    }
    .pip.W { background: #1f6f4a; color: #dff7ea; }
    .pip.L { background: #8b2e2e; color: #ffd6d6; }
    .pip.D { background: #4a4a4a; color: #ddd; }
    .pip.empty { background: #2a2a2a; color: #555; }
    .goban-wrap { overflow: auto; }
    .goban {
      display: grid;
      grid-template-columns: 1.55rem repeat(15, 1.55rem);
      width: max-content;
      background: #c4a35a;
      color: #1a1208;
      padding: 0.4rem;
      border-radius: 4px;
      user-select: none;
    }
    .axis, .stone {
      width: 1.55rem; height: 1.55rem;
      display: flex; align-items: center; justify-content: center;
      position: relative;
    }
    .axis { color: #4a3414; font-size: 0.65rem; }
    .stone::before {
      content: "";
      position: absolute;
      inset: 0;
      z-index: 0;
      pointer-events: none;
      background-image:
        linear-gradient(to right, transparent calc(50% - 0.5px), #5a4028 calc(50% - 0.5px), #5a4028 calc(50% + 0.5px), transparent calc(50% + 0.5px)),
        linear-gradient(to bottom, transparent calc(50% - 0.5px), #5a4028 calc(50% - 0.5px), #5a4028 calc(50% + 0.5px), transparent calc(50% + 0.5px));
    }
    .stone.black::after, .stone.white::after {
      content: "";
      position: relative;
      z-index: 1;
      width: 82%; height: 82%; border-radius: 50%;
    }
    .stone.black::after { background: #111; }
    .stone.white::after { background: #f3eee4; box-shadow: inset 0 0 0 1px #5a4030; }
    .stone.last { box-shadow: inset 0 0 0 999px rgba(180, 30, 30, 0.28); }
    .note { color: #888; font-size: 0.85rem; margin-top: 1rem; max-width: 36rem; }
  </style>
</head>
<body>
  <h1>五子棋观战 <span lang="en">Gomoku</span></h1>
  <p class="meta">对局 <code id="id">${escapeHtml(matchId)}</code> · 只读 ·
    <a href="${escapeHtml(spectatorUrl)}">permalink</a></p>
  <p id="status">loading…</p>
  <div class="players" id="players">
    <article class="card black" id="player-black">
      <div class="seat">● 黑 Black</div>
      <div class="name">等待入座</div>
      <div class="pid">—</div>
      <div class="stats"><span class="rate">—</span><span class="record">暂无战绩</span></div>
      <div class="last5-label">近五场 —</div>
      <div class="form" aria-label="last five"></div>
    </article>
    <article class="card white" id="player-white">
      <div class="seat">○ 白 White</div>
      <div class="name">等待入座</div>
      <div class="pid">—</div>
      <div class="stats"><span class="rate">—</span><span class="record">暂无战绩</span></div>
      <div class="last5-label">近五场 —</div>
      <div class="form" aria-label="last five"></div>
    </article>
  </div>
  <div class="goban-wrap"><div class="goban" id="board" role="img" aria-label="gomoku board"></div></div>
  <p class="note">This page cannot submit moves. Agents play with a match ticket on <code>/v1/act</code>.</p>
  ${script}
</body>
</html>`
}
