// Server-side room: lobby state, participants, and the authoritative World + Match for one game (DOM-free, Node).

import { World } from '../shared/world.js';
import { Match } from '../shared/match.js';
import { ARENA } from '../shared/arena.js';
import { createBot } from '../shared/ai.js';
import { SPELL_IDS } from '../shared/spells.js';
import {
  TICK_DT, MAX_PLAYERS, ROUNDS_TO_WIN, WIZARD_COLORS, BOT_NAMES, TEAM_NONE, TEAM_A, TEAM_B,
} from '../shared/constants.js';
import { LIMITS, quantise, encodeEntity, r3 } from './protocol.js';
import { InputQueue, STEP, SKIP, saveMotion, restoreMotion } from './inputqueue.js';
import { sanitizeName } from './validate.js';

const MIN_FILL = 4;
const MODES = ['ffa', 'teams'];
const DIFFICULTIES = ['easy', 'medium', 'hard'];

export const DEFAULT_ROOM_OPTIONS = { mode: 'ffa', botFill: true, botDifficulty: 'medium' };

export class Room {
  /** ctx: { code, isPublic, timing:{graceMs,countdown,timeLimit,roundsToWin}, nextPlayerId(), token(), onEmpty(room), stats } */
  constructor(ctx, options) {
    this.ctx = ctx;
    this.code = ctx.code;
    this.isPublic = !!ctx.isPublic;
    this.createdAt = Date.now();
    this.mode = options.mode;
    this.botFill = options.botFill;
    this.botDifficulty = options.botDifficulty;
    this.players = new Map();
    this.bots = [];
    this.botSeq = 0;
    this.hostId = null;
    this.state = 'lobby';
    this.world = null;
    this.match = null;
    this.controllers = [];
    this.events = [];
    this.knocked = new Set();
    this.tickNo = 0;
    this.ended = false;
    this.destroyed = false;
  }

  // ------------------------------------------------------------------ roster

  get humanCount() {
    return this.players.size;
  }

  /** Quick Match only pairs into lobbies that have not started. */
  get open() {
    return this.state === 'lobby' && this.canJoin();
  }

  canJoin() {
    if (this.destroyed) return false;
    // bots are re-planned in the lobby; a running match keeps its bots, so they hold their seats
    const seats = this.state === 'match' ? this.players.size + this.bots.length : this.players.size;
    return seats < MAX_PLAYERS;
  }

  _usedColors() {
    const used = new Set();
    this.players.forEach((p) => used.add(p.color));
    for (const b of this.bots) used.add(b.color);
    return used;
  }

  _freeColor() {
    const used = this._usedColors();
    return WIZARD_COLORS.find((c) => !used.has(c)) || WIZARD_COLORS[0];
  }

  _usedNames() {
    const used = new Set();
    this.players.forEach((p) => used.add(p.name.toLowerCase()));
    for (const b of this.bots) used.add(b.name.toLowerCase());
    return used;
  }

  _uniqueName(name) {
    const used = this._usedNames();
    if (!used.has(name.toLowerCase())) return name;
    for (let i = 2; i < 100; i++) {
      const suffix = ' ' + i;
      const cand = name.slice(0, LIMITS.nameLength - suffix.length) + suffix;
      if (!used.has(cand.toLowerCase())) return cand;
    }
    return name;
  }

  _teamCounts() {
    const c = { [TEAM_A]: 0, [TEAM_B]: 0 };
    this.players.forEach((p) => {
      if (p.team) c[p.team]++;
    });
    return c;
  }

  addPlayer(socket, rawName) {
    const id = this.ctx.nextPlayerId();
    const p = {
      id,
      name: this._uniqueName(sanitizeName(rawName, 'Wizard')),
      color: null,
      team: TEAM_NONE,
      ready: false,
      socket,
      token: this.ctx.token(),
      connected: true,
      inMatch: false,
      iq: new InputQueue(),
      casts: [],
      castAck: 0,
      graceTimer: null,
      motion: { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, onGround: true },
      stepMode: STEP,
    };
    if (this.mode === 'teams') {
      const c = this._teamCounts();
      p.team = c[TEAM_A] <= c[TEAM_B] ? TEAM_A : TEAM_B;
    }
    this.players.set(id, p);
    if (!this.hostId) this.hostId = id;
    this._planBots();
    p.color = this._freeColor();
    this._broadcastLobby();
    return p;
  }

