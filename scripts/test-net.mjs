// Network tests: node scripts/test-net.mjs   (server on an ephemeral port, socket.io-client drivers, ~2 minutes)
import http from 'node:http';
import { spawn } from 'node:child_process';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { io as ioClient } from 'socket.io-client';
import { startServer } from '../server.js';
import { World } from '../src/shared/world.js';
import { Bus } from '../src/core/bus.js';
import { TICK_DT, MOVE_SPEED, MAX_MANA } from '../src/shared/constants.js';
import { SPELL_IDS } from '../src/shared/spells.js';
import { decodeEntity, encodeEntity } from '../src/net/protocol.js';
import { InputQueue, SKIP, saveMotion, restoreMotion } from '../src/net/inputqueue.js';
import { Predictor } from '../src/net/prediction.js';
import { Track, ServerClock } from '../src/net/interp.js';
import { RateLimiter } from '../src/net/ratelimit.js';
import { sanitizeName, parseInput, parseCast, parseCode } from '../src/net/validate.js';
import { createNetClient } from '../src/net/client.js';

const results = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sockets = new Set();

function check(cond, msg) {
  if (!cond) throw new Error('assertion failed: ' + msg);
}

const only = process.argv[2] || '';

async function test(name, fn) {
  if (only && !name.includes(only)) return;
  const t0 = Date.now();
  try {
    await fn();
    results.push({ name, ok: true });
    console.log('  ok   ' + name + ' (' + (Date.now() - t0) + ' ms)');
  } catch (err) {
    results.push({ name, ok: false, err });
    console.log('  FAIL ' + name + ': ' + (err && err.message));
  }
}

function connect(port) {
  return new Promise((resolve, reject) => {
    const s = ioClient('http://localhost:' + port, { transports: ['websocket'], reconnection: false, forceNew: true });
    sockets.add(s);
    s.log = { lobby: null, snaps: [], events: [], matchStart: null, joined: null, left: null };
    s.on('lobby', (m) => { s.log.lobby = m; });
    s.on('joined', (m) => { s.log.joined = m; });
    s.on('left', (m) => { s.log.left = m; });
    s.on('matchStart', (m) => { s.log.matchStart = m; });
    s.on('snap', (m) => {
      s.log.last = m;
      s.log.snaps.push(m);
      if (s.log.snaps.length > 4000) s.log.snaps.shift();
      if (m.ev) for (const ev of m.ev) s.log.events.push(ev);
    });
    s.once('connect', () => resolve(s));
    s.once('connect_error', reject);
  });
}

function ask(s, ev, payload) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ ok: false, error: 'timeout' }), 3000);
    s.emit(ev, payload, (res) => {
      clearTimeout(timer);
      resolve(res);
    });
  });
}

async function until(fn, ms, what) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const v = fn();
    if (v) return v;
    await sleep(20);
  }
  throw new Error('timeout waiting for ' + what);
}

function httpGet(port, path) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: 'localhost', port, path, method: 'GET', headers: { 'Accept-Encoding': 'identity' } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8'), headers: res.headers }));
    });
    req.on('error', reject);
    req.end();
  });
}

function entityOf(s, id) {
  const m = s.log.last;
  if (!m) return null;
  for (const a of m.e) if (a[0] === id) return decodeEntity(a);
  return null;
}

/** Scripted wizard: walks toward the opponent while casting fireballs. */
function drive(s, opts = {}) {
  const st = { seq: 0, castSeq: 0, timer: null, nextCast: 0 };
  const id = () => s.log.matchStart && s.log.matchStart.localId;
  st.timer = setInterval(() => {
    const me = id() && entityOf(s, id());
    if (!me || !s.connected) return;
    let target = null;
    for (const a of s.log.last.e) if (a[0] !== me.id) { target = decodeEntity(a); break; }
    const yaw = target ? Math.atan2(-(target.x - me.x), -(target.z - me.z)) : 0;
    const dist = target ? Math.hypot(target.x - me.x, target.z - me.z) : 0;
    s.emit('input', {
      seq: ++st.seq, mx: opts.strafe ? Math.sin(st.seq / 12) : 0, mz: dist > 8 ? 1 : 0, jump: st.seq % 90 === 0, yaw, pitch: 0, dt: TICK_DT,
    });
    if (opts.cast !== false && Date.now() >= st.nextCast && target) {
      st.nextCast = Date.now() + 750;
      const dir = { x: target.x - me.x, y: 0, z: target.z - me.z };
      s.emit('cast', { seq: ++st.castSeq, spellId: 'fireball', aim: { origin: { x: me.x, y: me.y + 1.6, z: me.z }, dir }, t: s.log.last.s - 0.1 });
    }
  }, 33);
  st.stop = () => clearInterval(st.timer);
  return st;
}

