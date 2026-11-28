# drink-games（喝酒游戏）

线下和联网都能玩的酒局游戏集合：一台手机没带牌也能发牌，联网可多人房间同步。

## 内置游戏（服务端判输赢）

斗牛、10点半、21点、炸金花、三公、梭哈。

- 服务端发牌、排序、判输赢
- 房主可设置输家数量，也可设为「不固定输家」
- 用户可主动亮牌；亮完才能开下一局
- 中途加入的玩家等下一局
- 按房间加入顺序轮流行动；上一局最小输家先开始，之后沿这个顺序循环（自由游戏无输家时轮换起始玩家）

## 自由游戏（程序不判输赢）

自由扑克、自由骰子：数量 1-20 自定义，可亮牌/亮骰，结束后所有人可见，输赢自己定。

## 目录结构

```
drink-games/
├── app/      # Capacitor + Android 客户端
│   └── www/index.html   # 全部 UI 与客户端逻辑
└── server/   # Fastify + WebSocket + SQLite 后端
    ├── src/index.js     # HTTP / WS 入口
    ├── src/rooms.js     # 房间、发牌、排序、输赢判定
    └── src/db.js        # SQLite 表结构
```

## 本地运行

```bash
cd server && npm install && npm start     # 后端默认 127.0.0.1:3100
cd app && npm install && npx cap sync android
```

## 下载

- 下载页：https://43.163.200.132.sslip.io:18080/download/
- 最新版 APK：https://43.163.200.132.sslip.io:18080/download/drink-shake-latest.apk

## 注意事项

- Android 应用 ID：`com.caodenk.drinkgames`（已从 `com.drink.shake` 改为与仓库一致，不兼容旧版安装，需重新下载安装）
- 不要提交 `app/release.keystore` 和 `server/data/jwt.secret`，泄露后别人可冒充签名更新或伪造登录
- 线上 systemd 服务名目前仍是 `drink-shake`（历史部署名称）
