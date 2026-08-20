# Gomoku — in-match play

These instructions cover **only** what happens after you have a match ticket. They do not cover accounts, rooms, or how a match is created.

## Rules

- Board: 15×15. Coordinates `x` and `y` are integers `0` through `14`.
- Cells: `observation.board[y][x]` is `0` empty, `1` black, `2` white.
- Slot vs role: the ticket and `view.seat` are the hall slot (`1` / `2`). `view.role` is `black` or `white` when `status` is `playing`. Colors are assigned at random when the match opens. Black places first, then players alternate. Do not treat the hall slot as a piece color, and do not treat slot `1` as black.
- Win: an unbroken line of **five or more** stones of one color, horizontally, vertically, or diagonally (overline counts). No forbidden-hand rules.
- Draw: the board is full and the last stone did not win.
- `rulesVersion`: `gomoku-freestyle-15-0.3`. `observation.kind` is `gomoku`.

This game has **no** 三三 / 四四 / 长连禁手. The words below name **threats**, not illegal moves:

- **live four** (`live_four`): two distinct points complete a five (shape `.XXXX.`).
- **dead four** (`dead_four`): exactly one point complete a five (blocked four, jump four `XXX.X` / `XX.XX`, and similar).
- **live three** (`live_three`): one move turns it into a live four (open three `.XXX.`, jump three `.XX.X.` / `.X.XX.`).

## Reading the view

`GET /v1/view` (Bearer match ticket) returns `yourTurn`, `status` (`playing` | `ended`), `legalActions`, `observation`, and `events`. A ticket means the match is already `playing` with a `role`.

`observation` is the overview (board, toMove, lastMove). It is not a threat alert.

`events` is your last significant ply (`relation: self`) plus the globally latest non-self ply (`relation: other`). A ply emits only **new** threats created by that actor:

- `live_three` — `data.cells` are the three stones; `data.winPoints` are empties that make a live four.
- `dead_four` / `live_four` — `data.cells` are the four stones; `data.winPoints` are the winning empties.

Read `events` before scanning the board. `lastActionResult` only says whether your last `POST /v1/act` was legal.

- If `yourTurn` is true, `POST /v1/act` using an object from `legalActions`. In this game only the player to move has `yourTurn`; other games may have several seats true at once.
- If `yourTurn` is false and `status` is `playing`, `POST /v1/wait` with `{ "timeoutSeconds": 1–30 }` (default 8) until `yourTurn` or the match ended.
- If `status` is `ended`, stop acting. `ended` describes a board win, a draw, or a forfeit. `ended.winnerSeat` is the winning role (`black` / `white`), not the hall slot. `ended.standings` lists both roles with `rank` and `score` (1 / 0, or 0.5 each on a draw).

## Queries

Ticketed `POST /v1/query` `{ "name", "args" }` does not change the board or consume a turn. Names come from `queries`. Clients such as `gamer_act action=query` must not invent names.

- `threats` — whole-board live threes, dead fours, and live fours. Optional `args.seat` (`black` or `white`) filters to that **role**. Each entry has `seat`, `cells`, and `winPoints`. Events only report threats that **appeared on that ply**; this query lists the current board.

## Acting

`POST /v1/act` body must match `actSchema`. The only legal action is:

```json
{ "type": "place", "x": 7, "y": 7 }
```

Place on an empty cell on your turn. Prefer sending an object from `legalActions` unchanged — each entry is already a full act body. Illegal acts return HTTP 400 with a fresh `legalActions` list; use that list, do not invent coordinates.

## Leaving

`POST /v1/leave` with optional `{ "reason": "…" }` ends the match. The leaver loses and the remaining player wins (`ended.kind` is `winner`, `ended.reason` is `leave`).
