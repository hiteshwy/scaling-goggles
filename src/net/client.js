// Multiplayer client: connection, lobby, prediction/interpolation and the WorldView replica `net.view`.
//
// net = createNetClient({ bus, settings })
//   connect() -> Promise<void>            rejects with a friendly Error when the server is unreachable
//   quickMatch(name?) / createRoom(opts) / joinRoom(code, name?) / leaveRoom()   -> Promise<{ok, error?, code?}>
//   setReady(bool) / setOption(key, value) / setTeam(t) / startMatch()          -> Promise<{ok, error?}>
//   sendInput(input, dt)   every local fixed tick (any rate); packets go out once per server tick
//   castSpell(spellId, aim) -> {ok, reason?}   fizzle()   update(dt)   disconnect()   dispose()
//   view, localId, connected, inMatch, ping, code, lobby, isHost
// Bus: net:status {state, message} | net:lobby {...} | net:matchStart {localId} | net:matchEnd {} | net:left {reason}
//      net:error {message} | every server w:* / m:* event re-emitted with its payload.

import { SPELL_IDS, SPELLS } from '../shared/spells.js';
import {
  TICK_DT, INTERP_DELAY_MS, FIZZLE_MANA_COST, MAX_HP, MAX_MANA,
} from '../shared/constants.js';
import { Predictor } from './prediction.js';
import { Track, ServerClock } from './interp.js';
import { decodeEntity } from './protocol.js';

const CONNECT_TIMEOUT_MS = 4000;
const ACK_TIMEOUT_MS = 6000;
const PING_INTERVAL_MS = 2000;
const UNREACHABLE = 'Could not reach the duel server. Check your connection, or play a bot match offline.';
const STAT_KEYS = ['casts', 'hits', 'damageDealt', 'damageTaken', 'kills', 'deaths', 'healed', 'fizzles'];
const STAT_SCALE = [1, 1, 10, 10, 1, 1, 10, 1];

const nowSec = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()) / 1000;
const round3 = (v) => Math.round(v * 1000) / 1000;
const round4 = (v) => Math.round(v * 10000) / 10000;

function makeEntity(info) {
  const cooldowns = {};
  for (let i = 0; i < SPELL_IDS.length; i++) cooldowns[SPELL_IDS[i]] = 0;
  const maxHp = info.maxHp || MAX_HP;
  const maxMana = info.maxMana || MAX_MANA;
  return {
    id: info.id, name: info.name, kind: info.kind === 'dummy' ? 'dummy' : 'wizard', isBot: !!info.isBot, team: info.team | 0,
    color: info.color || '#3f5bd8',
    pos: { x: 0, y: 0, z: 0 }, vel: { x: 0, y: 0, z: 0 }, yaw: 0, pitch: 0, onGround: true, alive: true,
    hp: maxHp, maxHp, mana: maxMana, maxMana, cooldowns,
    shieldHp: 0, shieldTime: 0, mirrorTime: 0, healTime: 0, healRate: 0,
    burnTime: 0, burnDps: 0, poisonTime: 0, poisonDps: 0, slowTime: 0, slowFactor: 1,
    castAnim: 99, lastSpellId: null, lastDamagerId: null, lastDamageTime: -999,
    damageMult: 1, damageTakenMult: 1, invulnerable: false, frozen: false, noRegen: false,
    stats: {
      casts: 0, hits: 0, damageDealt: 0, damageTaken: 0, kills: 0, deaths: 0, healed: 0, fizzles: 0,
    },
    input: { mx: 0, mz: 0, jump: false, yaw: 0, pitch: 0 },
    offline: false,
  };
}

function applyState(e, d) {
  e.hp = d.hp;
  e.mana = d.mana;
  e.shieldHp = d.shieldHp;
  e.shieldTime = d.shieldTime;
  e.mirrorTime = d.mirrorTime;
  e.healTime = d.healTime;
  e.healRate = d.healRate;
  e.burnTime = d.burnTime;
  e.burnDps = d.burnDps;
  e.poisonTime = d.poisonTime;
  e.poisonDps = d.poisonDps;
  e.slowTime = d.slowTime;
  e.slowFactor = d.slowFactor;
  e.castAnim = d.castAnim;
  e.alive = d.alive;
  e.onGround = d.onGround;
  e.frozen = d.frozen;
  e.invulnerable = d.invulnerable;
  e.offline = d.offline;
  if (d.lastSpellId) e.lastSpellId = d.lastSpellId;
  if (d.stats) {
    for (let i = 0; i < STAT_KEYS.length; i++) e.stats[STAT_KEYS[i]] = d.stats[i] / STAT_SCALE[i];
  }
}