  removePlayer(p) {
    if (!this.players.has(p.id)) return;
    clearTimeout(p.graceTimer);
    p.graceTimer = null;
    this.players.delete(p.id);
    if (this.world && p.inMatch) this.world.removeEntity(p.id);
    if (p.socket) {
      p.socket.leave(this.channel);
      p.socket.data.room = null;
      p.socket.data.player = null;
      p.socket = null;
    }
    p.connected = false;
    if (this.players.size === 0) {
      this.destroy();
      return;
    }
    this._ensureHost();
    if (this.state === 'lobby') this._planBots();
    this._broadcastLobby();
  }

  /** Socket dropped: lobby members leave at once; match participants are held frozen for the grace period. */
  disconnectPlayer(p) {
    if (!this.players.has(p.id)) return;
    if (p.socket) {
      p.socket.data.room = null;
      p.socket.data.player = null;
      p.socket = null;
    }
    p.connected = false;
    if (this.state !== 'match' || !p.inMatch) {
      this.removePlayer(p);
      return;
    }
    p.iq.clear();
    p.casts.length = 0;
    p.graceTimer = setTimeout(() => this.removePlayer(p), this.ctx.timing.graceMs);
    this._ensureHost();
  }

  reconnectPlayer(p, socket) {
    clearTimeout(p.graceTimer);
    p.graceTimer = null;
    const old = p.socket;
    if (old && old !== socket) {
      // a half-dead connection the server has not noticed yet: the resume token proves ownership
      old.data.room = null;
      old.data.player = null;
      old.leave(this.channel);
      old.disconnect(true);
    }
    p.socket = socket;
    p.connected = true;
    p.iq.clear();
    socket.data.room = this;
    socket.data.player = p;
    socket.join(this.channel);
    this._ensureHost();
    socket.emit('joined', { code: this.code, selfId: p.id, token: p.token });
    if (this.state === 'match' && p.inMatch) socket.emit('matchStart', this._matchStart(p));
    else socket.emit('lobby', this.lobbyView(p));
  }

  attach(p, socket) {
    p.socket = socket;
    socket.data.room = this;
    socket.data.player = p;
    socket.join(this.channel);
    socket.emit('joined', { code: this.code, selfId: p.id, token: p.token });
    socket.emit('lobby', this.lobbyView(p));
  }

  get channel() {
    return 'room:' + this.code;
  }

  _ensureHost() {
    const cur = this.players.get(this.hostId);
    if (cur && cur.connected) return;
    let next = null;
    this.players.forEach((p) => {
      if (!next && p.connected) next = p;
    });
    if (!next) this.players.forEach((p) => {
      if (!next) next = p;
    });
    this.hostId = next ? next.id : null;
    if (next) next.ready = true;
  }

  // ------------------------------------------------------------------ lobby

  _planBots() {
    if (this.state !== 'lobby') return;
    const humans = this.players.size;
    const room = Math.max(0, MAX_PLAYERS - humans);
    const want = { [TEAM_NONE]: 0, [TEAM_A]: 0, [TEAM_B]: 0 };
    if (this.botFill) {
      if (this.mode === 'teams') {
        const c = this._teamCounts();
        const per = Math.min(MAX_PLAYERS / 2, Math.max(c[TEAM_A], c[TEAM_B], MIN_FILL / 2));
        want[TEAM_A] = Math.max(0, per - c[TEAM_A]);
        want[TEAM_B] = Math.max(0, per - c[TEAM_B]);
        while (want[TEAM_A] + want[TEAM_B] > room) {
          if (want[TEAM_A] >= want[TEAM_B]) want[TEAM_A]--;
          else want[TEAM_B]--;
        }
      } else {
        want[TEAM_NONE] = Math.min(room, Math.max(0, MIN_FILL - humans));
      }
    }
    const keep = [];
    const count = { [TEAM_NONE]: 0, [TEAM_A]: 0, [TEAM_B]: 0 };
    for (const b of this.bots) {
      if (b.team in want && count[b.team] < want[b.team]) {
        count[b.team]++;
        keep.push(b);
      }
    }
    this.bots = keep;
    for (const team of [TEAM_NONE, TEAM_A, TEAM_B]) {
      while (count[team] < want[team]) {
        count[team]++;
        this.bots.push({
          id: 'b' + ++this.botSeq, name: this._botName(), color: this._freeColor(), team, isBot: true,
        });
      }
    }
  }

