// RUNE DUEL server: static files for the repo root + Socket.IO rooms with an authoritative simulation.
// Usage: node server.js   (PORT env, default 3000)   |   import { startServer } for tests.

import http from 'node:http';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { dirname, extname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from 'socket.io';
import { TICK_DT, MAX_PLAYERS } from './src/shared/constants.js';
import { Room, DEFAULT_ROOM_OPTIONS } from './src/net/room.js';
import { RateLimiter, DEFAULT_RATES } from './src/net/ratelimit.js';
import { parseCast, parseCode, parseFizzle, parseInput } from './src/net/validate.js';
import { ROOM_ALPHABET, LIMITS } from './src/net/protocol.js';

const ROOT = dirname(fileURLToPath(import.meta.url));
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.glb': 'model/gltf-binary', '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8', '.woff2': 'font/woff2', '.map': 'application/json; charset=utf-8',
};
const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg', '.txt', '.map']);
const BLOCKED_SEGMENTS = new Set(['node_modules']);

const DEFAULT_TIMING = { graceMs: 10000, countdown: undefined, timeLimit: undefined, roundsToWin: undefined };

function resolveStatic(urlPath) {
  let p;
  try {
    p = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (p.includes('\0') || p.includes('\\')) return null;
  const parts = p.split('/').filter((s) => s.length > 0);
  for (const seg of parts) {
    if (seg === '..' || seg.startsWith('.') || BLOCKED_SEGMENTS.has(seg)) return null;
  }
  return { parts, trailingSlash: p.endsWith('/') || parts.length === 0 };
}

async function serveStatic(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  const url = new URL(req.url, 'http://localhost');
  const target = resolveStatic(url.pathname);
  if (!target) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
    return;
  }
  try {
    let file = join(ROOT, ...target.parts);
    let info = await stat(file);
    if (info.isDirectory()) {
      if (!target.trailingSlash) {
        res.writeHead(301, { Location: url.pathname + '/' + url.search }).end();
        return;
      }
      file = join(file, 'index.html');
      info = await stat(file);
    }
    const real = await realpath(file);
    if (real !== ROOT && !real.startsWith(ROOT + sep)) throw new Error('outside root');
    const ext = extname(real).toLowerCase();
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      ETag: 'W/"' + info.size.toString(16) + '-' + Math.floor(info.mtimeMs).toString(16) + '"',
    };
    if (req.headers['if-none-match'] === headers.ETag) {
      res.writeHead(304, headers).end();
      return;
    }
    const gz = COMPRESSIBLE.has(ext) && /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));
    if (gz) {
      headers['Content-Encoding'] = 'gzip';
      headers.Vary = 'Accept-Encoding';
    } else {
      headers['Content-Length'] = info.size;
    }
    res.writeHead(200, headers);
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    const stream = createReadStream(real);
    stream.on('error', () => res.destroy());
    if (gz) stream.pipe(zlib.createGzip({ level: 6 })).pipe(res);
    else stream.pipe(res);
  } catch {
    if (!res.headersSent) res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  }
}

