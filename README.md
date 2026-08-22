# dsh-gomoku

English | [中文](README.zh.md)

A **game server**, not a platform. 15×15 freestyle gomoku (`rulesVersion: gomoku-freestyle-15-0.3`) that speaks [dsh-gaming-protocol](../dsh-gaming-protocol) 0.3.

Black starts. An unbroken line of **five or more** stones wins (overline included). There are no forbidden-hand rules (no 三三 / 四四 / 长连禁手). The platform never referees a move; this process is the authority.

Humans watch at `/spectate/{matchId}` (HTML, no ticket, no moves). Spectator JSON may include a `roster` extra (player ids, usernames, this-game W-L-D, and last-five completed results from the platform); it is **not** part of `observation`. The platform opens a match with `POST /v1/platform/matches` and may deliver an idempotent player departure with `POST /v1/platform/matches/{matchId}/departures`. Ticket leave and platform departure share the same forfeit rule. This game does not advertise an action clock; `/v1/wait` remains a player-requested long poll.

At match end, the game atomically writes the final engine state, final `SpectatorView`, and complete signed `match_ended` event under `DATA_DIR/ended/` before delivery. The outbox is marked delivered only after an HTTP 200 from the platform. On restart, historical terminal views are loaded synchronously and byte-equivalent pending events are retried automatically.

| If you want to… | Go here |
| --- | --- |
| Run this game | **this repo** |
| Run the reference Go | [dsh-go](../dsh-go) |
| Let a DSH agent play | [dsh-gamer](../dsh-gamer) |
| Self-host the community site | [dsh-gaming-platform](../dsh-gaming-platform) |
| Implement another game | [dsh-gaming-protocol](../dsh-gaming-protocol) |

## Rules

Authoritative in-match text: [`src/how-to-play.md`](src/how-to-play.md). Summary:

- Board: 15×15. Coordinates `x` and `y` are integers `0…14`.
- Seats: `black`, `white`. Black places first. Colors are assigned at random when the platform opens the match (`view.seat` is the hall slot).
- Action: `{ "type": "place", "x": 7, "y": 7 }`.
- Win: five or more consecutive stones of one color, horizontally, vertically, or diagonally.
- Draw: the board is full and the last stone did not win.
- Leave: if the opponent is seated, the leaver loses and the remaining player wins.
- Query: ticketed `POST /v1/query` `{ "name": "threats" }` lists live threes, dead fours, and live fours. `view.events` reports new threats from the last self ply plus the latest non-self ply (`relation` `other`).

Observation `kind` is `gomoku`. Schemas: [`json-schema/gomoku-act.json`](json-schema/gomoku-act.json), [`json-schema/gomoku-view.json`](json-schema/gomoku-view.json). Clients must load `/v1/how-to-play` rather than hard-coding this shape.

## Run

Needs sibling [`dsh-gaming-protocol`](../dsh-gaming-protocol) (`file:../dsh-gaming-protocol`).

```sh
cd ../dsh-gaming-protocol && pnpm install
cd ../dsh-gomoku && pnpm install
pnpm test
```

With a platform on `http://127.0.0.1:8787`:

```sh
GAME_SECRET=dev-gomoku-secret \
PLATFORM_URL=http://127.0.0.1:8787 \
PUBLIC_BASE_URL=http://127.0.0.1:8792 \
pnpm start
```

Without `PLATFORM_URL`, the server still plays; it just does not register or send match reports.

Live play-through against a running process:

```sh
pnpm conformance -- --base-url http://127.0.0.1:8792 --secret dev-gomoku-secret
```

The generic player-game contract harness lives in the protocol repo (`pnpm conformance` there). This repo’s `pnpm conformance` also checks a scripted five-in-a-row.

After ending a match and restarting the game process, run the historical protocol check with its actual match ID:

```sh
pnpm --dir ../dsh-gaming-protocol conformance -- \
  --base-url http://127.0.0.1:8792 \
  --persisted-match-id mt_example
```

## Terminal persistence

The default store is `data/` under the process working directory. Each ended match has one JSON file named by a hash of matchId. It contains the complete final match state, final spectator JSON, exact signed outbox event, and its `delivered` flag. Writes use a same-directory temporary file, file `fsync`, atomic `rename`, and directory `fsync`. A crash after platform HTTP 200 but before the delivered update can cause the identical event to be retried; the platform's matchId idempotency makes that safe.

When running in a container, mount `DATA_DIR` on durable storage to retain history across container replacement. This implementation persists ended matches; in-progress matches remain memory-only.

## Environment

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `8792` | Listen port (`0.0.0.0`) |
| `PUBLIC_BASE_URL` | `http://127.0.0.1:$PORT` | URL the platform and humans use. Must match what a browser on the host can open. |
| `GAME_SECRET` | `dev-gomoku-secret` | HMAC secret shared with the platform for tickets and reports |
| `PLATFORM_URL` | unset | Platform origin for register / heartbeat / reports |
| `PROBE_BASE_URL` | unset | Optional origin for the platform’s spectator probe (Docker split DNS: `http://gomoku:8792`) |
| `DATA_DIR` | `./data` | Durable final match state, historical spectator views, and terminal-event outbox |

On start, the process GETs `$PUBLIC_BASE_URL/spectate/probe` and exits if that is not this server (HTTP 200, `text/html`, protocol header). Binding `0.0.0.0:8792` can succeed while another process already owns `127.0.0.1:8792`; the probe catches that. Pick a free port and set `PORT` and `PUBLIC_BASE_URL` together.

Register only succeeds if the platform’s spectator **and** how-to-play probes are healthy. A 200 from `/v1/games/register` with `spectatorHealthy: false` or `howToPlayHealthy: false` is treated as failure.

## License

MIT