  _botName() {
    const used = this._usedNames();
    const free = BOT_NAMES.filter((n) => !used.has(n.toLowerCase()));
    if (free.length) return free[Math.floor(Math.random() * free.length)];
    return this._uniqueName(BOT_NAMES[this.botSeq % BOT_NAMES.length]);
  }

  setReady(p, ready) {
    if (this.state !== 'lobby') return { ok: false, error: 'A match is already running.' };
    p.ready = p.id === this.hostId ? true : !!ready;
    this._broadcastLobby();
    return { ok: true };
  }

  setOption(p, key, value) {
    if (p.id !== this.hostId) return { ok: false, error: 'Only the host can change the rules.' };
    if (this.state !== 'lobby') return { ok: false, error: 'A match is already running.' };
    if (key === 'mode') {
      if (!MODES.includes(value)) return { ok: false, error: 'Unknown mode.' };
      if (value !== this.mode) {
        this.mode = value;
        this.bots = [];
        let n = 0;
        this.players.forEach((q) => {
          q.team = value === 'teams' ? (n++ % 2 === 0 ? TEAM_A : TEAM_B) : TEAM_NONE;
        });
      }
    } else if (key === 'botFill') {
      this.botFill = !!value;
    } else if (key === 'botDifficulty') {
      if (!DIFFICULTIES.includes(value)) return { ok: false, error: 'Unknown difficulty.' };
      this.botDifficulty = value;
    } else {
      return { ok: false, error: 'Unknown option.' };
    }
    this._planBots();
    this._broadcastLobby();
    return { ok: true };
  }

  setTeam(p, team) {
    if (this.state !== 'lobby' || this.mode !== 'teams') return { ok: false, error: 'Teams are not active.' };
    if (team !== TEAM_A && team !== TEAM_B) return { ok: false, error: 'Unknown team.' };
    if (p.team === team) return { ok: true };
    if (this._teamCounts()[team] >= MAX_PLAYERS / 2) return { ok: false, error: 'That team is full.' };
    p.team = team;
    this._planBots();
    this._broadcastLobby();
    return { ok: true };
  }

  _participants() {
    const list = [];
    this.players.forEach((p) => {
      if (p.connected) list.push(p);
    });
    return list.concat(this.bots);
  }

  startCheck() {
    const parts = this._participants();
    if (parts.length < 2) return 'Need at least two wizards: invite a friend or turn on bot fill.';
    let waiting = null;
    this.players.forEach((p) => {
      if (!p.ready && p.id !== this.hostId && p.connected) waiting = p;
    });
    if (waiting) return 'Waiting for ' + waiting.name + ' to ready up.';
    if (this.mode === 'teams') {
      const t = { [TEAM_A]: 0, [TEAM_B]: 0 };
      parts.forEach((q) => {
        if (q.team) t[q.team]++;
      });
      if (!t[TEAM_A] || !t[TEAM_B]) return 'Both teams need at least one wizard.';
    }
    return null;
  }

  lobbyView(forPlayer) {
    const players = [];
    this.players.forEach((p) => {
      players.push({
        id: p.id, name: p.name, ready: p.id === this.hostId ? true : p.ready, team: p.team, isBot: false,
        color: p.color, connected: p.connected, waiting: this.state === 'match' && !p.inMatch,
      });
    });
    for (const b of this.bots) {
      players.push({
        id: b.id, name: b.name, ready: true, team: b.team, isBot: true, color: b.color, connected: true, waiting: false,
      });
    }
    return {
      code: this.code,
      hostId: this.hostId,
      selfId: forPlayer ? forPlayer.id : null,
      mode: this.mode,
      botFill: this.botFill,
      botDifficulty: this.botDifficulty,
      inMatch: this.state === 'match',
      canStart: this.state === 'lobby' && !this.startCheck(),
      players,
    };
  }

