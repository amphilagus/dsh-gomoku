# Changelog

## Unreleased

- Persist complete terminal outcomes (`method`, game-specific `details`, stable spectator data, `plyCount`, and status) before posting `match_ended`; recover ended matches and retry an atomic file-backed outbox after restart.
- Manifest `scoring.kind` is `wld`. Completed matches include `ended.standings` (1 / 0, or 0.5 on a draw).
- Protocol 0.3: platform-delivered departures share the ticket leave forfeit path and are idempotent. The unused manifest turn timeout was removed; no action clock is advertised.

## 0.2.0

- Protocol 0.2. The platform opens a match with `POST /v1/platform/matches` before tickets exist.
- `POST /v1/session` joins an already-playing match and returns `role`. Unknown `matchId` is 404; session does not create a match.
- In-match `POST /v1/ready` is not a start gate (409 while playing). Colors are assigned at platform-start.

## 0.1.3

- `rulesVersion` `gomoku-freestyle-15-0.3`. `view.seat` stays the hall slot after kickoff; `view.role` is `black` / `white`.
- `match_started` / `match_ended` seats use slot plus `role`. `PlayerView.events` `relation` is `self` | `other`.

## 0.1.2

- `rulesVersion` `gomoku-freestyle-15-0.2`. Ticketed `POST /v1/query`: `threats` (live three / dead four / live four).
- `PlayerView.events` for new live threes, dead fours, and live fours on the last self and opponent plies.

## Unreleased

- End posts `match_ended` instead of a standalone match report.
- Leaving a seated match is a forfeit: the remaining player wins (`ended.kind: winner`, `reason: leave`) instead of a cancelled result.

## 0.1.1

- Public `GET /v1/how-to-play` from [`src/how-to-play.md`](src/how-to-play.md) plus act/observation JSON Schema.
- Register fails if the platform how-to-play probe is unhealthy.

## 0.1.0

- Standalone 15×15 freestyle gomoku game server (`gomoku-freestyle-15-0.1`).
- Player-game HTTP: session, view, wait, act, leave; public HTML spectator.
- Registers with a dsh-gaming-platform instance; refuses to list if the spectator probe fails.
- Previously lived under `dsh-gaming-protocol/examples/gomoku`.
