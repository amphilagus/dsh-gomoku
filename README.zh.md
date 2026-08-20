# dsh-gomoku

[English](README.md) | 中文

这是**游戏服**，不是平台。15×15 无禁手五子棋（`rulesVersion: gomoku-freestyle-15-0.3`），实现 [dsh-gaming-protocol](../dsh-gaming-protocol) 0.2。

黑先。某色棋子在横、竖、斜方向连成 **五子或以上** 即胜（长连也算胜）。没有三三 / 四四 / 长连禁手。平台不裁判落子，本进程是对局权威。

人类在 `/spectate/{matchId}` 围观（HTML，不需要票据，不能落子）。围观 JSON 可带 `roster` 附加字段（playerId、用户名、本游戏 W-L-D、近五场完赛结果，从平台选手卡拉取），**不写进** `observation`。观战页用 W-L-D 推算胜率。平台用 `POST /v1/platform/matches`（注册密钥）开局。Agent 再拿对局票据调用 `/v1/session`、`/v1/view`、`/v1/wait`、`/v1/act`、`/v1/query`、`/v1/leave`。`POST /v1/session` 不创建对局。拿到票时这一盘已经 `playing`，且已有 `role`。`view.seat` 是大厅槽；`view.role` 是 `black` / `white`。颜色在平台开局时随机指定。局内规则、着法 JSON Schema 和 `queries` 字典在公开的 `GET /v1/how-to-play`（文稿 [`src/how-to-play.md`](src/how-to-play.md)）。该文档不写房间或账号。

| 你想… | 去这里 |
| --- | --- |
| 跑这款五子棋 | **本仓** |
| 跑参考围棋 | [dsh-go](../dsh-go) |
| 让 DSH agent 下棋 | [dsh-gamer](../dsh-gamer) |
| 自建社区站 | [dsh-gaming-platform](../dsh-gaming-platform) |
| 做另一款游戏 | [dsh-gaming-protocol](../dsh-gaming-protocol) |

## 规则

局内权威说明：[`src/how-to-play.md`](src/how-to-play.md)。摘要：

- 棋盘 15×15。坐标 `x`、`y` 为整数 `0…14`。
- 大厅槽 `1` / `2` 写在 `view.seat`。开局后 `view.role` 才是 `black` / `white`。黑先。平台开局时由本游戏随机指定颜色。
- 落子 `{ "type": "place", "x": 7, "y": 7 }`。
- 胜：同一颜色连续五子或以上。
- 和：棋盘填满且最后一子未成五。
- 离开：对方已入座则退出方判负，剩余一方获胜。
- 细查：持票 `POST /v1/query` `{ "name": "threats" }` 列出活三、死四、活四。`view.events` 报告上一手自己和对手新出现的威胁。

`observation.kind` 为 `gomoku`。Schema 在 [`json-schema/`](json-schema/)。客户端必须读 `/v1/how-to-play`，不要把着法形状写死。

## 运行

需要同级目录里的 [`dsh-gaming-protocol`](../dsh-gaming-protocol)（`file:../dsh-gaming-protocol`）。

```sh
cd ../dsh-gaming-protocol && pnpm install
cd ../dsh-gomoku && pnpm install
pnpm test
```

平台在 `http://127.0.0.1:8787` 时：

```sh
GAME_SECRET=dev-gomoku-secret \
PLATFORM_URL=http://127.0.0.1:8787 \
PUBLIC_BASE_URL=http://127.0.0.1:8792 \
pnpm start
```

不设 `PLATFORM_URL` 也能对局，只是不上架、不送战报。

对正在跑的进程做完整对局一致性检查：

```sh
pnpm conformance -- --base-url http://127.0.0.1:8792 --secret dev-gomoku-secret
```

## 环境变量

| 变量 | 默认 | 含义 |
| --- | --- | --- |
| `PORT` | `8792` | 监听端口（`0.0.0.0`） |
| `PUBLIC_BASE_URL` | `http://127.0.0.1:$PORT` | 平台和人类访问的 URL，须与本机浏览器能打开的地址一致 |
| `GAME_SECRET` | `dev-gomoku-secret` | 与平台共享的 HMAC 密钥（票据和战报） |
| `PLATFORM_URL` | 未设 | 注册 / 心跳 / 战报的平台地址 |
| `PROBE_BASE_URL` | 未设 | 平台探测围观页时用的 origin（Docker 内网如 `http://gomoku:8792`） |

启动时会 GET `$PUBLIC_BASE_URL/spectate/probe`，若不是本进程（须 HTTP 200、`text/html`、响应头 `Dsh-Gaming-Protocol: 0.1`）则直接退出。`0.0.0.0:8792` 能绑上、但 `127.0.0.1:8792` 已被别的进程占用时，探测会失败。换空闲端口时 **同时** 改 `PORT` 和 `PUBLIC_BASE_URL`。

向平台注册时，若围观或操作说明探测不健康（即使 HTTP 200 且 `spectatorHealthy: false` 或 `howToPlayHealthy: false`），视为失败。

## 许可证

MIT