  _broadcastLobby() {
    this.players.forEach((p) => {
      if (!p.socket || !p.connected) return;
      if (this.state === 'match' && p.inMatch) return;
      p.socket.emit('lobby', this.lobbyView(p));
    });
  }

  // ------------------------------------------------------------------ match

  startMatch(p) {
    if (p.id !== this.hostId) return { ok: false, error: 'Only the host can start the match.' };
    if (this.state !== 'lobby') return { ok: false, error: 'A match is already running.' };
    const err = this.startCheck();
    if (err) return { ok: false, error: err };

    const parts = this._participants();
    const mode = this.mode === 'ffa' && parts.length === 2 ? 'duel' : this.mode;
    const push = (type, payload) => {
      this.events.push([type, quantise(payload)]);
      if (type === 'm:matchEnd') this.ended = true;
    };
    const world = new World({ emit: push, rules: { teams: mode === 'teams' } });
    world.onEvent((type, payload) => {
      if (type === 'w:knockback') this.knocked.add(payload.targetId);
    });
    this.world = world;
    this.events = [];
    this.ended = false;
    this.tickNo = 0;
    parts.forEach((q, i) => {
      const sp = mode === 'duel' ? ARENA.duelSpawns[i % 2] : ARENA.spawns[i % ARENA.spawns.length];
      world.addEntity({
        id: q.id, name: q.name, kind: 'wizard', isBot: !!q.isBot, team: mode === 'teams' ? q.team : TEAM_NONE,
        color: q.color, pos: { x: sp.x, y: 0, z: sp.z }, yaw: sp.yaw,
      });
    });
    const t = this.ctx.timing;
    this.match = new Match({
      world, emit: push, mode, roundsToWin: t.roundsToWin || ROUNDS_TO_WIN, countdown: t.countdown, timeLimit: t.timeLimit,
    });
    this.controllers = [];
    for (const b of this.bots) this.controllers.push(createBot(world, b.id, this.botDifficulty));
    this.state = 'match';
    this.players.forEach((q) => {
      q.inMatch = q.connected;
      q.ready = false;
      q.iq = new InputQueue();
      q.casts.length = 0;
      q.castAck = 0;
    });
    this.players.forEach((q) => {
      if (q.inMatch && q.socket) q.socket.emit('matchStart', this._matchStart(q));
    });
    this.match.start();
    return { ok: true };
  }

  _matchStart(p) {
    const w = this.world;
    const ents = [];
    w.entities.forEach((e) => {
      ents.push({
        id: e.id, name: e.name, kind: e.kind, isBot: e.isBot, team: e.team, color: e.color, maxHp: e.maxHp, maxMana: e.maxMana,
      });
    });
    const sync = { projectiles: [], zones: [], beams: [] };
    w.projectiles.forEach((q) => sync.projectiles.push(quantise({
      id: q.id, spellId: q.spellId, ownerId: q.ownerId, team: q.team, pos: q.pos, vel: q.vel, radius: q.radius, age: q.age, life: q.life,
    })));
    w.zones.forEach((z) => sync.zones.push(quantise({
      id: z.id, kind: z.kind, spellId: z.spellId, ownerId: z.ownerId, team: z.team, pos: z.pos, yaw: z.yaw, radius: z.radius,
      width: z.width, height: z.height, thickness: z.thickness, age: z.age, duration: z.duration, delay: z.delay, hp: z.hp, maxHp: z.maxHp,
    })));
    w.beams.forEach((b) => sync.beams.push(quantise({
      id: b.id, spellId: b.spellId, casterId: b.casterId, targetId: b.targetId, age: b.age, duration: b.duration,
    })));
    return {
      localId: p.id,
      mode: this.match.mode,
      teams: this.mode === 'teams',
      serverTime: r3(w.time),
      round: this.match.round,
      ents,
      sync,
    };
  }

  queueCast(p, rec) {
    if (p.casts.length >= LIMITS.maxQueuedCasts) p.casts.shift();
    p.casts.push(rec);
  }

