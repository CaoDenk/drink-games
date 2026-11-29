import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import rateLimit from '@fastify/rate-limit';
import QRCode from 'qrcode';
import websocket from '@fastify/websocket';
import { createDb } from './db.js';
import { RoomManager, normalizeGame, httpError } from './rooms.js';

const PORT = Number(process.env.PORT || 3100);
const HOST = process.env.HOST || '127.0.0.1';
const DB_PATH = process.env.DB_PATH || path.join(process.cwd(), 'data', 'app.db');

function loadSecret() {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  const file = path.join(process.cwd(), 'data', 'jwt.secret');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim();
  const secret = crypto.randomBytes(48).toString('hex');
  fs.writeFileSync(file, secret, { mode: 0o600 });
  return secret;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CODE_RE = /^\d{6}$/;

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function sanitizeName(input) {
  if (typeof input !== 'string') return '';
  const cleaned = input.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return Array.from(cleaned).slice(0, 16).join('');
}

const db = createDb(DB_PATH);
const app = Fastify({
  logger: { level: process.env.LOG_LEVEL || 'info' },
  trustProxy: '127.0.0.1',
  bodyLimit: 64 * 1024
});
const rooms = new RoomManager(db, app.log);

const selectUser = db.prepare('SELECT id, name, avatar, created_at FROM users WHERE id = ?');
const touchUser = db.prepare('UPDATE users SET last_seen = ? WHERE id = ?');
const insertUser = db.prepare(
  'INSERT INTO users (id, name, avatar, created_at, last_seen) VALUES (?, ?, ?, ?, ?)'
);
const updateName = db.prepare('UPDATE users SET name = ? WHERE id = ?');
const updateAvatar = db.prepare('UPDATE users SET avatar = ? WHERE id = ?');

function getUser(id) {
  return selectUser.get(id);
}

await app.register(cors, { origin: true, methods: ['GET', 'POST', 'PATCH', 'OPTIONS'] });
await app.register(jwt, { secret: loadSecret() });
await app.register(rateLimit, { max: 180, timeWindow: '1 minute' });
await app.register(websocket, { options: { maxPayload: 16 * 1024 } });

app.decorate('authenticate', async function authenticate(req, reply) {
  try {
    await req.jwtVerify();
  } catch {
    return reply.code(401).send({ error: '登录已失效，请重新进入' });
  }
  const user = getUser(req.user.sub);
  if (!user) return reply.code(401).send({ error: '用户不存在' });
  touchUser.run(Date.now(), user.id);
  req.currentUser = { id: user.id, name: user.name, avatar: user.avatar || '', createdAt: user.created_at };
});

app.setErrorHandler((err, req, reply) => {
  const status = err.statusCode && err.statusCode >= 400 ? err.statusCode : 500;
  if (status >= 500) req.log.error(err);
  reply.code(status).send({ error: status >= 500 ? '服务器开小差了' : err.message });
});

app.get('/api/health', async () => ({ ok: true, rooms: rooms.rooms.size, uptime: process.uptime() }));

const VERSION_FILE = process.env.VERSION_FILE || '/var/www/html/download/version.json';
app.get('/api/room/qr', async (req) => {
  const code = String((req.query && req.query.code) || '');
  if (!CODE_RE.test(code)) throw httpError(400, '房间号是 6 位数字');
  const url = 'https://43.163.200.132.sslip.io:18080/download/?room=' + code;
  const dataUrl = await QRCode.toDataURL(url, {
    width: 320,
    margin: 2,
    color: { dark: '#241633', light: '#FFFFFF' }
  });
  return { dataUrl, url };
});

app.get('/api/version', async () => {
  try {
    const raw = fs.readFileSync(VERSION_FILE, 'utf8');
    const data = JSON.parse(raw);
    return {
      versionCode: Number(data.versionCode) || 0,
      versionName: String(data.versionName || ''),
      url: String(data.url || ''),
      sha256: String(data.sha256 || ''),
      notes: String(data.notes || '')
    };
  } catch {
    return { versionCode: 0, versionName: '', url: '', sha256: '', notes: '' };
  }
});

app.post(
  '/api/auth/guest',
  { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
  async (req, reply) => {
    const deviceId = req.body && req.body.deviceId;
    const avatar = String((req.body && req.body.avatar) || '').slice(0, 8);
    if (typeof deviceId !== 'string' || !UUID_RE.test(deviceId)) {
      return reply.code(400).send({ error: 'deviceId 格式不正确' });
    }
    const id = sha256(deviceId.toLowerCase());
    const now = Date.now();
    let user = getUser(id);
    if (!user) {
      const name = '玩家' + id.slice(0, 4).toUpperCase();
      insertUser.run(id, name, avatar, now, now);
      user = { id, name, avatar, created_at: now };
    } else {
      touchUser.run(now, id);
    }
    const token = app.jwt.sign({ sub: id }, { expiresIn: process.env.TOKEN_TTL || '30d' });
    reply.send({
      token,
      user: { id: user.id, name: user.name, avatar: user.avatar || '', createdAt: user.created_at }
    });
  }
);

app.get('/api/me', { preHandler: [app.authenticate] }, async (req) => ({
  user: req.currentUser
}));

app.patch(
  '/api/me',
  { preHandler: [app.authenticate], config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
  async (req, reply) => {
    const name = sanitizeName(req.body && req.body.name);
    const avatar = req.body && req.body.avatar != null
      ? String(req.body.avatar).slice(0, 8) : null;
    if (!name && avatar == null) return reply.code(400).send({ error: '资料不能为空' });
    if (name) {
      updateName.run(name, req.currentUser.id);
      rooms.renameUser(req.currentUser.id, name);
    }
    if (avatar != null) {
      updateAvatar.run(avatar, req.currentUser.id);
      rooms.updateAvatar(req.currentUser.id, avatar);
    }
    reply.send({ user: { ...req.currentUser, ...(name ? { name } : {}), ...(avatar != null ? { avatar } : {}) } });
  }
);

app.post(
  '/api/rooms',
  { preHandler: [app.authenticate], config: { rateLimit: { max: 15, timeWindow: '1 minute' } } },
  async (req, reply) => {
    const game = normalizeGame((req.body && req.body.game) || req.body);
    const room = rooms.create(req.currentUser, game);
    reply.code(201).send({ room: rooms.snapshot(room, req.currentUser.id) });
  }
);

app.post(
  '/api/rooms/:code/join',
  { preHandler: [app.authenticate], config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
  async (req, reply) => {
    const code = String(req.params.code || '');
    if (!CODE_RE.test(code)) return reply.code(400).send({ error: '房间号是 6 位数字' });
    const room = rooms.join(code, req.currentUser);
    reply.send({ room: rooms.snapshot(room, req.currentUser.id) });
  }
);

app.post('/api/rooms/:code/leave', { preHandler: [app.authenticate] }, async (req) => {
  rooms.leave(String(req.params.code || ''), req.currentUser.id);
  return { ok: true };
});

app.get('/api/rooms/:code', { preHandler: [app.authenticate] }, async (req) => {
  const code = String(req.params.code || '');
  if (!CODE_RE.test(code)) throw httpError(400, '房间号是 6 位数字');
  const room = rooms.getForUser(code, req.currentUser.id);
  return { room: rooms.snapshot(room, req.currentUser.id) };
});

app.post(
  '/api/rooms/:code/qw-play',
  { preHandler: [app.authenticate] },
  async (req) => {
    const code = String(req.params.code || '');
    if (!CODE_RE.test(code)) throw httpError(400, '房间号是 6 位数字');
    const round = rooms.qwPlay(code, req.currentUser.id, req.body && req.body.index);
    return { round };
  }
);

app.post(
  '/api/rooms/:code/qw-pass',
  { preHandler: [app.authenticate] },
  async (req) => {
    const code = String(req.params.code || '');
    if (!CODE_RE.test(code)) throw httpError(400, '房间号是 6 位数字');
    const round = rooms.qwPass(code, req.currentUser.id);
    return { round };
  }
);

app.post(
  '/api/rooms/:code/reveal-table',
  { preHandler: [app.authenticate] },
  async (req) => {
    const code = String(req.params.code || '');
    if (!CODE_RE.test(code)) throw httpError(400, '房间号是 6 位数字');
    const round = rooms.revealTable(code, req.currentUser.id);
    return { round };
  }
);

app.post(
  '/api/rooms/:code/pick',
  { preHandler: [app.authenticate], config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
  async (req) => {
    const code = String(req.params.code || '');
    if (!CODE_RE.test(code)) throw httpError(400, '房间号是 6 位数字');
    const round = rooms.pick(code, req.currentUser.id, req.body && req.body.index);
    return { round };
  }
);

app.post(
  '/api/rooms/:code/play',
  { preHandler: [app.authenticate], config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
  async (req) => {
    const code = String(req.params.code || '');
    if (!CODE_RE.test(code)) throw httpError(400, '房间号是 6 位数字');
    const round = rooms.play(code, req.currentUser.id, req.body && req.body.indices);
    return { round };
  }
);

app.post(
  '/api/rooms/:code/pass',
  { preHandler: [app.authenticate] },
  async (req) => {
    const code = String(req.params.code || '');
    if (!CODE_RE.test(code)) throw httpError(400, '房间号是 6 位数字');
    const round = rooms.pass(code, req.currentUser.id);
    return { round };
  }
);

app.post(
  '/api/rooms/:code/hit',
  { preHandler: [app.authenticate], config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
  async (req) => {
    const code = String(req.params.code || '');
    if (!CODE_RE.test(code)) throw httpError(400, '房间号是 6 位数字');
    const round = rooms.hit(code, req.currentUser.id);
    return { round };
  }
);

app.post(
  '/api/rooms/:code/stand',
  { preHandler: [app.authenticate], config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
  async (req) => {
    const code = String(req.params.code || '');
    if (!CODE_RE.test(code)) throw httpError(400, '房间号是 6 位数字');
    const round = rooms.stand(code, req.currentUser.id);
    return { round };
  }
);

app.post(
  '/api/rooms/:code/reveal',
  { preHandler: [app.authenticate], config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
  async (req) => {
    const code = String(req.params.code || '');
    if (!CODE_RE.test(code)) throw httpError(400, '房间号是 6 位数字');
    const round = rooms.reveal(code, req.currentUser.id);
    return { round };
  }
);

app.get('/api/rooms/:code/history', { preHandler: [app.authenticate] }, async (req) => {
  const code = String(req.params.code || '');
  if (!CODE_RE.test(code)) throw httpError(400, '房间号是 6 位数字');
  return { rounds: rooms.history(code, req.currentUser.id) };
});

app.patch(
  '/api/rooms/:code/loser-count',
  { preHandler: [app.authenticate] },
  async (req) => {
    const code = String(req.params.code || '');
    if (!CODE_RE.test(code)) throw httpError(400, '房间号是 6 位数字');
    const count = req.body && req.body.count;
    rooms.setLoserCount(code, req.currentUser.id, count);
    return { ok: true };
  }
);

app.patch('/api/rooms/:code/game', { preHandler: [app.authenticate] }, async (req) => {
  const code = String(req.params.code || '');
  if (!CODE_RE.test(code)) throw httpError(400, '房间号是 6 位数字');
  const game = normalizeGame((req.body && req.body.game) || req.body);
  const room = rooms.setGame(code, req.currentUser.id, game);
  return { room: rooms.snapshot(room, req.currentUser.id) };
});

app.post(
  '/api/rooms/:code/start',
  { preHandler: [app.authenticate], config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
  async (req) => {
    const code = String(req.params.code || '');
    if (!CODE_RE.test(code)) throw httpError(400, '房间号是 6 位数字');
    const round = rooms.startRound(code, req.currentUser.id);
    return { round };
  }
);

app.post(
  '/api/rooms/:code/draw',
  { preHandler: [app.authenticate], config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
  async (req) => {
    const code = String(req.params.code || '');
    if (!CODE_RE.test(code)) throw httpError(400, '房间号是 6 位数字');
    const round = rooms.draw(code, req.currentUser.id);
    return { round };
  }
);

app.get('/api/stats/me', { preHandler: [app.authenticate] }, async (req) => {
  const row = db
    .prepare('SELECT COUNT(*) AS rounds FROM rounds WHERE host_id = ?')
    .get(req.currentUser.id);
  return { rounds: row.rounds };
});

app.get('/ws', { websocket: true }, (socket) => {
  let userId = null;
  let user = null;
  let roomCode = null;
  let alive = true;
  let authed = false;

  const reply = (payload) => {
    if (socket.readyState === 1) socket.send(JSON.stringify(payload));
  };

  const authTimer = setTimeout(() => {
    if (!authed) {
      try {
        socket.close(4001, 'unauthorized');
      } catch {
        /* ignore */
      }
    }
  }, 5000);
  authTimer.unref?.();

  socket.on('pong', () => {
    alive = true;
  });

  const heartbeat = setInterval(() => {
    if (!alive) {
      socket.terminate();
      return;
    }
    alive = false;
    try {
      socket.ping();
    } catch {
      /* ignore */
    }
  }, 30000);
  heartbeat.unref?.();

  socket.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return reply({ type: 'error', message: '消息格式不正确' });
    }

    if (!authed) {
      if (msg.type !== 'auth' || typeof msg.token !== 'string') {
        try {
          socket.close(4001, 'unauthorized');
        } catch {
          /* ignore */
        }
        return;
      }
      try {
        const payload = app.jwt.verify(msg.token);
        userId = payload.sub;
      } catch {
        socket.close(4001, 'unauthorized');
        return;
      }
      user = getUser(userId);
      if (!user) {
        socket.close(4001, 'unauthorized');
        return;
      }
      authed = true;
      clearTimeout(authTimer);
      reply({ type: 'ready', user: { id: user.id, name: user.name, avatar: user.avatar || '' } });
      return;
    }

    try {
      switch (msg.type) {
        case 'join_room': {
          const code = String(msg.code || '');
          if (!CODE_RE.test(code)) throw httpError(400, '房间号是 6 位数字');
          roomCode = code;
          const room = rooms.attach(code, { id: user.id, name: user.name, avatar: user.avatar || '' }, socket);
          reply({ type: 'joined', room: rooms.snapshot(room, user.id) });
          break;
        }
        case 'leave_room': {
          if (roomCode) rooms.leave(roomCode, user.id);
          roomCode = null;
          reply({ type: 'left' });
          break;
        }
        case 'set_game': {
          if (!roomCode) throw httpError(400, '还没有进入房间');
          rooms.setGame(roomCode, user.id, normalizeGame(msg.game));
          break;
        }
        case 'set_loser_count': {
          if (!roomCode) throw httpError(400, '还没有进入房间');
          rooms.setLoserCount(roomCode, user.id, msg.count);
          break;
        }
        case 'start_round': {
          if (!roomCode) throw httpError(400, '还没有进入房间');
          rooms.startRound(roomCode, user.id);
          break;
        }
        case 'draw': {
          if (!roomCode) throw httpError(400, '还没有进入房间');
          rooms.draw(roomCode, user.id);
          break;
        }
        case 'qw_play': {
          if (!roomCode) throw httpError(400, '还没有进入房间');
          rooms.qwPlay(roomCode, user.id, msg.index);
          break;
        }
        case 'qw_pass': {
          if (!roomCode) throw httpError(400, '还没有进入房间');
          rooms.qwPass(roomCode, user.id);
          break;
        }
        case 'reveal_table': {
          if (!roomCode) throw httpError(400, '还没有进入房间');
          rooms.revealTable(roomCode, user.id);
          break;
        }
        case 'pick': {
          if (!roomCode) throw httpError(400, '还没有进入房间');
          rooms.pick(roomCode, user.id, msg.index);
          break;
        }
        case 'play': {
          if (!roomCode) throw httpError(400, '还没有进入房间');
          rooms.play(roomCode, user.id, msg.indices);
          break;
        }
        case 'pass': {
          if (!roomCode) throw httpError(400, '还没有进入房间');
          rooms.pass(roomCode, user.id);
          break;
        }
        case 'hit': {
          if (!roomCode) throw httpError(400, '还没有进入房间');
          rooms.hit(roomCode, user.id);
          break;
        }
        case 'stand': {
          if (!roomCode) throw httpError(400, '还没有进入房间');
          rooms.stand(roomCode, user.id);
          break;
        }
        case 'reveal': {
          if (!roomCode) throw httpError(400, '还没有进入房间');
          rooms.reveal(roomCode, user.id);
          break;
        }
        case 'rename': {
          const name = sanitizeName(msg.name);
          if (!name) throw httpError(400, '昵称不能为空');
          updateName.run(name, user.id);
          user.name = name;
          rooms.renameUser(user.id, name);
          reply({ type: 'renamed', user: { id: user.id, name } });
          break;
        }
        case 'ping':
          reply({ type: 'pong', at: Date.now() });
          break;
        default:
          reply({ type: 'error', message: '未知指令' });
      }
    } catch (err) {
      reply({ type: 'error', message: err.message || '操作失败' });
    }
  });

  socket.on('close', () => {
    clearTimeout(authTimer);
    clearInterval(heartbeat);
    if (authed && roomCode) rooms.detach(user.id, socket);
  });

  socket.on('error', () => {
    /* close handler cleans up */
  });
});

const shutdown = async (signal) => {
  app.log.info(`收到 ${signal}，正在关闭`);
  try {
    await app.close();
    db.close();
  } finally {
    process.exit(0);
  }
};
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

await app.listen({ port: PORT, host: HOST });
app.log.info(`drink-games 后端已启动 http://${HOST}:${PORT}`);