export function startServer(options = {}) {
  const port = options.port === undefined ? Number(process.env.PORT) || 3000 : options.port;
  const timing = Object.assign({}, DEFAULT_TIMING, options.timing || {});
  const rates = options.rates || DEFAULT_RATES;
  const quiet = !!options.quiet;
  const log = (...a) => {
    if (!quiet) console.log('[rune-duel]', ...a);
  };

  const rooms = new Map();
  const stats = {
    ticks: 0, tickMsSum: 0, tickMsMax: 0, snapBytesSum: 0, snapBytesMax: 0, snapCount: 0, connections: 0, kicked: 0, errors: 0,
  };
  let playerSeq = 0;
  let closing = false;

  const httpServer = http.createServer((req, res) => {
    if (req.url === '/healthz' || req.url.startsWith('/healthz?')) {
      let players = 0;
      rooms.forEach((r) => {
        players += r.players.size;
      });
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({
        ok: true, multiplayer: true, rooms: rooms.size, players, uptime: Math.round(process.uptime()),
        tickMs: stats.ticks ? +(stats.tickMsSum / stats.ticks).toFixed(3) : 0, tickMsMax: +stats.tickMsMax.toFixed(3),
        ticks: stats.ticks, snapBytes: stats.snapCount ? Math.round(stats.snapBytesSum / stats.snapCount) : 0, snapBytesMax: stats.snapBytesMax,
      }));
      return;
    }
    serveStatic(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });

  const io = new Server(httpServer, {
    cors: { origin: '*' },
    maxHttpBufferSize: 16 * 1024,
    pingInterval: 8000,
    pingTimeout: 14000,
    transports: ['websocket', 'polling'],
    connectTimeout: 8000,
  });

  const roomCtx = (code, isPublic) => ({
    code, isPublic, timing, stats,
    nextPlayerId: () => 'p' + ++playerSeq,
    token: () => crypto.randomBytes(12).toString('hex'),
    onEmpty: (room) => {
      if (rooms.get(room.code) === room) rooms.delete(room.code);
    },
  });

  function newCode() {
    for (let attempt = 0; attempt < 200; attempt++) {
      let c = '';
      for (let i = 0; i < LIMITS.roomCodeLength; i++) c += ROOM_ALPHABET[crypto.randomInt(ROOM_ALPHABET.length)];
      if (!rooms.has(c)) return c;
    }
    return null;
  }

  function createRoom(opts, isPublic) {
    const code = newCode();
    if (!code) return null;
    const mode = opts && (opts.mode === 'ffa' || opts.mode === 'teams') ? opts.mode : DEFAULT_ROOM_OPTIONS.mode;
    const botFill = opts && typeof opts.botFill === 'boolean' ? opts.botFill : DEFAULT_ROOM_OPTIONS.botFill;
    const diff = opts && ['easy', 'medium', 'hard'].includes(opts.botDifficulty) ? opts.botDifficulty : DEFAULT_ROOM_OPTIONS.botDifficulty;
    const room = new Room(roomCtx(code, isPublic), { mode, botFill, botDifficulty: diff });
    rooms.set(code, room);
    return room;
  }

  function leave(socket) {
    const room = socket.data.room;
    const p = socket.data.player;
    if (room && p) room.removePlayer(p);
  }

  io.on('connection', (socket) => {
    stats.connections++;
    socket.data.room = null;
    socket.data.player = null;
    const limiter = new RateLimiter(rates);
    const noop = () => {};

    // every handler: rate limit, never throw, optional ack
    const handle = (event, kind, fn) => {
      socket.on(event, (...args) => {
        try {
          if (!limiter.take(kind)) {
            if (limiter.flooding) {
              stats.kicked++;
              socket.emit('kicked', { reason: 'Too many messages.' });
              socket.disconnect(true);
            }
            return;
          }
          const last = args[args.length - 1];
          const ack = typeof last === 'function' ? last : noop;
          const arg = typeof args[0] === 'function' ? undefined : args[0];
          fn(arg, ack);
        } catch (err) {
          stats.errors++;
          log('handler error', event, err && err.message);
        }
      });
    };

    const requireRoom = (ack) => {
      if (socket.data.room && socket.data.player) return true;
      ack({ ok: false, error: 'You are not in a room.' });
      return false;
    };

    const enter = (room, arg, ack) => {
      const p = room.addPlayer(socket, arg && arg.name);
      room.attach(p, socket);
      ack({ ok: true, code: room.code, selfId: p.id, token: p.token });
    };

    handle('quick', 'lobby', (arg, ack) => {
      if (socket.data.room) leave(socket);
      let best = null;
      rooms.forEach((r) => {
        if (!r.isPublic || !r.open) return;
        if (!best || r.players.size > best.players.size) best = r;
      });
      if (!best) best = createRoom(DEFAULT_ROOM_OPTIONS, true);
      if (!best) {
        ack({ ok: false, error: 'The server is busy. Try again in a moment.' });
        return;
      }
      enter(best, arg, ack);
    });

    handle('create', 'lobby', (arg, ack) => {
      if (socket.data.room) leave(socket);
      const room = createRoom(arg && typeof arg === 'object' ? arg : {}, !!(arg && arg.public));
      if (!room) {
        ack({ ok: false, error: 'The server is busy. Try again in a moment.' });
        return;
      }
      enter(room, arg, ack);
    });

    handle('join', 'lobby', (arg, ack) => {
      const code = parseCode(arg && arg.code);
      const room = code ? rooms.get(code) : null;
      if (!room) {
        ack({ ok: false, error: 'No room with that code. Check the letters and try again.' });
        return;
      }
      if (socket.data.room === room) {
        ack({ ok: true, code: room.code, selfId: socket.data.player.id, token: socket.data.player.token });
        return;
      }
      if (!room.canJoin()) {
        ack({ ok: false, error: 'That room is full.' });
        return;
      }
      if (socket.data.room) leave(socket);
      enter(room, arg, ack);
    });

    handle('rejoin', 'lobby', (arg, ack) => {
      const code = parseCode(arg && arg.code);
      const room = code ? rooms.get(code) : null;
      let target = null;
      if (room && arg && typeof arg.token === 'string') {
        room.players.forEach((p) => {
          if (p.token === arg.token) target = p;
        });
      }
      if (!room || !target || room.destroyed) {
        ack({ ok: false, error: 'That game is no longer available.' });
        return;
      }
      if (socket.data.room) leave(socket);
      room.reconnectPlayer(target, socket);
      ack({ ok: true, code: room.code, selfId: target.id, token: target.token });
    });

    handle('leave', 'lobby', (arg, ack) => {
      leave(socket);
      ack({ ok: true });
    });

    handle('ready', 'lobby', (arg, ack) => {
      if (!requireRoom(ack)) return;
      ack(socket.data.room.setReady(socket.data.player, !!(arg && arg.ready)));
    });

    handle('opt', 'lobby', (arg, ack) => {
      if (!requireRoom(ack)) return;
      if (!arg || typeof arg.key !== 'string') {
        ack({ ok: false, error: 'Bad option.' });
        return;
      }
      ack(socket.data.room.setOption(socket.data.player, arg.key, arg.value));
    });

    handle('team', 'lobby', (arg, ack) => {
      if (!requireRoom(ack)) return;
      ack(socket.data.room.setTeam(socket.data.player, arg && arg.team));
    });

    handle('start', 'lobby', (arg, ack) => {
      if (!requireRoom(ack)) return;
      ack(socket.data.room.startMatch(socket.data.player));
    });

    handle('input', 'input', (arg) => {
      const p = socket.data.player;
      const room = socket.data.room;
      if (!p || !room || room.state !== 'match' || !p.inMatch) return;
      const rec = parseInput(arg);
      if (rec) p.iq.push(rec);
    });

    handle('cast', 'cast', (arg) => {
      const p = socket.data.player;
      const room = socket.data.room;
      if (!p || !room || room.state !== 'match' || !p.inMatch) return;
      const rec = parseCast(arg);
      if (rec) room.queueCast(p, rec);
    });

    handle('fizzle', 'cast', (arg) => {
      const p = socket.data.player;
      const room = socket.data.room;
      if (!p || !room || room.state !== 'match' || !p.inMatch) return;
      const rec = parseFizzle(arg);
      if (rec) room.queueCast(p, rec);
    });

    socket.on('pingc', (t, ack) => {
      if (typeof ack === 'function') ack(t);
    });

    socket.on('disconnect', () => {
      try {
        const room = socket.data.room;
        const p = socket.data.player;
        if (room && p) room.disconnectPlayer(p);
      } catch (err) {
        stats.errors++;
        log('disconnect error', err && err.message);
      }
    });
  });

  // One drift-corrected loop for all rooms.
  const tickMs = TICK_DT * 1000;
  let nextAt = performance.now() + tickMs;
  let timer = null;
  function loop() {
    if (closing) return;
    const now = performance.now();
    let guard = 0;
    while (now >= nextAt && guard < 5) {
      const t0 = performance.now();
      let active = 0;
      rooms.forEach((room) => {
        try {
          if (room.state === 'match') active++;
          room.tick();
        } catch (err) {
          stats.errors++;
          log('tick error in room', room.code, err && err.stack);
          room.destroy();
        }
      });
      const dur = performance.now() - t0;
      if (active > 0) {
        stats.ticks++;
        stats.tickMsSum += dur;
        if (dur > stats.tickMsMax) stats.tickMsMax = dur;
      }
      nextAt += tickMs;
      guard++;
    }
    if (now >= nextAt) nextAt = now + tickMs;
    timer = setTimeout(loop, Math.max(1, nextAt - performance.now()));
  }

  return new Promise((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(port, () => {
      httpServer.off('error', reject);
      timer = setTimeout(loop, tickMs);
      const actual = httpServer.address().port;
      log('listening on http://localhost:' + actual + ' (max ' + MAX_PLAYERS + ' wizards per room)');
      resolve({
        port: actual,
        rooms,
        stats: () => ({
          ticks: stats.ticks,
          tickMsAvg: stats.ticks ? stats.tickMsSum / stats.ticks : 0,
          tickMsMax: stats.tickMsMax,
          snapBytesAvg: stats.snapCount ? stats.snapBytesSum / stats.snapCount : 0,
          snapBytesMax: stats.snapBytesMax,
          kicked: stats.kicked,
          errors: stats.errors,
        }),
        resetStats() {
          stats.ticks = 0;
          stats.tickMsSum = 0;
          stats.tickMsMax = 0;
          stats.snapBytesSum = 0;
          stats.snapBytesMax = 0;
          stats.snapCount = 0;
        },
        close() {
          if (closing) return Promise.resolve();
          closing = true;
          clearTimeout(timer);
          rooms.forEach((r) => r.destroy());
          return new Promise((done) => {
            io.close(() => done());
            httpServer.closeAllConnections?.();
          });
        },
      });
    });
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  startServer({ port: Number(process.env.PORT) || 3000 }).then((srv) => {
    const stop = () => {
      srv.close().then(() => process.exit(0));
      setTimeout(() => process.exit(0), 3000).unref();
    };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
  }).catch((err) => {
    console.error('Could not start the server:', err.message);
    process.exit(1);
  });
}