async function makeRoom(port, n, createOpts = {}) {
  const host = await connect(port);
  const res = await ask(host, 'create', Object.assign({ name: 'Host', botFill: false }, createOpts));
  check(res.ok && res.code, 'create ok');
  const all = [host];
  for (let i = 1; i < n; i++) {
    const c = await connect(port);
    const r = await ask(c, 'join', { code: res.code, name: 'P' + i });
    check(r.ok, 'join ok ' + (r.error || ''));
    all.push(c);
  }
  return { code: res.code, all, host };
}

async function readyAll(room) {
  for (const c of room.all) if (c !== room.host) await ask(c, 'ready', { ready: true });
}

// ----------------------------------------------------------------------------------------- unit tests

function testUnits() {
  check(sanitizeName('<b>Bob</b>\u0000\u0007 the   Great and Terrible', 'x').length <= 16, 'name length');
  check(sanitizeName('<script>alert(1)</script>', 'Wizard') === 'alert(1)', 'html stripped');
  check(sanitizeName('  \u0001\u0002 ', 'Wizard') === 'Wizard', 'empty falls back');
  check(parseCode('abcd') === 'ABCD' && parseCode('ABCI') === null && parseCode('AB') === null && parseCode(5) === null, 'codes');
  check(parseInput({ seq: 1, mx: NaN, mz: 0, yaw: 0, pitch: 0 }) === null, 'NaN input rejected');
  check(parseInput({ seq: 1, mx: 5, mz: -9, yaw: 1, pitch: 9 }).mx === 1, 'input clamped');
  check(parseCast({ seq: 1, spellId: '__proto__' }) === null && parseCast({ seq: 1, spellId: 'toString' }) === null, 'spell ids');
  check(parseCast({ seq: 1, spellId: 'fireball', aim: { dir: { x: 0, y: 0, z: 0 } } }) === null, 'zero aim');
  const clockNow = { t: 0 };
  const rl = new RateLimiter({ a: { rate: 10, burst: 5 } }, () => clockNow.t);
  let ok = 0;
  for (let i = 0; i < 20; i++) if (rl.take('a')) ok++;
  check(ok === 5, 'burst only: ' + ok);
  clockNow.t = 1000;
  check(rl.take('a'), 'refills');
  const tr = new Track();
  tr.push(1.0, 0, 0, 0, 1, 0, 0, 3.0, 0);
  tr.push(1.1, 0.1, 0, 0, 1, 0, 0, -3.0, 0);
  const out = {};
  tr.sample(1.05, out);
  check(Math.abs(out.x - 0.05) < 1e-9, 'lerp');
  check(Math.abs(Math.cos(out.yaw) + 1) < 1e-6 || Math.abs(Math.abs(out.yaw) - Math.PI) < 0.01, 'yaw takes the short arc: ' + out.yaw);
  tr.sample(1.25, out);
  check(Math.abs(out.x - 0.2) < 1e-9, 'extrapolates 100 ms at most: ' + out.x);
  tr.push(1.2, 20, 0, 0, 0, 0, 0, 0, 0);
  tr.sample(1.15, out);
  check(out.x === 0.1, 'no smoothing across teleports');
  const sc = new ServerClock();
  sc.observe(10, 1);
  sc.observe(10.5, 1.5);
  check(Math.abs(sc.now(2) - 11) < 0.01, 'clock offset');
}

/**
 * Fake transport: real World + InputQueue server loop at 30 Hz, a Predictor client stepping one input per tick, ordered
 * delayed delivery with jitter, snapshots through the real wire encoding.
 */
function simulate({ latency, jitter, seconds, knockAt = -1, seed = 7 }) {
  let rs = seed;
  const rnd = () => {
    rs = (rs * 1664525 + 1013904223) >>> 0;
    return rs / 4294967296;
  };
  const world = new World({ emit: () => {} });
  const e = world.addEntity({ id: 'p1', name: 'P', kind: 'wizard', pos: { x: 0, y: 0, z: 12 }, yaw: 0 });
  const iq = new InputQueue();
  const pred = new Predictor(() => world.zones);
  const motion = {};
  const toServer = [];
  const toClient = [];
  let lastIn = 0;
  let lastOut = 0;
  let nextClient = 0;
  let nextServer = TICK_DT / 2;
  let n = 0;
  let sTick = 0;
  let received = 0;
  const bad = [];
  const T = seconds + 2;
  for (let t = 0; t < T; t += 1 / 240) {
    if (t >= nextClient) {
      nextClient += TICK_DT;
      if (t < seconds) {
        const k = n++;
        const resting = t > seconds - 1;
        const input = resting ? { mx: 0, mz: 0, jump: false, yaw: 0, pitch: 0 } : {
          mx: Math.round(Math.sin(k / 17) * 1000) / 1000, mz: k % 120 < 90 ? 1 : -0.5, jump: k % 47 === 0,
          yaw: Math.sin(k / 40) * 2, pitch: Math.sin(k / 70) * 0.5,
        };
        const rec = pred.step(input);
        lastIn = Math.max(lastIn, t + latency + rnd() * jitter);
        toServer.push({ at: lastIn, rec: Object.assign({}, rec) });
      }
    }
    while (toServer.length && toServer[0].at <= t) iq.push(toServer.shift().rec);
    if (t >= nextServer) {
      nextServer += TICK_DT;
      sTick++;
      const mode = iq.begin(world, e);
      if (mode === SKIP) saveMotion(e, motion);
      if (sTick === knockAt) {
        e.vel.x += 14;
        e.vel.y = 3;
        e.onGround = false;
      }
      world.step(TICK_DT);
      if (mode === SKIP) restoreMotion(e, motion, sTick === knockAt);
      lastOut = Math.max(lastOut, t + latency + rnd() * jitter);
      toClient.push({ at: lastOut, ack: iq.ack, st: sTick + ":" + mode, ent: JSON.parse(JSON.stringify(encodeEntity(e, false, false))) });
    }
    while (toClient.length && toClient[0].at <= t) {
      const m = toClient.shift();
      pred.reconcile(decodeEntity(m.ent), m.ack);
      if (pred.stats.lastError > 0.005) bad.push({ t: +t.toFixed(3), ack: m.ack, err: pred.stats.lastError, st: m.st });
      received++;
    }
  }
  return { pred, e, received, world, bad };
}

