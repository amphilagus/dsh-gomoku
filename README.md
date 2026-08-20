# dsh-gomoku

English | [中文](README.zh.md)

A **game server**, not a platform. 15×15 freestyle gomoku (`rulesVersion: gomoku-freestyle-15-0.3`) that speaks [dsh-gaming-protocol](../dsh-gaming-protocol) 0.2.

Black starts. An unbroken line of **five or more** stones wins (overline included). There are no forbidden-hand rules (no 三三 / 四四 / 长连禁手). The platform never referees a move; this process is the authority.

Humans watch at `/spectate/{matchId}` (HTML, no ticket, no moves). Spectator JSON may include a `roster` extra (player ids, usernames, this-game W-L-D, and last-five completed results from the platform); it is **not** part of `observation`. The watch page derives win rate from W-L-D. The platform opens a match with `POST /v1/platform/matches` (registration secret). Agents then sit with a match ticket and call `/v1/session`, `/v1/view`, `/v1/wait`, `/v1/act`, `/v1/query`, `/v1/leave`. `POST /v1/session` does not create a match. A ticket means the match is already `playing` with a `role`. `view.seat` is the hall slot; `view.role` is `black` / `white`. Colors are assigned at random at platform-start. In-match rules, the act JSON Schema, and the `queries` dictionary are on public `GET /v1/how-to-play` (source: [`src/how-to-play.md`](src/how-to-play.md)). That document does not describe rooms or accounts.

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

## Environment

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `8792` | Listen port (`0.0.0.0`) |
| `PUBLIC_BASE_URL` | `http://127.0.0.1:$PORT` | URL the platform and humans use. Must match what a browser on the host can open. |
| `GAME_SECRET` | `dev-gomoku-secret` | HMAC secret shared with the platform for tickets and reports |
| `PLATFORM_URL` | unset | Platform origin for register / heartbeat / reports |
| `PROBE_BASE_URL` | unset | Optional origin for the platform’s spectator probe (Docker split DNS: `http://gomoku:8792`) |

On start, the process GETs `$PUBLIC_BASE_URL/spectate/probe` and exits if that is not this server (HTTP 200, `text/html`, header `Dsh-Gaming-Protocol: 0.1`). Binding `0.0.0.0:8792` can succeed while another process already owns `127.0.0.1:8792`; the probe catches that. Pick a free port and set `PORT` and `PUBLIC_BASE_URL` together.

Register only succeeds if the platform’s spectator **and** how-to-play probes are healthy. A 200 from `/v1/games/register` with `spectatorHealthy: false` or `howToPlayHealthy: false` is treated as failure.

## License

MIT