  tick() {
    if (this.state !== 'match' || this.destroyed) return;
    const world = this.world;
    this.knocked.clear();
    this.tickNo++;
    const skipped = [];
    this.players.forEach((p) => {
      if (!p.inMatch) return;
      const e = world.entities.get(p.id);
      if (!e) return;
      if (!p.connected) {
        e.frozen = true;
        world.setInput(e.id, { mx: 0, mz: 0, jump: false, yaw: e.input.yaw, pitch: e.input.pitch });
        return;
      }
      p.stepMode = p.iq.begin(world, e);
      if (p.stepMode === SKIP) {
        saveMotion(e, p.motion);
        skipped.push(p);
      }
    });
    for (let i = 0; i < this.controllers.length; i++) this.controllers[i].update(TICK_DT);
    world.step(TICK_DT);
    for (let i = 0; i < skipped.length; i++) {
      const p = skipped[i];
      const e = world.entities.get(p.id);
      if (e) restoreMotion(e, p.motion, this.knocked.has(p.id));
    }
    this.match.update(TICK_DT);
    this.players.forEach((p) => {
      if (p.inMatch && p.casts.length) this._runCasts(p);
    });
    this._sendSnapshots();
    this.events.length = 0;
    if (this.ended) this._endMatch();
  }

  _runCasts(p) {
    const world = this.world;
    const q = p.casts;
    for (let i = 0; i < q.length; i++) {
      const c = q[i];
      p.castAck = c.seq;
      if (c.fizzle) {
        if (!world.castLock) world.fizzle(p.id);
        continue;
      }
      let rewindMs = 0;
      if (c.t !== null) rewindMs = Math.max(0, Math.min(LIMITS.maxRewindMs, (world.time - c.t) * 1000));
      world.castSpell(p.id, c.spellId, c.aim, { rewindMs });
    }
    q.length = 0;
  }

  _sendSnapshots() {
    const world = this.world;
    const withStats = this.tickNo % 10 === 0;
    const ents = [];
    world.entities.forEach((e) => {
      const pl = this.players.get(e.id);
      ents.push(encodeEntity(e, !!pl && !pl.connected, withStats));
    });
    const st = this.ctx.stats;
    const base = { k: this.tickNo, s: r3(world.time), e: ents };
    if (this.events.length) base.ev = this.events;
    let sampled = false;
    this.players.forEach((p) => {
      if (!p.inMatch || !p.connected || !p.socket) return;
      const me = world.entities.get(p.id);
      const cd = [];
      if (me) for (let i = 0; i < SPELL_IDS.length; i++) cd.push(Math.round(me.cooldowns[SPELL_IDS[i]] * 100));
      const msg = Object.assign({ a: p.iq.ack, ca: p.castAck, c: cd }, base);
      p.socket.emit('snap', msg);
      if (!sampled) {
        sampled = true;
        const bytes = JSON.stringify(msg).length;
        st.snapBytesSum += bytes;
        st.snapCount++;
        if (bytes > st.snapBytesMax) st.snapBytesMax = bytes;
      }
    });
  }

  _endMatch() {
    for (let i = 0; i < this.controllers.length; i++) this.controllers[i].dispose();
    this.controllers = [];
    this.match.dispose();
    this.match = null;
    this.world = null;
    this.state = 'lobby';
    this.ended = false;
    const gone = [];
    this.players.forEach((p) => {
      p.inMatch = false;
      p.ready = false;
      p.casts.length = 0;
      if (!p.connected) gone.push(p);
    });
    gone.forEach((p) => this.removePlayer(p));
    if (this.destroyed) return;
    this._planBots();
    this._broadcastLobby();
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    for (let i = 0; i < this.controllers.length; i++) this.controllers[i].dispose();
    this.controllers = [];
    if (this.match) this.match.dispose();
    this.players.forEach((p) => {
      clearTimeout(p.graceTimer);
      if (p.socket) {
        p.socket.emit('left', { reason: 'The room was closed.' });
        p.socket.leave(this.channel);
        p.socket.data.room = null;
        p.socket.data.player = null;
      }
    });
    this.players.clear();
    this.world = null;
    this.match = null;
    this.ctx.onEmpty(this);
  }
}