function testPrediction() {
  const a = simulate({ latency: 0.15, jitter: 0.06, seconds: 25 });
  const st = a.pred.stats;
  check(a.received > 500, 'snapshots received');
  check(st.snaps === 0 && st.smoothed === 0, 'no corrections needed: snaps ' + st.snaps + ' smoothed ' + st.smoothed + ' ' + JSON.stringify(a.bad));
  check(st.maxError < 0.01, 'reconcile error ' + st.maxError);
  const d = Math.hypot(a.pred.ent.pos.x - a.e.pos.x, a.pred.ent.pos.y - a.e.pos.y, a.pred.ent.pos.z - a.e.pos.z);
  check(d < 0.01, 'final drift ' + d);
  const b = simulate({ latency: 0.075, jitter: 0, seconds: 10, knockAt: 150 });
  const d2 = Math.hypot(b.pred.ent.pos.x - b.e.pos.x, b.pred.ent.pos.y - b.e.pos.y, b.pred.ent.pos.z - b.e.pos.z);
  check(b.pred.stats.smoothed + b.pred.stats.snaps >= 1, 'knockback was noticed');
  check(d2 < 0.025, 'converged after knockback: ' + d2);
  const c = simulate({ latency: 0.3, jitter: 0.1, seconds: 12, knockAt: 100, seed: 3 });
  const d3 = Math.hypot(c.pred.ent.pos.x - c.e.pos.x, c.pred.ent.pos.y - c.e.pos.y, c.pred.ent.pos.z - c.e.pos.z);
  check(d3 < 0.025, 'converged with 300 ms latency + knockback: ' + d3);
  console.log('       prediction: max reconcile error ' + st.maxError.toExponential(1) + ' m, drift ' + d.toExponential(1) + ' m (150 ms + 60 ms jitter)');
}

// ----------------------------------------------------------------------------------------- server tests

