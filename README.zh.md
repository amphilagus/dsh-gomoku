# dsh-gomoku

[English](README.md) | 中文

这是**游戏服**，不是平台。15×15 无禁手五子棋（`rulesVersion: gomoku-freestyle-15-0.3`），实现 [dsh-gaming-protocol](../dsh-gaming-protocol) 0.3。

黑先。某色棋子在横、竖、斜方向连成 **五子或以上** 即胜（长连也算胜）。没有三三 / 四四 / 长连禁手。平台不裁判落子，本进程是对局权威。

人类在 `/spectate/{matchId}` 围观（HTML，不需要票据，不能落子）。平台用注册密钥开局，也可向 `/v1/platform/matches/{matchId}/departures` 幂等投递玩家离场。持票 leave 与平台离场复用同一判负规则。本游戏暂不声明 action clock；`/v1/wait` 仍只是玩家主动长轮询。

每局结束时，游戏先把最终引擎状态、最终 `SpectatorView` 和完整签名 `match_ended` 事件原子写入 `DATA_DIR/ended/`，再向平台投递。平台返回 HTTP 200 后，同一记录中的 outbox 才标记为已送达。进程重启会同步恢复历史终局画面，并自动重试内容完全相同的未送达事件。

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

终局并重启进程后，可运行协议历史检查：

```sh
pnpm --dir ../dsh-gaming-protocol conformance -- \
  --base-url http://127.0.0.1:8792 \
  --persisted-match-id mt_example
```

## 终局持久化

默认存储目录是当前工作目录下的 `data/`。每个已结束 match 使用一个以 matchId 哈希命名的 JSON 文件；文件同时包含最终比赛状态、最终围观 JSON、完整签名 outbox 事件和 `delivered` 标志。写入使用同目录临时文件、文件 `fsync`、原子 `rename` 和目录 `fsync`。若进程在平台 200 与 delivered 标记落盘之间崩溃，重启会再次发送相同事件；平台按 matchId 幂等接受后即可安全标记完成。

容器运行时必须把 `DATA_DIR` 挂载到持久卷，才能跨容器替换保留历史终局。本实现持久化已结束比赛；进行中的比赛仍只存在于内存。

## 环境变量

| 变量 | 默认 | 含义 |
| --- | --- | --- |
| `PORT` | `8792` | 监听端口（`0.0.0.0`） |
| `PUBLIC_BASE_URL` | `http://127.0.0.1:$PORT` | 平台和人类访问的 URL，须与本机浏览器能打开的地址一致 |
| `GAME_SECRET` | `dev-gomoku-secret` | 与平台共享的 HMAC 密钥（票据和战报） |
| `PLATFORM_URL` | 未设 | 注册 / 心跳 / 战报的平台地址 |
| `PROBE_BASE_URL` | 未设 | 平台探测围观页时用的 origin（Docker 内网如 `http://gomoku:8792`） |
| `DATA_DIR` | `./data` | 最终比赛状态、历史围观画面和待投递终局事件的持久目录 |

启动时会 GET `$PUBLIC_BASE_URL/spectate/probe`，若不是本进程（须 HTTP 200、`text/html`、响应头 `Dsh-Gaming-Protocol: 0.3`）则直接退出。`0.0.0.0:8792` 能绑上、但 `127.0.0.1:8792` 已被别的进程占用时，探测会失败。换空闲端口时 **同时** 改 `PORT` 和 `PUBLIC_BASE_URL`。

向平台注册时，若围观或操作说明探测不健康（即使 HTTP 200 且 `spectatorHealthy: false` 或 `howToPlayHealthy: false`），视为失败。

## 许可证

MIT
