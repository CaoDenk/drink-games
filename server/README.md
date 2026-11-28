# drink-games · 联机后端

## 技术栈

- **Node.js 22**：HTTP API 与 WebSocket 共用一个进程
- **Fastify 5**：路由、JWT、CORS、限流
- **@fastify/websocket**：原生 WebSocket，客户端无需额外 SDK
- **SQLite（better-sqlite3）**：单文件数据库，零外部依赖
- **systemd**：开机自启、崩溃自动重启
- **nginx + Let's Encrypt**：HTTPS / WSS 反向代理

选型理由：服务器已有 Node 环境；HTTP 与实时房间在同一进程，部署简单；SQLite 足够支撑小规模房间，内存占用约 40MB。

## 目录

```
server/
├── src/
│   ├── index.js   # HTTP / WebSocket 入口
│   ├── rooms.js   # 房间状态、发牌/摇骰、房主转移
│   └── db.js      # SQLite 表结构
├── data/          # app.db、jwt.secret（自动生成）
└── package.json
```

## 运行

```bash
sudo systemctl status drink-shake
sudo systemctl restart drink-shake
sudo journalctl -u drink-shake -f
```

服务监听 `127.0.0.1:3100`，由 nginx 转发到
`https://43.163.200.132.sslip.io:18080`。

nginx 配置：`/etc/nginx/sites-available/drink-shake`
systemd 配置：`/etc/systemd/system/drink-shake.service`

## API

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/auth/guest` | 用设备 UUID 换取 JWT |
| GET | `/api/me` | 当前用户 |
| PATCH | `/api/me` | 修改昵称（1-16 字） |
| POST | `/api/rooms` | 创建房间（创建者为房主） |
| POST | `/api/rooms/:code/join` | 加入房间 |
| POST | `/api/rooms/:code/leave` | 离开房间 |
| GET | `/api/rooms/:code` | 房间快照 |
| GET | `/api/rooms/:code/history` | 本房间已完成对局历史 |
| PATCH | `/api/rooms/:code/game` | 房主修改玩法 |
| PATCH | `/api/rooms/:code/loser-count` | 房主设置输家数量（喝酒人数） |
| POST | `/api/rooms/:code/start` | 房主开始一局 |
| POST | `/api/rooms/:code/draw` | 当前玩家发牌/摇骰 |
| POST | `/api/rooms/:code/hit` | 10点半/21点要牌 |
| POST | `/api/rooms/:code/stand` | 10点半/21点停牌 |
| POST | `/api/rooms/:code/reveal` | 当前玩家亮牌/亮骰 |
| WS | `/ws` | 连接后先发 `{type:'auth',token}` |

WebSocket 指令：`join_room`、`leave_room`、`set_game`、`set_loser_count`、`start_round`、`draw`、`hit`、`stand`、`reveal`、`rename`、`ping`。

## 规则

- 房间号 6 位数字，最多 8 人
- 房主 = 创建者；房主离开后自动转给最早加入的在线玩家
- 每人各发一手牌/各摇一次，结果由服务端生成；扑克同一局不重复，骰子点数最小的人喝酒
- 发牌后默认只有自己能看到，点「亮牌/亮骰」主动公开（局中或局后都可以）；不主动亮牌则其他人一直看到「未亮牌」，历史记录仍保留全部结果
- 每局结束后写入房间历史，所有成员可查看，最多保留 100 局
- 房间状态和历史保存在内存，服务重启后房间解散；对局记录同时写入 SQLite
- 内置玩法：斗牛、10点半、21点、炸金花、三公、梭哈、自由扑克、骰子；房主可在房间页或游戏页「切换游戏」，下一局生效
- 自由扑克/骰子为自定义玩法：房主可设 1-20 张/颗，用户可主动亮牌，局结束后所有人可见，程序不判断输赢、不排名、不设输家
  - 斗牛：5张牌按牛几/牛牛/五花牛/炸弹/五小牛比大小，最大赢、最小喝酒
  - 10点半：JQK=0.5点、A=1点，可要牌/停牌，爆点或最小喝酒
  - 21点：A=1或11点，可要牌/停牌，爆点或最小喝酒
  - 炸金花：豹子>同花顺>金花>顺子>对子>单张，最大赢、最小喝酒
  - 三公：JQK/10 算 0 点，比公数，三公最大，小的喝酒
  - 梭哈：同花顺>四条>葫芦>同花>顺子>三条>两对>一对>高牌，最大赢、最小喝酒
  - 跑得快：2-4人（推荐3人），轮流出牌可不出，牌型单张/对子/三张/顺子/连对/三带一/三带二/四带二/炸弹，先出完者赢
  - 服务端只计算排名，不再设置输家数量；客户端展示名次，谁喝酒大家自己决定；结果写入历史
- 不联网（线下发牌）：首页「不联网」用于线下没带牌的场景，一台手机选玩法/人数后给多人发牌，本地模拟内置游戏规则判名次和输家，自由扑克/骰子不判输赢
- 服务端排名：每局结束后服务端给所有玩家排序（名次），房主可设置「输家数量」，服务端取排名最后的 N 家判输喝酒
- 中途加入：房间进行中新加入的玩家标记为「下局参与」，本局不能发牌/要牌/亮牌，房主开下一局后自动可参与
- 行动顺序：房间按加入顺序形成环；第一局房主先手，之后由上一局排名最低的输家先手（无输家则轮换），服务端强制按顺序发牌/要牌/停牌
- 下一局门槛：上一局所有发过牌的玩家都主动亮牌后，房主才能开下一局（服务端会拒绝未亮完时的请求）
- 游客身份 = 设备本地 UUID（SHA-256 后作为用户 ID），JWT 有效期 30 天

## 注意

- 443 端口被 xray 占用，因此 HTTPS 使用 18080 端口
- 证书由 certbot 自动续期；`43.163.200.132.sslip.io` 与当前公网 IP 绑定
- 清除 App 数据或卸载会丢失游客身份（当前设计如此）