async function main() {
  console.log('RUNE DUEL net tests');
  await test('units: validation, rate limiter, interpolation', testUnits);
  await test('prediction: zero drift under latency + jitter, convergence after knockback', testPrediction);

  const srv = await startServer({
    port: 0, quiet: true, timing: { graceMs: 1500, countdown: 0.3, timeLimit: 5, roundsToWin: 1 },
  });
  const port = srv.port;

  await test('http: static files, healthz, traversal and dotfile protection', async () => {
    const h = JSON.parse((await httpGet(port, '/healthz')).body);
    check(h.ok === true, 'healthz');
    check((await httpGet(port, '/package.json')).status === 200, 'serves repo files');
    check((await httpGet(port, '/socket.io/socket.io.js')).status === 200, 'socket.io client script');
    for (const bad of ['/../../../../etc/passwd', '/%2e%2e/%2e%2e/etc/passwd', '/..%2f..%2fetc/passwd', '/node_modules/socket.io/package.json', '/.git/config', '/src/%2e%2e/%2e%2e/etc/passwd', '/src/', '/src/net', '/a%00b']) {
      const r = await httpGet(port, bad);
      check(r.status === 404 || r.status === 301, bad + ' -> ' + r.status);
      if (r.status === 301) check((await httpGet(port, '/src/net/')).status === 404, 'no directory listing');
    }
  });

  await test('rooms: create, join by code (case-insensitive), wrong code, sanitised names', async () => {
    const a = await connect(port);
    const r = await ask(a, 'create', { name: '<img src=x onerror=1>Alice\u0000 the Very Long Named', mode: 'teams' });
    check(r.ok && /^[A-HJ-NP-Z2-9]{4}$/.test(r.code), 'code format ' + r.code);
    await until(() => a.log.lobby, 1000, 'lobby');
    check(a.log.lobby.players[0].name.length <= 16 && !/[<>\u0000]/.test(a.log.lobby.players[0].name), 'name clean: ' + a.log.lobby.players[0].name);
    check(a.log.lobby.hostId === r.selfId && a.log.lobby.mode === 'teams', 'host + mode');
    const b = await connect(port);
    const bad = await ask(b, 'join', { code: 'ZZZZ', name: 'Bob' });
    check(!bad.ok && bad.error, 'wrong code error');
    const worse = await ask(b, 'join', { code: 'x', name: 'Bob' });
    check(!worse.ok, 'malformed code error');
    const ok = await ask(b, 'join', { code: r.code.toLowerCase(), name: 'Alice' });
    check(ok.ok, 'join lowercase');
    await until(() => a.log.lobby.players.filter((p) => !p.isBot).length === 2, 1000, 'lobby update');
    const names = a.log.lobby.players.filter((p) => !p.isBot).map((p) => p.name);
    check(new Set(names).size === 2, 'unique names ' + names);
    const teams = a.log.lobby.players.filter((p) => !p.isBot).map((p) => p.team).sort();
    check(teams[0] === 1 && teams[1] === 2, 'auto-balanced teams ' + teams);
    a.disconnect();
    b.disconnect();
  });

  await test('quick match pairs players; start gating; bot fill', async () => {
    const a = await connect(port);
    const b = await connect(port);
    const ra = await ask(a, 'quick', { name: 'QA' });
    const rb = await ask(b, 'quick', { name: 'QB' });
    check(ra.ok && rb.ok && ra.code === rb.code, 'paired into one room');
    const other = await connect(port);
    const rc = await ask(other, 'create', { name: 'Private', botFill: false });
    const d = await connect(port);
    const rd = await ask(d, 'quick', { name: 'QD' });
    check(rd.code === ra.code, 'quick match prefers fullest public lobby, never private rooms');
    check(rc.code !== ra.code, 'distinct rooms');
    const notHost = await ask(b, 'start');
    check(!notHost.ok, 'only host starts');
    const notReady = await ask(a, 'start');
    check(!notReady.ok && /ready/i.test(notReady.error), 'gated on ready: ' + notReady.error);
    await ask(b, 'ready', { ready: true });
    await ask(d, 'ready', { ready: true });
    const optBad = await ask(b, 'opt', { key: 'mode', value: 'teams' });
    check(!optBad.ok, 'non-host cannot change options');
    const optOk = await ask(a, 'opt', { key: 'botDifficulty', value: 'easy' });
    check(optOk.ok, 'host option');
    const started = await ask(a, 'start');
    check(started.ok, 'start: ' + started.error);
    await until(() => a.log.matchStart && b.log.matchStart, 1500, 'matchStart');
    check(a.log.matchStart.ents.length === 4 && a.log.matchStart.ents.filter((x) => x.isBot).length === 1, 'bot fills to four');
    await until(() => a.log.last, 1000, 'snapshot');
    const late = await connect(port);
    const rl = await ask(late, 'join', { code: ra.code, name: 'Late' });
    check(rl.ok && late.log.lobby && late.log.lobby.inMatch, 'late joiner waits in the lobby');
    check(!late.log.matchStart, 'late joiner is not in the match');
    for (const s of [a, b, d, late, other]) s.disconnect();
  });

  await test('bot fill: teams balance, solo start, bots simulated server-side', async () => {
    const a = await connect(port);
    const r = await ask(a, 'create', { name: 'Solo', mode: 'teams', botFill: true, botDifficulty: 'hard' });
    await until(() => a.log.lobby, 1000, 'lobby');
    const bots = a.log.lobby.players.filter((p) => p.isBot);
    check(bots.length === 3, 'three bots for a solo teams game: ' + bots.length);
    const t = a.log.lobby.players.map((p) => p.team);
    check(t.filter((x) => x === 1).length === 2 && t.filter((x) => x === 2).length === 2, 'even teams ' + t);
    const sw = await ask(a, 'team', { team: 2 });
    check(sw.ok, 'switch team');
    await until(() => {
      const ts = a.log.lobby.players.map((p) => p.team);
      return ts.filter((x) => x === 2).length === 2 && ts.filter((x) => x === 1).length === 2;
    }, 1000, 'bots rebalance');
    const st = await ask(a, 'start');
    check(st.ok, 'solo start with bots ' + st.error);
    await until(() => a.log.matchStart && a.log.last, 1500, 'match');
    const bot = a.log.matchStart.ents.find((x) => x.isBot);
    const first = entityOf(a, bot.id);
    await sleep(2500);
    const later = entityOf(a, bot.id);
    check(Math.hypot(later.x - first.x, later.z - first.z) > 0.5 || later.hp !== first.hp || later.mana !== first.mana, 'bot is active');
    check(a.log.events.some((e) => e[0] === 'm:countdown'), 'match events delivered');
    await ask(a, 'leave');
    await sleep(100);
    check(![...srv.rooms.keys()].includes(r.code), 'room destroyed when empty');
    a.disconnect();
  });

  await test('full match: scripted clients to m:matchEnd, then rematch lobby', async () => {
    const room = await makeRoom(port, 2);
    await readyAll(room);
    const [a, b] = room.all;
    check((await ask(a, 'start')).ok, 'start');
    await until(() => a.log.matchStart && b.log.matchStart, 1500, 'matchStart');
    const drivers = [drive(a), drive(b, { strafe: true })];
    await until(() => a.log.events.some((e) => e[0] === 'w:cast'), 6000, 'w:cast');
    const end = await until(() => a.log.events.find((e) => e[0] === 'm:matchEnd'), 20000, 'm:matchEnd');
    drivers.forEach((d) => d.stop());
    check(end[1].scores.length === 2 && end[1].stats, 'matchEnd payload');
    check(a.log.events.some((e) => e[0] === 'm:roundEnd') && a.log.events.some((e) => e[0] === 'm:roundStart'), 'round events in order');
    await sleep(200);
    check(a.log.lobby && !a.log.lobby.inMatch && a.log.lobby.players.every((p) => p.isBot || p.id === a.log.lobby.hostId || !p.ready), 'back in lobby with ready reset');
    check((await ask(a, 'start')).ok === false, 'cannot restart until ready');
    await ask(b, 'ready', { ready: true });
    check((await ask(a, 'start')).ok, 'rematch starts');
    await ask(b, 'leave');
    for (const s of room.all) s.disconnect();
  });

  await test('validation: mana, cooldowns, bogus spells, NaN inputs, oversize payloads', async () => {
    const room = await makeRoom(port, 2);
    await readyAll(room);
    const [a, b] = room.all;
    await ask(a, 'start');
    await until(() => a.log.matchStart, 1500, 'matchStart');
    const me = a.log.matchStart.localId;
    a.emit('cast', { seq: 1, spellId: 'fireball', t: 0 });
    await sleep(150);
    check(!a.log.events.some((e) => e[0] === 'w:cast'), 'no casting during the countdown');
    await until(() => a.log.events.some((e) => e[0] === 'm:roundStart'), 3000, 'round start');
    let seq = 10;
    a.emit('cast', { seq: ++seq, spellId: 'fireball' });
    a.emit('cast', { seq: ++seq, spellId: 'fireball' });
    await sleep(250);
    check(a.log.events.filter((e) => e[0] === 'w:cast' && e[1].casterId === me).length === 1, 'cooldown rejects the second fireball');
    for (const bad of ['nope', '__proto__', 'constructor', 42, null, { a: 1 }]) a.emit('cast', { seq: ++seq, spellId: bad });
    a.emit('cast', { seq: ++seq, spellId: 'fireball', aim: { dir: { x: 'x', y: 0, z: 1 } } });
    a.emit('cast', 'garbage');
    a.emit('input', { seq: 1, mx: NaN, mz: Infinity, jump: 1, yaw: NaN, pitch: 0 });
    a.emit('input', 'garbage');
    a.emit('input', null);
    a.emit('ready', 'x');
    a.emit('join', 12345);
    await sleep(100);
    const before = a.log.events.filter((e) => e[0] === 'w:cast').length;
    for (const id of SPELL_IDS) a.emit('cast', { seq: ++seq, spellId: id });
    await sleep(400);
    const casts = a.log.events.filter((e) => e[0] === 'w:cast' && e[1].casterId === me).length - before + 1;
    check(casts < SPELL_IDS.length, 'mana limits the spell chain (' + casts + ' of ' + SPELL_IDS.length + ')');
    let minMana = 1e9;
    for (const m of a.log.snaps) for (const arr of m.e) if (arr[0] === me) minMana = Math.min(minMana, arr[10] / 10);
    check(minMana >= 0 && minMana <= MAX_MANA, 'mana stays in range: ' + minMana);
    const p = entityOf(a, me);
    check(Number.isFinite(p.x) && Number.isFinite(p.z), 'position still finite after garbage');
    // oversize payload: engine drops the connection, the server keeps running
    const big = await connect(port);
    const closed = new Promise((res) => big.once('disconnect', res));
    big.emit('input', { seq: 1, mx: 0, mz: 0, yaw: 0, pitch: 0, pad: 'x'.repeat(100000) });
    await Promise.race([closed, sleep(3000).then(() => { throw new Error('oversize payload did not close the connection'); })]);
    const h = JSON.parse((await httpGet(port, '/healthz')).body);
    check(h.ok, 'server alive');
    await ask(b, 'leave');
    for (const s of room.all) s.disconnect();
  });

  await test('rate limiting: flooding is dropped then kicked, server survives', async () => {
    const f = await connect(port);
    await ask(f, 'create', { name: 'Flooder' });
    const kicked = new Promise((res) => f.once('disconnect', res));
    for (let i = 0; i < 6000; i++) f.emit('ready', { ready: i % 2 === 0 });
    await Promise.race([kicked, sleep(4000).then(() => { throw new Error('flooder was not kicked'); })]);
    check(srv.stats().kicked >= 1, 'kick counted');
    check(JSON.parse((await httpGet(port, '/healthz')).body).ok, 'server alive');
    const ok = await connect(port);
    check((await ask(ok, 'quick', { name: 'Fine' })).ok, 'new clients still served');
    ok.disconnect();
  });

  await test('speed hack: excess inputs never exceed MOVE_SPEED', async () => {
    const room = await makeRoom(port, 2);
    await readyAll(room);
    const [a, b] = room.all;
    await ask(a, 'start');
    await until(() => a.log.events.some((e) => e[0] === 'm:roundStart'), 3000, 'round start');
    const me = a.log.matchStart.localId;
    const start = entityOf(a, me);
    const t0 = a.log.last.s;
    let seq = 0;
    const hack = setInterval(() => {
      for (let i = 0; i < 3; i++) a.emit('input', { seq: ++seq, mx: Math.floor(seq / 15) % 2 ? 1 : -1, mz: 0, jump: false, yaw: 0, pitch: 0, dt: TICK_DT });
    }, 33);
    await sleep(3000);
    clearInterval(hack);
    let path = 0;
    let prev = start;
    let t1 = t0;
    for (const m of a.log.snaps) {
      if (m.s <= t0) continue;
      const cur = decodeEntity(m.e.find((x) => x[0] === me));
      if (!cur.alive) break;
      path += Math.hypot(cur.x - prev.x, cur.z - prev.z);
      prev = cur;
      t1 = m.s;
    }
    const allowed = MOVE_SPEED * (t1 - t0) + MOVE_SPEED * 1.0 + 1;
    check(path <= allowed, 'travelled ' + path.toFixed(1) + ' m in ' + (t1 - t0).toFixed(1) + ' s (limit ' + allowed.toFixed(1) + ')');
    check(path > 4, 'but did move: ' + path.toFixed(1) + ' from ' + JSON.stringify(start) + ' to ' + JSON.stringify(prev));
    await ask(b, 'leave');
    for (const s of room.all) s.disconnect();
  });

  await test('disconnect + rejoin within the grace period retakes the wizard', async () => {
    const room = await makeRoom(port, 2);
    await readyAll(room);
    const [a, b] = room.all;
    await ask(a, 'start');
    await until(() => b.log.matchStart && a.log.joined, 1500, 'matchStart');
    const me = b.log.matchStart.localId;
    const token = b.log.joined.token;
    await until(() => b.log.last, 1000, 'snap');
    b.disconnect();
    await sleep(500);
    check(entityOf(a, me) && entityOf(a, me).offline, 'wizard held offline for the grace period');
    const b2 = await connect(port);
    const r = await ask(b2, 'rejoin', { code: room.code, token });
    check(r.ok && r.selfId === me, 'rejoin accepted ' + r.error);
    await until(() => b2.log.matchStart && b2.log.last, 1500, 'resume');
    check(b2.log.matchStart.localId === me && !entityOf(b2, me).offline, 'same wizard, online again');
    const bad = await connect(port);
    check(!(await ask(bad, 'rejoin', { code: room.code, token: 'nope' })).ok, 'bad token refused');
    bad.disconnect();
    b2.disconnect();
    a.disconnect();
    await sleep(200);
  });

  await test('disconnect past grace: wizard removed and the match still ends', async () => {
    const room = await makeRoom(port, 2);
    await readyAll(room);
    const [a, b] = room.all;
    await ask(a, 'start');
    await until(() => a.log.matchStart && b.log.matchStart, 1500, 'matchStart');
    const gone = b.log.matchStart.localId;
    b.disconnect();
    await until(() => !entityOf(a, gone), 4000, 'wizard removal after grace');
    const end = await until(() => a.log.events.find((e) => e[0] === 'm:matchEnd'), 12000, 'm:matchEnd');
    check(end[1].winnerId === a.log.matchStart.localId, 'remaining wizard wins');
    await until(() => a.log.lobby && !a.log.lobby.inMatch, 1000, 'lobby');
    a.disconnect();
  });

  await test('host migration in the lobby and room cleanup', async () => {
    const room = await makeRoom(port, 3);
    const [h, b, c] = room.all;
    await until(() => b.log.lobby && b.log.lobby.players.length >= 3, 1000, 'lobby');
    const oldHost = h.log.joined.selfId;
    h.disconnect();
    await until(() => b.log.lobby.hostId !== oldHost && b.log.lobby.players.filter((p) => !p.isBot).length === 2, 1500, 'host migration');
    check(b.log.lobby.hostId === b.log.joined.selfId, 'next player is host');
    check((await ask(b, 'opt', { key: 'mode', value: 'teams' })).ok, 'new host can set options');
    b.disconnect();
    c.disconnect();
    await sleep(300);
    check(!srv.rooms.has(room.code), 'room removed once empty');
  });

  await test('net client: connect failure is friendly and bounded', async () => {
    globalThis.io = ioClient;
    const bus = new Bus();
    const seen = [];
    bus.on('net:status', (s) => seen.push(s));
    const net = createNetClient({ bus, settings: { serverUrl: 'http://127.0.0.1:1' } });
    const t0 = Date.now();
    let err = null;
    try {
      await net.connect();
    } catch (e) {
      err = e;
    }
    check(err && /Could not reach the duel server/.test(err.message), 'friendly error');
    check(Date.now() - t0 < 5500, 'within the timeout');
    check(seen.some((s) => s.state === 'connecting') && seen.some((s) => s.state === 'error' && s.message), 'status events');
    net.dispose();
  });

  await test('net client: two clients play with prediction, interpolation and bus events', async () => {
    globalThis.io = ioClient;
    const url = 'http://localhost:' + port;
    const mk = () => {
      const bus = new Bus();
      const log = { events: [], statuses: [], lobbies: [] };
      for (const t of ['w:cast', 'w:projSpawn', 'm:roundStart', 'm:countdown', 'net:matchStart', 'net:matchEnd']) bus.on(t, (p) => log.events.push([t, p]));
      bus.on('net:status', (s) => log.statuses.push(s));
      bus.on('net:lobby', (l) => log.lobbies.push(l));
      return { net: createNetClient({ bus, settings: { serverUrl: url, name: 'Tester' } }), log, bus };
    };
    const A = mk();
    const B = mk();
    await A.net.connect();
    await B.net.connect();
    check(A.net.connected && A.log.statuses.some((s) => s.state === 'connected'), 'connected status');
    const made = await A.net.createRoom({ botFill: false, mode: 'ffa' });
    check(made.ok && A.net.code === made.code, 'createRoom');
    const joined = await B.net.joinRoom(made.code);
    check(joined.ok, 'joinRoom');
    await until(() => A.net.lobby && A.net.lobby.players.length === 2 && A.net.isHost, 1000, 'lobby');
    await B.net.setReady(true);
    check((await A.net.startMatch()).ok, 'startMatch');
    await until(() => A.net.inMatch && B.net.inMatch, 2000, 'inMatch');
    check(A.log.events.some((e) => e[0] === 'net:matchStart' && e[1].localId === A.net.localId), 'net:matchStart payload');
    check(A.net.view.entities.size === 2 && A.net.view.localId === A.net.localId, 'replica entities');
    const dt = 1 / 60;
    const loop = setInterval(() => {
      for (const c of [A, B]) {
        c.net.update(dt);
        const me = c.net.view.entities.get(c.net.localId);
        c.net.sendInput({ mx: 0, mz: c === A ? 0.8 : 0, jump: false, yaw: me ? me.yaw : 0, pitch: 0 }, dt);
      }
    }, 1000 / 60);
    await until(() => A.log.events.some((e) => e[0] === 'm:roundStart'), 4000, 'round start');
    const first = A.net.view.entities.get(A.net.localId);
    const startPos = { x: first.pos.x, z: first.pos.z };
    const cast = A.net.castSpell('fireball', { origin: { x: first.pos.x, y: first.pos.y + 1.6, z: first.pos.z }, dir: { x: 0, y: 0, z: -1 } });
    check(cast.ok, 'cast accepted locally');
    check(!A.net.castSpell('fireball', null).ok, 'cooldown predicted locally');
    await until(() => A.log.events.some((e) => e[0] === 'w:cast' && e[1].casterId === A.net.localId), 2000, 'cast echoed from the server');
    check(B.log.events.some((e) => e[0] === 'w:projSpawn') || await until(() => B.log.events.some((e) => e[0] === 'w:projSpawn'), 1000, 'projectile'), 'other client sees the projectile');
    await sleep(1800);
    const moved = A.net.view.entities.get(A.net.localId);
    check(Math.hypot(moved.pos.x - startPos.x, moved.pos.z - startPos.z) > 1, 'local player moved');
    const ps = A.net.predictor.stats;
    check(ps.snaps === 0, 'no prediction snaps over a real connection (' + ps.snaps + ')');
    check(ps.maxError < 0.05, 'reconcile error stays tiny: ' + ps.maxError.toFixed(4));
    const seenOther = B.net.view.entities.get(A.net.localId);
    check(Math.hypot(seenOther.pos.x - moved.pos.x, seenOther.pos.z - moved.pos.z) < 3.5, 'remote entity tracks the real one');
    check(A.net.ping > 0 && A.net.ping < 500 || await until(() => A.net.ping > 0, 2500, 'ping'), 'ping estimated');
    check(A.net.view.time > 0, 'view time advances');
    clearInterval(loop);
    await A.net.leaveRoom();
    check(!A.net.inMatch && A.net.code === null, 'leaveRoom clears state');
    A.net.dispose();
    B.net.dispose();
    check(!A.net.connected, 'disposed');
  });

  await test('net client: transport drop auto-rejoins the same wizard', async () => {
    globalThis.io = ioClient;
    const bus = new Bus();
    const statuses = [];
    let starts = 0;
    bus.on('net:status', (s) => statuses.push(s.state));
    bus.on('net:matchStart', () => starts++);
    const other = await connect(port);
    const made = await ask(other, 'create', { name: 'Other', botFill: false });
    const net = createNetClient({ bus, settings: { serverUrl: 'http://localhost:' + port, name: 'Drop' } });
    await net.connect();
    check((await net.joinRoom(made.code)).ok, 'join');
    await net.setReady(true);
    await ask(other, 'start');
    await until(() => net.inMatch, 2000, 'match');
    const id = net.localId;
    const loop = setInterval(() => {
      net.update(1 / 60);
      net.sendInput({ mx: 0, mz: 0, jump: false, yaw: 0, pitch: 0 }, 1 / 60);
    }, 1000 / 60);
    await until(() => net.view.entities.get(id) && net.predictor.ready, 1500, 'prediction ready');
    net.socket.io.engine.close();
    await until(() => !net.connected, 1000, 'drop noticed');
    check(statuses.includes('connecting') && !statuses.includes('disconnected'), 'friendly reconnecting status, not a hard disconnect');
    await until(() => net.connected && starts >= 2, 5000, 'auto-rejoin');
    check(net.localId === id && net.inMatch, 'same wizard, still in the match');
    const e = net.view.entities.get(id);
    check(e && e.alive && !e.offline, 'online again');
    clearInterval(loop);
    net.dispose();
    other.disconnect();
    await sleep(100);
  });

  await test('10 players in one room for 20 s (separate server process): tick time, snapshot size, SIGTERM', async () => {
    const free = await new Promise((resolve) => {
      const probe = http.createServer().listen(0, () => {
        const p = probe.address().port;
        probe.close(() => resolve(p));
      });
    });
    const child = spawn(process.execPath, ['server.js'], { cwd: dirname(fileURLToPath(import.meta.url)) + '/..', env: Object.assign({}, process.env, { PORT: String(free) }), stdio: 'ignore' });
    const exited = new Promise((resolve) => child.once('exit', (code, sig) => resolve({ code, sig })));
    let up = false;
    for (let i = 0; i < 100 && !up; i++) {
      up = await httpGet(free, '/healthz').then(() => true, () => false);
      if (!up) await sleep(50);
    }
    check(up, 'server process started');
    const room = await makeRoom(free, 10);
    await readyAll(room);
    check((await ask(room.host, 'start')).ok, 'start with 10');
    await until(() => room.all.every((s) => s.log.matchStart && s.log.last), 3000, 'all in match');
    const drivers = room.all.map((s, i) => drive(s, { strafe: i % 2 === 0 }));
    await sleep(23000);
    drivers.forEach((d) => d.stop());
    const h = JSON.parse((await httpGet(free, '/healthz')).body);
    let bytes = 0;
    let count = 0;
    for (const m of room.host.log.snaps.slice(-300)) {
      bytes += JSON.stringify(m).length;
      count++;
    }
    console.log('       10 players: tick avg ' + h.tickMs + ' ms, max ' + h.tickMsMax + ' ms over ' + h.ticks + ' ticks; snapshot avg '
      + h.snapBytes + ' B (max ' + h.snapBytesMax + ' B, client-side avg ' + Math.round(bytes / count) + ' B) x 10 recipients x 30 Hz');
    check(h.tickMs < 8 && h.tickMsMax < 33, 'tick time well under 33 ms');
    check(h.ticks > 20 * 30 * 0.9, 'kept up with 30 ticks/s: ' + h.ticks);
    for (const s of room.all) s.disconnect();
    child.kill('SIGTERM');
    const ex = await Promise.race([exited, sleep(5000).then(() => null)]);
    check(ex && ex.code === 0, 'graceful shutdown on SIGTERM: ' + JSON.stringify(ex));
  });

  check(srv.stats().errors === 0, 'no handler errors during the run');
  for (const s of sockets) s.disconnect();
  await srv.close();

  const failed = results.filter((r) => !r.ok);
  console.log('\n' + (results.length - failed.length) + '/' + results.length + ' passed');
  if (failed.length) {
    for (const f of failed) console.log(' - ' + f.name + ': ' + (f.err && f.err.stack));
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
  for (const s of sockets) s.disconnect();
  setTimeout(() => process.exit(1), 500).unref();
});