async function loadSocketIo(url) {
  if (typeof globalThis.io === 'function') return globalThis.io;
  if (typeof document === 'undefined' || typeof fetch !== 'function') throw new Error(UNREACHABLE);
  // Probe first so a static host without a game server never triggers a failing script or socket request.
  let info = null;
  try {
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = setTimeout(() => ctl && ctl.abort(), CONNECT_TIMEOUT_MS);
    const res = await fetch(url + '/healthz', { cache: 'no-store', signal: ctl ? ctl.signal : undefined });
    clearTimeout(timer);
    if (res.ok) info = await res.json();
  } catch {
    info = null;
  }
  if (!info || info.multiplayer === false) throw new Error(UNREACHABLE);
  try {
    const mod = await import('../../vendor/socket.io/socket.io.esm.min.js');
    const io = mod.io || mod.default;
    if (typeof io !== 'function') throw new Error('no io');
    return io;
  } catch {
    throw new Error(UNREACHABLE);
  }
}

export function createNetClient({ bus, settings }) {
  const view = {
    time: 0, localId: null, entities: new Map(), projectiles: new Map(), zones: new Map(), beams: new Map(),
  };
  const net = {
    view, localId: null, connected: false, inMatch: false, ping: 0, code: null, lobby: null, isHost: false, token: null,
    predictor: null,
  };
  const predictor = new Predictor(() => view.zones);
  net.predictor = predictor;
  Object.defineProperty(net, 'socket', { get: () => socket });
  const tracks = new Map();
  const clock = new ServerClock();
  const sample = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0 };
  const disp = { pos: { x: 0, y: 0, z: 0 }, vel: { x: 0, y: 0, z: 0 }, onGround: true };

  let socket = null;
  let connectPromise = null;
  let disposed = false;
  let pingTimer = null;
  let everConnected = false;
  let acc = 0;
  let sumX = 0;
  let sumZ = 0;
  let sumW = 0;
  let jumpAny = false;
  let lastInput = null;
  let castSeq = 0;
  let locked = false;
  let pendingCasts = [];
  const ackTimers = new Set();

  const emit = (type, payload) => bus.emit(type, payload);
  const status = (state, message) => emit('net:status', { state, message });

  function clearRoom() {
    net.inMatch = false;
    net.code = null;
    net.lobby = null;
    net.isHost = false;
    net.token = null;
    net.localId = null;
    view.localId = null;
    clearView();
  }

  function clearView() {
    view.entities.clear();
    view.projectiles.clear();
    view.zones.clear();
    view.beams.clear();
    tracks.clear();
    pendingCasts = [];
    predictor.reset();
    clock.reset();
    acc = 0;
    sumX = sumZ = sumW = 0;
    jumpAny = false;
    lastInput = null;
  }

  // ------------------------------------------------------------------ connection

  function connect() {
    if (disposed) return Promise.reject(new Error('Network client was disposed.'));
    if (net.connected) return Promise.resolve();
    if (connectPromise) return connectPromise;
    const url = (settings && settings.serverUrl) || (typeof location !== 'undefined' ? location.origin : '');
    status('connecting', 'Connecting to the duel server…');
    connectPromise = loadSocketIo(url).then((io) => new Promise((resolve, reject) => {
      if (disposed) {
        reject(new Error('Network client was disposed.'));
        return;
      }
      const s = io(url, {
        transports: ['websocket', 'polling'], reconnection: false, timeout: CONNECT_TIMEOUT_MS, forceNew: true,
      });
      socket = s;
      let settled = false;
      const timer = setTimeout(() => failConnect(), CONNECT_TIMEOUT_MS);
      function failConnect() {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        detachSocket();
        reject(new Error(UNREACHABLE));
      }
      s.on('connect_error', failConnect);
      s.on('connect', () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          s.off('connect_error', failConnect);
          everConnected = true;
          bindSocket(s);
          net.connected = true;
          startPing();
          status('connected', 'Connected');
          resolve();
          return;
        }
        onReconnected();
      });
    })).catch((err) => {
      if (!net.connected) status('error', UNREACHABLE);
      throw err;
    }).finally(() => {
      connectPromise = null;
    });
    return connectPromise;
  }

  function detachSocket() {
    if (!socket) return;
    const s = socket;
    socket = null;
    s.removeAllListeners();
    if (s.io) s.io.removeAllListeners();
    s.disconnect();
  }

  function bindSocket(s) {
    s.io.reconnection(true);
    s.io.reconnectionAttempts(8);
    s.io.reconnectionDelay(400);
    s.io.reconnectionDelayMax(1500);
    s.on('disconnect', (reason) => {
      net.connected = false;
      if (disposed) return;
      if (reason === 'io client disconnect') return;
      if (reason === 'io server disconnect') {
        const hadRoom = !!net.code;
        status('disconnected', 'The server closed the connection.');
        clearRoom();
        if (hadRoom) emit('net:left', { reason: 'The server closed the connection.' });
        return;
      }
      status('connecting', 'Connection lost. Reconnecting…');
    });
    s.io.on('reconnect_failed', () => {
      if (disposed) return;
      status('disconnected', 'Lost connection to the duel server.');
      const hadRoom = !!net.code;
      clearRoom();
      if (hadRoom) emit('net:left', { reason: 'Lost connection to the duel server.' });
    });
    s.on('joined', onJoined);
    s.on('lobby', onLobby);
    s.on('matchStart', onMatchStart);
    s.on('snap', onSnap);
    s.on('left', (m) => {
      const reason = (m && m.reason) || 'You left the room.';
      clearRoom();
      emit('net:left', { reason });
    });
    s.on('kicked', (m) => {
      status('disconnected', (m && m.reason) || 'You were disconnected by the server.');
    });
  }

  function onReconnected() {
    net.connected = true;
    if (!net.code || !net.token) {
      status('connected', 'Connected');
      return;
    }
    request('rejoin', { code: net.code, token: net.token }, false).then((res) => {
      if (disposed) return;
      if (res.ok) {
        status('connected', 'Back in the duel.');
      } else {
        status('disconnected', 'The game ended while you were away.');
        clearRoom();
        emit('net:left', { reason: 'The game ended while you were away.' });
      }
    });
  }

  function startPing() {
    clearInterval(pingTimer);
    pingTimer = setInterval(() => {
      if (!socket || !net.connected) return;
      const t0 = nowSec();
      socket.emit('pingc', t0, () => {
        const rtt = (nowSec() - t0) * 1000;
        net.ping = net.ping ? net.ping * 0.7 + rtt * 0.3 : rtt;
      });
    }, PING_INTERVAL_MS);
  }

  // ------------------------------------------------------------------ requests

  function request(event, payload, autoConnect = true) {
    const send = () => new Promise((resolve) => {
      if (!socket || !net.connected) {
        resolve({ ok: false, error: 'Not connected to the duel server.' });
        return;
      }
      const timer = setTimeout(() => {
        ackTimers.delete(timer);
        resolve({ ok: false, error: 'The server did not answer. Try again.' });
      }, ACK_TIMEOUT_MS);
      ackTimers.add(timer);
      socket.emit(event, payload, (res) => {
        clearTimeout(timer);
        ackTimers.delete(timer);
        resolve(res && typeof res === 'object' ? res : { ok: false, error: 'Unexpected server reply.' });
      });
    }).then((res) => {
      if (!res.ok && res.error && !disposed) emit('net:error', { message: res.error });
      return res;
    });
    if (net.connected || !autoConnect) return send();
    return connect().then(send, (err) => ({ ok: false, error: err.message }));
  }

  net.connect = connect;
  net.quickMatch = (name) => request('quick', { name: name || (settings && settings.name) });
  net.createRoom = (opts) => request('create', Object.assign({ name: settings && settings.name }, opts || {}));
  net.joinRoom = (code, name) => request('join', { code: String(code || ''), name: name || (settings && settings.name) });
  net.leaveRoom = () => {
    const had = net.code;
    if (socket && net.connected && had) socket.emit('leave', null, () => {});
    clearRoom();
    return Promise.resolve({ ok: true });
  };
  net.setReady = (ready) => request('ready', { ready: !!ready });
  net.setOption = (key, value) => request('opt', { key, value });
  net.setTeam = (team) => request('team', { team });
  net.startMatch = () => request('start', null);

  // ------------------------------------------------------------------ server messages

  function onJoined(m) {
    if (!m) return;
    net.code = m.code;
    net.localId = m.selfId;
    net.token = m.token;
  }

  function onLobby(m) {
    if (!m) return;
    net.lobby = m;
    net.code = m.code;
    net.isHost = m.hostId === m.selfId;
    if (!net.inMatch) net.localId = m.selfId;
    emit('net:lobby', m);
  }

  function onMatchStart(m) {
    if (!m) return;
    const resume = net.inMatch;
    const keepSeq = predictor.seq;
    clearView();
    if (resume) predictor.seq = keepSeq;
    else castSeq = 0;
    net.localId = m.localId;
    view.localId = m.localId;
    for (const info of m.ents) view.entities.set(info.id, makeEntity(info));
    const sync = m.sync || {};
    for (const p of sync.projectiles || []) view.projectiles.set(p.id, p);
    for (const z of sync.zones || []) view.zones.set(z.id, z);
    for (const b of sync.beams || []) view.beams.set(b.id, b);
    clock.observe(m.serverTime, nowSec());
    view.time = m.serverTime;
    locked = true;
    net.inMatch = true;
    emit('net:matchStart', { localId: m.localId });
  }

  function preScan(events) {
    // teleports must not be interpolated: drop the track before the new sample lands
    for (let i = 0; i < events.length; i++) {
      const type = events[i][0];
      const p = events[i][1];
      if (type === 'w:respawn' || type === 'w:blink') {
        const t = tracks.get(p.id);
        if (t) t.clear();
        if (p.id === net.localId) predictor.resync();
      }
    }
  }

  function onSnap(m) {
    if (!net.inMatch || !m || !Array.isArray(m.e)) return;
    const recv = nowSec();
    clock.observe(m.s, recv);
    if (m.ev) preScan(m.ev);
    const localId = net.localId;
    for (let i = 0; i < m.e.length; i++) {
      const a = m.e[i];
      const d = decodeEntity(a);
      const e = view.entities.get(d.id);
      if (!e) continue;
      applyState(e, d);
      if (d.id === localId) {
        predictor.reconcile(d, m.a || 0);
        e.alive = d.alive;
        applyLocalCasts(e, m);
      }
      let tr = tracks.get(d.id);
      if (!tr) {
        tr = new Track();
        tracks.set(d.id, tr);
      }
      tr.push(m.s, d.x, d.y, d.z, d.vx, d.vy, d.vz, d.yaw, d.pitch);
    }
    if (m.ev) {
      for (let i = 0; i < m.ev.length; i++) dispatchEvent(m.ev[i][0], m.ev[i][1]);
    }
  }

  function applyLocalCasts(e, m) {
    const ca = m.ca || 0;
    let k = 0;
    while (k < pendingCasts.length && pendingCasts[k].seq <= ca) k++;
    if (k) pendingCasts.splice(0, k);
    const c = m.c;
    if (c) for (let i = 0; i < SPELL_IDS.length && i < c.length; i++) e.cooldowns[SPELL_IDS[i]] = c[i] / 100;
    for (let i = 0; i < pendingCasts.length; i++) {
      const pc = pendingCasts[i];
      e.mana = Math.max(0, e.mana - pc.cost);
      if (pc.spellId) e.cooldowns[pc.spellId] = Math.max(e.cooldowns[pc.spellId], SPELLS[pc.spellId].cooldown);
    }
  }

  // ------------------------------------------------------------------ replica maintenance from events

  function dispatchEvent(type, p) {
    switch (type) {
      case 'w:projSpawn': {
        const sp = SPELLS[p.spellId];
        const owner = view.entities.get(p.ownerId);
        view.projectiles.set(p.id, {
          id: p.id, spellId: p.spellId, ownerId: p.ownerId, team: owner ? owner.team : 0, pos: p.pos, vel: p.vel,
          radius: (sp && sp.radius) || 0.3, age: 0, life: (sp && sp.life) || 3,
        });
        break;
      }
      case 'w:projHit': {
        if (p.kind === 'reflect') reflectProjectile(p);
        else view.projectiles.delete(p.id);
        break;
      }
      case 'w:zoneSpawn': {
        const sp = SPELLS[p.spellId];
        const wall = p.kind === 'icewall';
        const owner = view.entities.get(p.ownerId);
        view.zones.set(p.id, {
          id: p.id, kind: p.kind, spellId: p.spellId, ownerId: p.ownerId, team: owner ? owner.team : 0, pos: p.pos, yaw: p.yaw,
          radius: p.radius, width: p.width, height: p.height, thickness: wall ? (sp && sp.wallThickness) || 0.9 : 0,
          age: 0, duration: p.duration, delay: p.delay, hp: wall ? (sp && sp.wallHp) || 90 : 0, maxHp: wall ? (sp && sp.wallHp) || 90 : 0,
        });
        break;
      }
      case 'w:zoneHit': {
        const z = view.zones.get(p.id);
        if (z) z.hp -= p.amount;
        break;
      }
      case 'w:zoneEnd':
        view.zones.delete(p.id);
        break;
      case 'w:beamStart':
        view.beams.set(p.id, {
          id: p.id, spellId: p.spellId, casterId: p.casterId, targetId: p.targetId, age: 0, duration: p.duration,
        });
        break;
      case 'w:beamEnd':
        view.beams.delete(p.id);
        break;
      case 'w:damage': {
        const t = view.entities.get(p.targetId);
        if (t && p.sourceId !== null && p.sourceId !== undefined) {
          t.lastDamagerId = p.sourceId;
          t.lastDamageTime = view.time;
        }
        break;
      }
      case 'm:countdown':
        locked = p.n > 0;
        break;
      case 'm:roundStart':
        locked = false;
        break;
      default:
        break;
    }
    emit(type, p);
    if (type === 'm:matchEnd') {
      net.inMatch = false;
      emit('net:matchEnd', {});
    }
  }

  function reflectProjectile(p) {
    const pr = view.projectiles.get(p.id);
    if (!pr) return;
    const target = view.entities.get(p.targetId);
    const owner = view.entities.get(p.ownerId);
    let tx = -pr.vel.x;
    let ty = -pr.vel.y;
    let tz = -pr.vel.z;
    if (owner && owner.alive) {
      tx = owner.pos.x - p.pos.x;
      ty = owner.pos.y + 1.2 - p.pos.y;
      tz = owner.pos.z - p.pos.z;
    }
    const l = Math.hypot(tx, ty, tz) || 1;
    const sp = Math.max(Math.hypot(pr.vel.x, pr.vel.y, pr.vel.z), 10);
    pr.pos = { x: p.pos.x + p.normal.x * 0.2, y: p.pos.y + p.normal.y * 0.2, z: p.pos.z + p.normal.z * 0.2 };
    pr.vel = { x: (tx / l) * sp, y: (ty / l) * sp, z: (tz / l) * sp };
    pr.ownerId = p.targetId;
    pr.team = target ? target.team : 0;
    pr.age = 0;
  }

  // ------------------------------------------------------------------ local input / casting

  net.sendInput = (input, dt) => {
    if (!socket || !net.connected || !net.inMatch || !input) return;
    const w = Math.max(0, Math.min(0.05, dt || 0));
    lastInput = lastInput || { mx: 0, mz: 0, jump: false, yaw: 0, pitch: 0 };
    lastInput.mx = input.mx || 0;
    lastInput.mz = input.mz || 0;
    lastInput.jump = !!input.jump;
    lastInput.yaw = Number.isFinite(input.yaw) ? input.yaw : lastInput.yaw;
    lastInput.pitch = Number.isFinite(input.pitch) ? input.pitch : lastInput.pitch;
    if (w <= 0) return;
    sumX += lastInput.mx * w;
    sumZ += lastInput.mz * w;
    sumW += w;
    if (lastInput.jump) jumpAny = true;
    acc += w;
    if (acc + 1e-6 < TICK_DT) return;
    acc -= TICK_DT;
    if (acc > TICK_DT) acc = 0;
    const rec = predictor.step({
      mx: round3(sumX / sumW), mz: round3(sumZ / sumW), jump: jumpAny, yaw: lastInput.yaw, pitch: lastInput.pitch,
    });
    sumX = sumZ = sumW = 0;
    jumpAny = false;
    socket.emit('input', {
      seq: rec.seq, mx: rec.mx, mz: rec.mz, jump: rec.jump, yaw: rec.yaw, pitch: rec.pitch, dt: TICK_DT,
    });
  };

  function localEntity() {
    return net.localId ? view.entities.get(net.localId) : null;
  }

  function copyVec(v) {
    return { x: round4(v.x), y: round4(v.y), z: round4(v.z) };
  }

  net.castSpell = (spellId, aim) => {
    const e = localEntity();
    const spell = SPELLS[spellId];
    if (!socket || !net.connected || !net.inMatch || !e || !spell) return { ok: false, reason: 'unknown' };
    if (!e.alive) return { ok: false, reason: 'dead' };
    if (locked) return { ok: false, reason: 'locked' };
    if (e.cooldowns[spellId] > 0) return { ok: false, reason: 'cooldown' };
    if (e.mana < spell.manaCost) return { ok: false, reason: 'mana' };
    const seq = ++castSeq;
    const msg = { seq, spellId, t: round3(view.time - INTERP_DELAY_MS / 1000) };
    if (aim && aim.dir) {
      msg.aim = { dir: copyVec(aim.dir) };
      if (aim.origin) msg.aim.origin = copyVec(aim.origin);
    }
    socket.emit('cast', msg);
    pendingCasts.push({ seq, cost: spell.manaCost, spellId });
    e.mana -= spell.manaCost;
    e.cooldowns[spellId] = spell.cooldown;
    return { ok: true };
  };

  net.fizzle = () => {
    const e = localEntity();
    if (!socket || !net.connected || !net.inMatch || !e || !e.alive || locked) return;
    const seq = ++castSeq;
    socket.emit('fizzle', { seq });
    pendingCasts.push({ seq, cost: FIZZLE_MANA_COST, spellId: null });
    e.mana = Math.max(0, e.mana - FIZZLE_MANA_COST);
  };

  // ------------------------------------------------------------------ per-frame update

  net.update = (dt) => {
    if (disposed) return;
    const now = nowSec();
    if (clock.ready) view.time = clock.now(now);
    if (!net.inMatch) return;
    const renderT = view.time - INTERP_DELAY_MS / 1000;
    const localId = net.localId;
    view.entities.forEach((e) => {
      e.castAnim = Math.min(99, e.castAnim + dt);
      if (e.id === localId && predictor.ready) return;
      const tr = tracks.get(e.id);
      if (!tr || !tr.sample(renderT, sample)) return;
      e.pos.x = sample.x;
      e.pos.y = sample.y;
      e.pos.z = sample.z;
      e.vel.x = sample.vx;
      e.vel.y = sample.vy;
      e.vel.z = sample.vz;
      e.yaw = sample.yaw;
      e.pitch = sample.pitch;
    });
    const me = localEntity();
    if (me) {
      const keys = SPELL_IDS;
      for (let i = 0; i < keys.length; i++) {
        const cd = me.cooldowns[keys[i]];
        if (cd > 0) me.cooldowns[keys[i]] = cd > dt ? cd - dt : 0;
      }
      if (predictor.ready) {
        predictor.decay(dt);
        const partial = lastInput ? { mx: lastInput.mx, mz: lastInput.mz, jump: false, yaw: lastInput.yaw, pitch: lastInput.pitch } : null;
        predictor.display(partial ? acc : 0, partial, disp);
        me.pos.x = disp.pos.x;
        me.pos.y = disp.pos.y;
        me.pos.z = disp.pos.z;
        me.vel.x = disp.vel.x;
        me.vel.y = disp.vel.y;
        me.vel.z = disp.vel.z;
        me.onGround = disp.onGround;
      }
      if (lastInput) {
        me.yaw = lastInput.yaw;
        me.pitch = lastInput.pitch;
        me.input.mx = lastInput.mx;
        me.input.mz = lastInput.mz;
        me.input.jump = lastInput.jump;
        me.input.yaw = lastInput.yaw;
        me.input.pitch = lastInput.pitch;
      }
    }
    view.projectiles.forEach((p) => {
      const sp = SPELLS[p.spellId];
      if (sp && sp.gravity) p.vel.y -= sp.gravity * dt;
      p.pos.x += p.vel.x * dt;
      p.pos.y += p.vel.y * dt;
      p.pos.z += p.vel.z * dt;
      p.age += dt;
      if (p.age > p.life + 0.5) view.projectiles.delete(p.id);
    });
    view.zones.forEach((z) => {
      z.age += dt;
      if (z.age > z.duration + 2) view.zones.delete(z.id);
    });
    view.beams.forEach((b) => {
      b.age += dt;
      if (b.age > b.duration + 2) view.beams.delete(b.id);
    });
  };

  // ------------------------------------------------------------------ teardown

  net.disconnect = () => {
    clearInterval(pingTimer);
    pingTimer = null;
    detachSocket();
    net.connected = false;
    clearRoom();
    connectPromise = null;
    if (!disposed && everConnected) status('disconnected', 'Disconnected from the duel server.');
  };

  net.dispose = () => {
    if (disposed) return;
    net.disconnect();
    disposed = true;
    ackTimers.forEach((t) => clearTimeout(t));
    ackTimers.clear();
  };

  return net;
}
