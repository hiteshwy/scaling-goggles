// RUNE DUEL bots (isomorphic: browser + Node, no DOM / three.js).
// createBot(world, entityId, difficulty, opts?) -> { update(dt), dispose(), difficulty }
// Fair play: a bot only calls world.setInput / castSpell / canCast / fizzle, obeys mana, cooldowns, cast lock and
// frozen state, turns its view at a limited angular speed, reacts after a delay, aims with error and spends a
// "rune drawing" wind-up (moving slower) on every cast. Enemies are only perceived with line of sight inside the
// view cone (or within 8 m); otherwise only the last seen position is remembered.
// Spells are used generically through SPELLS[id].type and SPELLS[id].ai {role,minRange,maxRange,weight}, so new table
// entries with an `ai` block work without touching this file.

import { SPELLS } from './spells.js';
import { ARENA, groundHeight } from './arena.js';
import { EYE_HEIGHT, PLAYER_RADIUS, STEP_HEIGHT } from './constants.js';
import { STATIC_COLLIDERS, circleOverlaps } from './collision.js';

const PI = Math.PI;
const TAU = PI * 2;
const NEAR_SENSE = 8;       // enemies this close are noticed regardless of facing
const MEMORY_SPAN = 10;     // seconds a last-seen position stays useful
const MIN_SCORE = 0.25;
const NH = 16;              // steering headings
const COS_H = new Float64Array(NH);
const SIN_H = new Float64Array(NH);
for (let i = 0; i < NH; i++) {
  COS_H[i] = Math.cos((i / NH) * TAU);
  SIN_H[i] = Math.sin((i / NH) * TAU);
}

const STARTERS = ['fireball', 'heal', 'shield'];

// One tuning table for every difficulty. Times in seconds, angles in radians.
//  react: reaction delay          turn: max view speed (rad/s)     sigma: aim error at ~10 m
//  lead: projectile lead factor   draw/pause: rune wind-up and idle time between casts (min, max)
//  dodge/shield/mirror: probability scales for reactive play         healAt: hp fraction that triggers a heal
//  strafe: fraction of time juking   speed: movement scale          fizzle: chance a rune attempt fizzles
//  cover: uses cover   jump: jumps per second   edge: island-edge margin   band: preferred range (min, max)
//  reserve: mana kept back for defence   noise: decision randomness   idle: chance to skip a decision
//  fov: half view cone   perceive: sensing interval
const TUNING = {
  tutorial: {
    spells: STARTERS, react: 1.1, turn: 1.5, sigma: 0.08, lead: 0, draw: [1.0, 1.7], pause: [1.2, 2.8],
    dodge: 0, shield: 0.05, mirror: 0, healAt: 0.2, strafe: 0.15, speed: 0.5, fizzle: 0.1, cover: 0, jump: 0,
    edge: 3.5, band: [9, 17], reserve: 0, noise: 0.5, idle: 0.3, fov: 1.2, perceive: 0.2,
  },
  easy: {
    spells: STARTERS, react: 0.6, turn: 2.6, sigma: 0.1, lead: 0, draw: [0.8, 1.3], pause: [0.6, 1.4],
    dodge: 0, shield: 0.2, mirror: 0, healAt: 0.3, strafe: 0.45, speed: 0.75, fizzle: 0.12, cover: 0, jump: 0.02,
    edge: 3.5, band: [8, 16], reserve: 0, noise: 0.5, idle: 0.1, fov: 1.3, perceive: 0.15,
  },
  medium: {
    spells: STARTERS.concat(['lightning', 'icewall', 'blink']), react: 0.32, turn: 5.5, sigma: 0.05, lead: 0.6,
    draw: [0.45, 0.8], pause: [0.12, 0.45], dodge: 0.35, shield: 0.55, mirror: 0, healAt: 0.4, strafe: 0.8,
    speed: 0.95, fizzle: 0.04, cover: 0.5, jump: 0.06, edge: 3.5, band: [7, 15], reserve: 6, noise: 0.35,
    idle: 0.03, fov: 1.5, perceive: 0.1,
  },
  hard: {
    spells: null, react: 0.2, turn: 9, sigma: 0.022, lead: 1, draw: [0.3, 0.5], pause: [0.04, 0.22],
    dodge: 0.8, shield: 0.9, mirror: 0.8, healAt: 0.45, strafe: 1, speed: 1, fizzle: 0.01, cover: 1, jump: 0.1,
    edge: 4.5, band: [6, 14], reserve: 22, noise: 0.25, idle: 0, fov: 1.7, perceive: 0.06,
  },
};

const TYPE_ROLE = {
  projectile: 'attack', hitscan: 'attack', beam: 'attack', nova: 'attack', meteor: 'attack',
  heal: 'heal', shield: 'defend', mirror: 'defend', blink: 'mobility', wall: 'control', cone: 'control',
};

function clamp(v, a, b) {
  return v < a ? a : v > b ? b : v;
}

function wrap(a) {
  while (a > PI) a -= TAU;
  while (a < -PI) a += TAU;
  return a;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function rng() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashString(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

function isTall(c) {
  return c.y1 - c.y0 >= 1.9 && c.y0 < 0.5;
}

function colRadius(c) {
  return c.type === 0 ? c.r : Math.max(c.hw, c.hd);
}

function stairsApproach(x, z) {
  const st = ARENA.stairs;
  return Math.abs(x - st.x) <= st.halfWidth && z <= st.zTop + 4.2 && z >= st.zTop - 0.3;
}

function onDais(x, z) {
  const d = ARENA.dais;
  return Math.hypot(x - d.x, z - d.z) < d.r - 0.2;
}

class Bot {
  constructor(world, id, difficulty, opts) {
    this.w = world;
    this.id = id;
    this.difficulty = TUNING[difficulty] ? difficulty : 'medium';
    this.cfg = TUNING[this.difficulty];
    const o = opts || {};
    const seed = Number.isFinite(o.seed) ? o.seed : hashString(String(id) + this.difficulty);
    this.rng = mulberry32(seed);
    this.aggr = clamp(Number.isFinite(o.aggression) ? o.aggression : 1, 0.2, 3);
    this.sp = this._buildSpells(o.allowedSpells);
    this.disposed = false;
    this.lastError = undefined;
    this.t = 0;
    this.needReset = true;
    this.yaw = 0;
    this.pitch = 0;
    this.wYaw = 0;
    this.wPitch = 0;
    this.inp = { mx: 0, mz: 0, jump: false, yaw: 0, pitch: 0 };
    this.aim = { origin: null, dir: { x: 0, y: 0, z: -1 } };
    this.pt = { x: 0, y: 0, z: 0 };
    this._dirHint = 0;
    this.nx = 0;
    this.nz = 0;
    this.mem = new Map();
    this.stamp = 0;
    this.projSeen = new Map();
    this.threat = { on: false, id: 0, ttc: 0, dmin: 0, dx: 0, dz: 0, px: 0, pz: 0, since: 0, aoe: 0 };
    this.meteor = { on: false, x: 0, z: 0, r: 0, remain: 0 };
    this.target = null;
    this.draw = { on: false, sp: null, t: 0, dur: 0, extra: 0, errY: 0, errP: 0, tol: 0.05, blinkYaw: 0, tgt: null, aim: 0 };
    this._resetState(0);
  }

  _buildSpells(allowed) {
    const c = this.cfg;
    let ids = c.spells || Object.keys(SPELLS);
    if (Array.isArray(allowed)) {
      const inter = ids.filter((s) => allowed.indexOf(s) >= 0);
      ids = inter.length ? inter : allowed.filter((s) => SPELLS[s]);
    }
    const out = [];
    for (let i = 0; i < ids.length; i++) {
      const s = SPELLS[ids[i]];
      if (!s) continue;
      const ai = s.ai || {};
      out.push({
        id: s.id, s, type: s.type, role: ai.role || TYPE_ROLE[s.type] || 'attack',
        min: Number.isFinite(ai.minRange) ? ai.minRange : 0, max: Number.isFinite(ai.maxRange) ? ai.maxRange : 30,
        weight: Number.isFinite(ai.weight) ? ai.weight : 0.7, cost: s.manaCost || 0,
        mult: s.starter ? 0.85 : 1.2,
      });
    }
    return out;
  }

  _resetState(now) {
    this.mem.clear();
    this.projSeen.clear();
    this.target = null;
    this.draw.on = false;
    this.threat.on = false;
    this.meteor.on = false;
    this.nextPerceive = now;
    this.nextThink = now + this.cfg.react * (0.6 + this.rng() * 0.6);
    this.pauseUntil = now + this.cfg.react * (0.8 + this.rng() * 0.6);
    this.mode = 'patrol';
    this.modeUntil = 0;
    this.coverCool = 0;
    this.strafeDir = this.rng() < 0.5 ? -1 : 1;
    this.strafeOn = true;
    this.strafeUntil = now + 0.5;
    this.dodgeUntil = 0;
    this.dodgeDirX = 0;
    this.dodgeDirZ = 0;
    this.closeMode = false;
    this.closeUntil = 0;
    this.wpX = 0;
    this.wpZ = 0;
    this.wpUntil = 0;
    this.coverOn = false;
    this.coverX = 0;
    this.coverZ = 0;
    this.coverCheck = 0;
    this.nextSteer = now;
    this.gx = 0;
    this.gz = 0;
    this.gSpeed = 0;
    this.hx = 0;
    this.hz = 0;
    this.mvx = 0;
    this.mvz = 0;
    this.stuckT = now + 0.6;
    this.stuckX = 0;
    this.stuckZ = 0;
    this.stuckUntil = 0;
    this.stuckSide = 1;
    this.jumpUntil = 0;
    this.lastHp = -1;
    this.lastHitT = -99;
    this.scanPhase = this.rng() * TAU;
  }

  rand(a, b) {
    return a + (b - a) * this.rng();
  }

  gauss() {
    return (this.rng() + this.rng() + this.rng() - 1.5) * 1.1547;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    const e = this.w.entities.get(this.id);
    if (e) this._send(0, 0, false);
  }

  _send(mx, mz, jump) {
    const i = this.inp;
    i.mx = mx;
    i.mz = mz;
    i.jump = jump;
    i.yaw = this.yaw;
    i.pitch = this.pitch;
    this.w.setInput(this.id, i);
  }

  update(dt) {
    if (this.disposed) return;
    try {
      this._update(dt);
    } catch (err) {
      this.lastError = err;
      this.draw.on = false;
      this._send(0, 0, false);
    }
  }

  _update(dtIn) {
    const w = this.w;
    const e = w.entities.get(this.id);
    if (!e) return;
    const dt = clamp(Number.isFinite(dtIn) ? dtIn : 0, 0, 0.25);
    if (!e.alive || e.frozen || w.castLock) {
      this.needReset = true;
      this.yaw = e.yaw;
      this.pitch = e.pitch;
      this._send(0, 0, false);
      return;
    }
    if (this.needReset) {
      this.needReset = false;
      this._resetState(this.t);
      this.yaw = e.yaw;
      this.pitch = e.pitch;
      this.wYaw = this.yaw;
      this.wPitch = 0;
    }
    if (dt <= 0) return;
    this.t += dt;
    const t = this.t;
    if (this.lastHp < 0) this.lastHp = e.hp;
    if (e.hp < this.lastHp - 0.4) {
      this.lastHitT = t;
      if (this.rng() < 0.5) this.strafeUntil = t;
    }
    this.lastHp = e.hp;

    if (t >= this.nextPerceive) {
      this.nextPerceive = t + this.cfg.perceive;
      this._perceive(e);
    }
    if (t >= this.nextThink) {
      this.nextThink = t + this.cfg.react * (0.8 + this.rng() * 0.45);
      this._think(e);
    }
    if (this.draw.on) this._updateDraw(e, dt);
    this._plan(e);
    if (t >= this.nextSteer) {
      this.nextSteer = t + 0.05;
      this._steerTick(e);
    }
    this._turn(dt);
    this._emit(e, dt);
  }

  // ------------------------------------------------------------ perception

  _hostile(me, o) {
    if (o.id === me.id) return false;
    if (me.team === 0 || o.team === 0) return true;
    return o.team !== me.team || !!this.w.rules.friendlyFire;
  }

  _inView(me, x, z, half) {
    const dx = x - me.pos.x;
    const dz = z - me.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < NEAR_SENSE) return true;
    return Math.abs(wrap(Math.atan2(-dx, -dz) - this.yaw)) < half;
  }

  _perceive(e) {
    const w = this.w;
    const t = this.t;
    const c = this.cfg;
    const stamp = ++this.stamp;
    for (const o of w.entities.values()) {
      if (o.kind !== 'wizard' || !o.alive || !this._hostile(e, o)) continue;
      let m = this.mem.get(o.id);
      if (!m) {
        m = {
          id: o.id, x: o.pos.x, y: o.pos.y, z: o.pos.z, vx: 0, vz: 0, hp: o.hp, maxHp: o.maxHp, vis: false,
          visSince: t, seenAt: -99, stamp: 0, shield: false, mirror: false, healing: false, slowed: false,
          castAge: 99, spellId: null,
        };
        this.mem.set(o.id, m);
      }
      m.stamp = stamp;
      const d = Math.hypot(o.pos.x - e.pos.x, o.pos.z - e.pos.z);
      const sees = d < NEAR_SENSE ? w.lineOfSight(this.id, o.id) || d < 4 : this._inView(e, o.pos.x, o.pos.z, c.fov) &&
        w.lineOfSight(this.id, o.id);
      if (sees) {
        const dtSeen = t - m.seenAt;
        if (dtSeen < 0.6 && dtSeen > 1e-3) {
          m.vx += ((o.pos.x - m.x) / dtSeen - m.vx) * 0.55;
          m.vz += ((o.pos.z - m.z) / dtSeen - m.vz) * 0.55;
        } else {
          m.vx = 0;
          m.vz = 0;
        }
        if (!m.vis) m.visSince = t;
        m.vis = true;
        m.seenAt = t;
        m.x = o.pos.x;
        m.y = o.pos.y;
        m.z = o.pos.z;
        m.hp = o.hp;
        m.maxHp = o.maxHp;
        m.shield = o.shieldHp > 0 || o.shieldTime > 0;
        m.mirror = o.mirrorTime > 0;
        m.healing = o.healTime > 0;
        m.slowed = o.slowTime > 0.2;
        m.castAge = o.castAnim;
        m.spellId = o.lastSpellId;
      } else {
        m.vis = false;
      }
    }
    for (const m of this.mem.values()) {
      if (m.stamp !== stamp || (!m.vis && t - m.seenAt > MEMORY_SPAN)) this.mem.delete(m.id);
    }
    this._pickTarget(e);
    this._perceiveThreats(e);
  }

  _pickTarget(e) {
    let best = null;
    let bestS = Infinity;
    for (const m of this.mem.values()) {
      let s = Math.hypot(m.x - e.pos.x, m.z - e.pos.z) + m.hp * 0.08 + (m.vis ? 0 : 14);
      if (this.target && this.target.id === m.id) s -= 4;
      if (s < bestS) {
        bestS = s;
        best = m;
      }
    }
    this.target = best;
  }

  _perceiveThreats(e) {
    const w = this.w;
    const t = this.t;
    const th = this.threat;
    th.on = false;
    const cx = e.pos.x;
    const cy = e.pos.y + 1.0;
    const cz = e.pos.z;
    let bestT = 2.0;
    for (const p of w.projectiles.values()) {
      const owner = w.entities.get(p.ownerId);
      if (owner && !this._hostile(e, owner)) continue;
      if (!owner && p.ownerId === this.id) continue;
      if (!this._inView(e, p.pos.x, p.pos.z, this.cfg.fov + 0.3)) {
        continue;
      }
      if (!this.projSeen.has(p.id)) this.projSeen.set(p.id, t);
      const rx = cx - p.pos.x;
      const ry = cy - p.pos.y;
      const rz = cz - p.pos.z;
      const vv = p.vel.x * p.vel.x + p.vel.y * p.vel.y + p.vel.z * p.vel.z;
      if (vv < 1e-6) continue;
      const tca = (rx * p.vel.x + ry * p.vel.y + rz * p.vel.z) / vv;
      if (tca <= 0 || tca >= bestT) continue;
      const mx = rx - p.vel.x * tca;
      const my = ry - p.vel.y * tca;
      const mz = rz - p.vel.z * tca;
      const dmin = Math.hypot(mx, my, mz);
      const sp = SPELLS[p.spellId];
      const aoe = sp && sp.aoe ? sp.aoe : 0;
      if (dmin > Math.max(1.1, aoe * 0.5)) continue;
      bestT = tca;
      const hl = Math.hypot(p.vel.x, p.vel.z) || 1;
      th.on = true;
      th.id = p.id;
      th.ttc = tca;
      th.dmin = dmin;
      th.dx = p.vel.x / hl;
      th.dz = p.vel.z / hl;
      th.px = p.pos.x;
      th.pz = p.pos.z;
      th.since = this.projSeen.get(p.id);
      th.aoe = aoe;
    }
    if (this.projSeen.size > 24) {
      for (const id of this.projSeen.keys()) {
        if (!w.projectiles.has(id)) this.projSeen.delete(id);
      }
    }
    const mt = this.meteor;
    mt.on = false;
    for (const z of w.zones.values()) {
      if (z.kind !== 'meteor' || z.age >= z.delay) continue;
      const owner = w.entities.get(z.ownerId);
      if (owner && !this._hostile(e, owner)) continue;
      const d = Math.hypot(z.pos.x - e.pos.x, z.pos.z - e.pos.z);
      if (d < z.radius + 1.0) {
        mt.on = true;
        mt.x = z.pos.x;
        mt.z = z.pos.z;
        mt.r = z.radius;
        mt.remain = z.delay - z.age;
      }
    }
  }

  // ------------------------------------------------------------ decisions

  _think(e) {
    const t = this.t;
    const c = this.cfg;
    const tg = this.target;
    const hpF = e.hp / e.maxHp;
    const manaF = e.mana / e.maxMana;
    if (t >= this.closeUntil) {
      this.closeUntil = t + this.rand(4, 9);
      this.closeMode = c.cover > 0.4 && this.rng() < 0.35 * this.aggr;
    }
    // mode: cover when hurt, out of mana or recovering; otherwise fight / hunt / patrol
    if (c.cover > 0 && t >= this.modeUntil) {
      const want = (hpF < 0.35 || manaF < 0.15) && tg && t >= this.coverCool && this.rng() < c.cover;
      if (want && this._findCover(e)) {
        this.mode = 'cover';
        this.modeUntil = t + this.rand(1.5, 3);
        this.coverCool = this.modeUntil + 5;
      } else if (this.mode === 'cover') {
        this.mode = 'fight';
      }
    }
    if (this.mode === 'cover' && t < this.modeUntil && !(hpF > 0.5 && manaF > 0.35)) {
      // stay
    } else if (tg && tg.vis) {
      this.mode = 'fight';
    } else if (tg) {
      this.mode = 'hunt';
    } else {
      this.mode = 'patrol';
    }
    if (this.threat.on) this._maybeDodge(e);
    if (!this.draw.on && t >= this.pauseUntil && !(c.idle > 0 && this.rng() < c.idle)) this._decide(e);
  }

  _maybeDodge(e) {
    const c = this.cfg;
    const th = this.threat;
    const t = this.t;
    if (c.dodge <= 0 || t - th.since < c.react * 0.8 || th.ttc < 0.1 || t < this.dodgeUntil) return;
    if (this.rng() > c.dodge) return;
    // sidestep perpendicular to the shot toward the side with more room
    const px = -th.dz;
    const pz = th.dx;
    let side = (e.pos.x - th.px) * px + (e.pos.z - th.pz) * pz >= 0 ? 1 : -1;
    if (th.dmin < 0.5 && this.rng() < 0.5) side = -side;
    const fa = this._free(e, px * side, pz * side, 3);
    const fb = this._free(e, -px * side, -pz * side, 3);
    if (fb > fa + 0.9) side = -side;
    this.dodgeDirX = px * side;
    this.dodgeDirZ = pz * side;
    this.dodgeUntil = t + Math.min(0.6, th.ttc + 0.2);
    if (c.jump > 0 && e.onGround && this.rng() < 0.25) this.jumpUntil = t + 0.05;
  }

  _ready(e, sp) {
    const w = this.w;
    if (!w.rules.noCooldowns && e.cooldowns[sp.id] > 0.05) return false;
    if (!w.rules.infiniteMana && e.mana < sp.cost) return false;
    return true;
  }

  _decide(e) {
    const t = this.t;
    const c = this.cfg;
    const tg = this.target;
    const tvis = !!(tg && tg.vis && t - tg.visSince >= c.react * 0.7);
    const hpF = e.hp / e.maxHp;
    let best = null;
    let bestS = MIN_SCORE;
    let bestDir = 0;
    for (let i = 0; i < this.sp.length; i++) {
      const sp = this.sp[i];
      if (!this._ready(e, sp)) continue;
      this._dirHint = 0;
      let s = this._score(e, sp, tg, tvis, hpF);
      if (s <= 0) continue;
      s *= 1 + (this.rng() - 0.5) * c.noise;
      if (s > bestS) {
        bestS = s;
        best = sp;
        bestDir = this._dirHint;
      }
    }
    if (best) this._startDraw(e, best, tg, bestDir);
  }

  _score(e, sp, tg, tvis, hpF) {
    const c = this.cfg;
    const th = this.threat;
    const t = this.t;
    const w = this.w;
    const s = sp.s;
    const dist = tg ? Math.hypot(tg.x - e.pos.x, tg.z - e.pos.z) : 999;
    const drawEst = (c.draw[0] + c.draw[1]) * 0.5 * sp.mult;
    const threatLive = th.on && t - th.since >= c.react * 0.8;
    const underFire = t - this.lastHitT < 1.2 || (threatLive && th.ttc < 1.0);
    const reserve = hpF < 0.65 ? c.reserve : c.reserve * 0.35;
    const attackOk = e.mana - sp.cost >= reserve || w.rules.infiniteMana;

    switch (sp.type) {
      case 'heal': {
        if (e.healTime > 0.3 || hpF > 0.9) return 0;
        const calm = !tg || !tg.vis;
        if (hpF < c.healAt) return (underFire && hpF > 0.2 ? 1.1 : 1.9) + (0.5 - hpF);
        if (c.cover > 0.4 && calm && hpF < 0.7 && e.mana > 60) return 1.3;
        return 0;
      }
      case 'shield':
      case 'mirror': {
        if (e.shieldHp > 0 || e.shieldTime > 0 || e.mirrorTime > 0) return 0;
        const isMirror = sp.type === 'mirror';
        const k = isMirror ? c.mirror : c.shield;
        if (k <= 0) return 0;
        if (threatLive && th.ttc > drawEst * 0.75 + 0.05) {
          return (isMirror ? 2.0 : 1.7) * k;
        }
        if (!threatLive && tvis && hpF < 0.5 && !isMirror && dist < 30) return 0.9 * k;
        const es = tg && SPELLS[tg.spellId];
        if (es && es.type === 'projectile' && tg.vis && tg.castAge < 0.35 && dist < 26 && c.react <= 0.35 &&
          this.rng() < 0.2) {
          return (isMirror ? 1.4 : 1.2) * k;
        }
        return 0;
      }
      case 'blink':
        return this._scoreBlink(e, sp, tg, tvis, hpF, dist, drawEst, threatLive);
      case 'wall': {
        if (!tvis || dist < 6 || dist > 30) return 0;
        if (hpF < 0.5 || (e.mana < 30 && underFire)) return 0.65 * (1.1 - hpF);
        return 0;
      }
      case 'cone':
        return this._scoreCone(e, sp, tg, tvis, hpF, dist, drawEst, threatLive);
      default:
        break;
    }
    if (sp.role === 'heal') return hpF < c.healAt ? 1.5 : 0;
    if (sp.role === 'defend') return threatLive && th.ttc > drawEst + 0.1 ? 1.2 * c.shield : 0;
    if (sp.role === 'mobility') return this._scoreBlink(e, sp, tg, tvis, hpF, dist, drawEst, threatLive);
    // attack and generic control spells need a visible target in range
    if (!tvis || dist < sp.min || dist > sp.max) return 0;
    if (!attackOk) return 0;
    let v = sp.weight * this.aggr ** 0.5;
    switch (sp.type) {
      case 'projectile':
        if (dist > 30) v *= 0.6;
        if (tg.mirror) v *= 0.05;
        else if (tg.shield) v *= 0.6;
        return v;
      case 'hitscan':
        if (tg.mirror) return 0.05;
        if (tg.hp <= (s.damage || 0)) v *= 1.5;
        return v * (e.mana > 45 || tg.hp < 40 ? 1 : 0.5);
      case 'meteor': {
        const spd = Math.hypot(tg.vx, tg.vz);
        let k = spd < 1.2 ? 1.1 : c.lead >= 1 ? 0.45 : 0.2;
        if (tg.healing) k += 0.4;
        if (tg.slowed) k += 0.8;
        return v * k;
      }
      case 'beam':
        if (tg.mirror) return 0.05;
        return v * (hpF < 0.7 ? 1.5 : 0.9);
      case 'nova': {
        let n = 0;
        const r = (s.aoe || 7) - 0.8;
        for (const m of this.mem.values()) {
          if (m.vis && Math.hypot(m.x - e.pos.x, m.z - e.pos.z) < r) n++;
        }
        return n ? v * (1.3 + 0.3 * (n - 1)) : 0;
      }
      default:
        return v * 0.7;
    }
  }

  _scoreBlink(e, sp, tg, tvis, hpF, dist, drawEst, threatLive) {
    const c = this.cfg;
    const th = this.threat;
    const mt = this.meteor;
    if (c.dodge <= 0 && c.cover <= 0) return 0;
    if (mt.on && mt.remain > drawEst + 0.12) {
      this._dirHint = this._blinkDir(e, e.pos.x - mt.x, e.pos.z - mt.z, sp.s.range || 10);
      return 2.5;
    }
    if (tg && tg.vis && hpF < 0.3 && dist < 8 && c.cover > 0) {
      this._dirHint = this._blinkDir(e, e.pos.x - tg.x, e.pos.z - tg.z, sp.s.range || 10);
      return 1.1;
    }
    if (threatLive && c.dodge >= 0.7 && th.ttc > drawEst + 0.12 && e.mana > 55 && this.rng() < 0.3) {
      this._dirHint = this._blinkDir(e, -th.dz, th.dx, sp.s.range || 10);
      return 0.6;
    }
    return 0;
  }

  _scoreCone(e, sp, tg, tvis, hpF, dist, drawEst, threatLive) {
    const c = this.cfg;
    const th = this.threat;
    if (!tvis || dist > Math.min(sp.max, sp.s.range || 10)) return 0;
    if (c.dodge >= 0.7 && threatLive && th.ttc > drawEst + 0.2 && Math.hypot(th.px - e.pos.x, th.pz - e.pos.z) < 14 &&
      th.ttc < 1.3) {
      return 1.5;
    }
    // knock the enemy toward the edge or lava
    const dx = tg.x - e.pos.x;
    const dz = tg.z - e.pos.z;
    const hl = Math.hypot(dx, dz) || 1;
    const k = 3.5;
    const fx = tg.x + (dx / hl) * k;
    const fz = tg.z + (dz / hl) * k;
    if (Math.hypot(fx, fz) > ARENA.radius - 0.5) return 1.7;
    for (let i = 0; i < ARENA.lava.length; i++) {
      const l = ARENA.lava[i];
      if (Math.hypot(fx - l.x, fz - l.z) < l.r + 0.6) return 1.7;
    }
    if (dist < 4 && hpF < 0.4) return 0.9;
    return sp.role === 'attack' ? sp.weight * 0.5 : 0.1;
  }

  // Scores 8 headings by free landing distance and alignment with the wanted direction; returns the best yaw.
  _blinkDir(e, wantX, wantZ, range) {
    const wl = Math.hypot(wantX, wantZ) || 1;
    const wx = wantX / wl;
    const wz = wantZ / wl;
    let best = 0;
    let bestS = -Infinity;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU;
      const hx = -Math.sin(a);
      const hz = -Math.cos(a);
      const f = this._free(e, hx, hz, range, 0.5);
      const s = f * 0.25 + (hx * wx + hz * wz) * 2.2;
      if (f >= 4 && s > bestS) {
        bestS = s;
        best = a;
      }
    }
    return bestS === -Infinity ? e.yaw : best;
  }

  // ------------------------------------------------------------ casting

  _startDraw(e, sp, tg, dirHint) {
    const c = this.cfg;
    const d = this.draw;
    d.on = true;
    d.sp = sp;
    d.t = 0;
    d.dur = this.rand(c.draw[0], c.draw[1]) * sp.mult;
    d.extra = 0;
    d.tgt = tg;
    d.blinkYaw = dirHint;
    // aim kind: 0 none, 1 point at target (with lead), 2 ground point, 3 fixed yaw (blink), 4 horizontal toward target
    switch (sp.type) {
      case 'heal':
      case 'shield':
      case 'mirror':
      case 'nova':
        d.aim = 0;
        break;
      case 'blink':
        d.aim = 3;
        break;
      case 'meteor':
        d.aim = 2;
        break;
      case 'wall':
        d.aim = 4;
        break;
      default:
        d.aim = tg ? 1 : 0;
        break;
    }
    let sigma = c.sigma;
    let tol = 0.06;
    if (tg) {
      const dist = Math.hypot(tg.x - e.pos.x, tg.z - e.pos.z);
      const spd = Math.hypot(tg.vx, tg.vz);
      sigma *= (0.6 + dist / 18) * (1 + spd / 10);
      tol = Math.max(0.035, Math.min(0.25, 1.1 / Math.max(dist, 4) * 0.45));
    }
    if (sp.type === 'cone' || sp.type === 'wall') tol = 0.25;
    if (sp.type === 'meteor') tol = 0.12;
    if (sp.type === 'blink') {
      sigma = 0;
      tol = 0.2;
    }
    d.errY = this.gauss() * sigma;
    d.errP = this.gauss() * sigma;
    d.tol = tol + sigma * 0.6;
  }

  _updateDraw(e, dt) {
    const d = this.draw;
    d.t += dt;
    if (d.aim === 1 || d.aim === 2 || d.aim === 4) {
      if (!d.tgt || !this.mem.has(d.tgt.id)) {
        d.on = false;
        return;
      }
    }
    if (d.t < d.dur) return;
    const sp = d.sp;
    const w = this.w;
    // aimed spells wait (briefly) until the view has settled on the aim point
    if (d.aim !== 0 && d.extra < 0.5) {
      const ey = Math.abs(wrap(this.wYaw - this.yaw));
      const ep = Math.abs(this.wPitch - this.pitch);
      if (ey > d.tol || ep > d.tol) {
        d.extra += dt;
        return;
      }
    }
    d.on = false;
    this.pauseUntil = this.t + this.rand(this.cfg.pause[0], this.cfg.pause[1]);
    if (this.rng() < this.cfg.fizzle) {
      w.fizzle(this.id);
      return;
    }
    if (!w.canCast(this.id, sp.id).ok || !this._stillUseful(e, sp)) return;
    const cp = Math.cos(this.pitch);
    const dir = this.aim.dir;
    dir.x = -Math.sin(this.yaw) * cp;
    dir.y = Math.sin(this.pitch);
    dir.z = -Math.cos(this.yaw) * cp;
    w.castSpell(this.id, sp.id, this.aim);
  }

  _stillUseful(e, sp) {
    if (sp.type === 'heal') return e.hp < e.maxHp - 6;
    if (sp.type === 'shield' || sp.type === 'mirror') return !(e.shieldHp > 0 || e.shieldTime > 0 || e.mirrorTime > 0);
    return true;
  }

  // ------------------------------------------------------------ view and movement planning

  _plan(e) {
    const t = this.t;
    const d = this.draw;
    const tg = this.target;
    let wy = this.wYaw;
    let wp = 0;
    let have = false;
    if (d.on && d.aim === 3) {
      wy = d.blinkYaw;
      have = true;
    } else if (d.on && d.aim !== 0 && d.tgt && this.mem.has(d.tgt.id)) {
      this._aimPoint(e, d, this.pt);
      have = true;
    } else if (tg && tg.vis) {
      this.pt.x = tg.x;
      this.pt.y = tg.y + 1.1;
      this.pt.z = tg.z;
      have = true;
    }
    if (have && !(d.on && d.aim === 3)) {
      const dx = this.pt.x - e.pos.x;
      const dz = this.pt.z - e.pos.z;
      const dy = this.pt.y - (e.pos.y + EYE_HEIGHT);
      wy = Math.atan2(-dx, -dz);
      wp = Math.atan2(dy, Math.hypot(dx, dz));
      if (d.on && d.aim !== 0) {
        wy += d.errY;
        wp += d.errP;
      }
    } else if (!have) {
      // no target in sight: look where we are going, scanning side to side
      const sp = Math.hypot(this.mvx, this.mvz);
      if (sp > 0.2) wy = Math.atan2(-this.mvx, -this.mvz) + Math.sin(t * 1.3 + this.scanPhase) * 0.45;
      else if (tg) wy = Math.atan2(-(tg.x - e.pos.x), -(tg.z - e.pos.z));
      wp = 0;
    }
    this.wYaw = wy;
    this.wPitch = clamp(wp, -1.2, 1.2);
  }

  _aimPoint(e, d, out) {
    const tg = d.tgt;
    const c = this.cfg;
    const s = d.sp.s;
    const fresh = this.t - tg.seenAt < 0.4;
    let x = tg.x;
    let z = tg.z;
    let y = tg.y + 1.1;
    if (d.aim === 1) {
      if (s.speed && c.lead > 0 && fresh) {
        let tt = Math.hypot(x - e.pos.x, z - e.pos.z) / s.speed;
        for (let k = 0; k < 2; k++) {
          x = tg.x + tg.vx * tt * c.lead;
          z = tg.z + tg.vz * tt * c.lead;
          tt = Math.hypot(x - e.pos.x, z - e.pos.z) / s.speed;
        }
      }
    } else if (d.aim === 2) {
      const delay = s.delay || 1.4;
      const k = fresh ? c.lead * (c.lead >= 1 ? 0.7 : 0.5) : 0;
      x = tg.x + tg.vx * delay * k;
      z = tg.z + tg.vz * delay * k;
      const r = Math.hypot(x, z);
      if (r > ARENA.radius - 1) {
        x *= (ARENA.radius - 1) / r;
        z *= (ARENA.radius - 1) / r;
      }
      const gh = groundHeight(x, z);
      y = Number.isFinite(gh) ? gh : 0;
    } else if (d.aim === 4) {
      y = e.pos.y + EYE_HEIGHT;
    }
    out.x = x;
    out.y = y;
    out.z = z;
  }

  _turn(dt) {
    const c = this.cfg;
    const maxStep = c.turn * dt;
    const gain = Math.min(1, 20 * dt);
    this.yaw = wrap(this.yaw + clamp(wrap(this.wYaw - this.yaw) * gain, -maxStep, maxStep));
    this.pitch += clamp((this.wPitch - this.pitch) * gain, -maxStep, maxStep);
  }

  _emit(e, dt) {
    const c = this.cfg;
    const t = this.t;
    let mag = c.speed * clamp(this.gSpeed, 0, 1);
    if (this.draw.on) mag *= 0.5;
    let mx = 0;
    let mz = 0;
    if (mag > 0.02) {
      const sy = Math.sin(this.yaw);
      const cy = Math.cos(this.yaw);
      mx = (this.mvx * cy - this.mvz * sy) * mag;
      mz = (-this.mvx * sy - this.mvz * cy) * mag;
    }
    let jump = false;
    if (e.onGround && !this.draw.on) {
      if (t < this.jumpUntil) jump = true;
      else if (c.jump > 0 && this.mode === 'fight' && this.rng() < c.jump * dt) jump = true;
    }
    this._send(mx, mz, jump);
  }

  // ------------------------------------------------------------ steering

  _steerTick(e) {
    const t = this.t;
    const c = this.cfg;
    const tg = this.target;
    const px = e.pos.x;
    const pz = e.pos.z;
    let gx = 0;
    let gz = 0;
    let sp = 0;

    // stuck detection: wanted to move but barely did
    if (t >= this.stuckT) {
      const moved = Math.hypot(px - this.stuckX, pz - this.stuckZ);
      if (this.gSpeed > 0.4 && moved < 0.3 && t >= this.stuckUntil) {
        this.stuckUntil = t + 0.7;
        this.stuckSide = this.rng() < 0.5 ? -1 : 1;
        if (e.onGround) this.jumpUntil = t + 0.05;
      }
      this.stuckX = px;
      this.stuckZ = pz;
      this.stuckT = t + 0.6;
    }

    if (t < this.dodgeUntil) {
      gx = this.dodgeDirX;
      gz = this.dodgeDirZ;
      sp = 1;
    } else if (this.mode === 'fight' && tg) {
      const dx = tg.x - px;
      const dz = tg.z - pz;
      const dist = Math.hypot(dx, dz) || 1;
      const ux = dx / dist;
      const uz = dz / dist;
      let lo = c.band[0];
      let hi = c.band[1];
      if (this.closeMode) {
        lo = 3.5;
        hi = 8;
      }
      if (e.hp < e.maxHp * 0.35 && c.cover > 0) {
        lo = 14;
        hi = 22;
      } else if (c.cover > 0 && tg.hp < tg.maxHp * 0.4 && e.hp > e.maxHp * 0.5) {
        lo = 4.5;
        hi = 9;
      }
      const sh = (1 / this.aggr) ** 0.5;
      lo *= sh;
      hi *= sh;
      if (t >= this.strafeUntil) {
        this.strafeUntil = t + this.rand(0.5, 1.5);
        this.strafeDir = -this.strafeDir;
        this.strafeOn = this.rng() < c.strafe;
      }
      let radial = 0;
      if (dist > hi) radial = Math.min(1, (dist - hi) / 4 + 0.4);
      else if (dist < lo) radial = -Math.min(1, (lo - dist) / 3 + 0.4);
      const tang = this.strafeOn ? this.strafeDir : 0;
      gx = ux * radial - uz * tang * 0.8;
      gz = uz * radial + ux * tang * 0.8;
      sp = Math.min(1, Math.hypot(gx, gz));
      if (sp > 0.05) {
        const g = Math.hypot(gx, gz);
        gx /= g;
        gz /= g;
      }
      if (this.coverOn) this.coverOn = false;
    } else if (this.mode === 'cover' && this.coverOn) {
      const dx = this.coverX - px;
      const dz = this.coverZ - pz;
      const d = Math.hypot(dx, dz);
      if (d > 0.7) {
        gx = dx / d;
        gz = dz / d;
        sp = 1;
      }
    } else if (this.mode === 'hunt' && tg) {
      const dx = tg.x - px;
      const dz = tg.z - pz;
      const d = Math.hypot(dx, dz);
      if (d < 2.5) {
        this.target = null;
        this.mem.delete(tg.id);
      } else {
        this._nav(e, tg.x, tg.z);
        gx = this.nx - px;
        gz = this.nz - pz;
        const g = Math.hypot(gx, gz) || 1;
        gx /= g;
        gz /= g;
        sp = 1;
      }
    } else {
      if (t >= this.wpUntil || Math.hypot(this.wpX - px, this.wpZ - pz) < 2.2) {
        const a = this.rng() * TAU;
        const r = this.rand(4, 16);
        this.wpX = Math.cos(a) * r;
        this.wpZ = Math.sin(a) * r;
        this.wpUntil = t + this.rand(5, 9);
      }
      this._nav(e, this.wpX, this.wpZ);
      gx = this.nx - px;
      gz = this.nz - pz;
      const g = Math.hypot(gx, gz) || 1;
      gx /= g;
      gz /= g;
      sp = 0.8;
    }

    // keep clear of the island rim
    const r = Math.hypot(px, pz);
    const rim = ARENA.radius - c.edge;
    if (r > rim) {
      const k = clamp((r - rim) / 2.5, 0.3, 1.5);
      gx += (-px / r) * k;
      gz += (-pz / r) * k;
      const g = Math.hypot(gx, gz) || 1;
      gx /= g;
      gz /= g;
      sp = Math.max(sp, 0.7);
    }

    if (t < this.stuckUntil && sp > 0.05) {
      const sx = -gz * this.stuckSide;
      const sz = gx * this.stuckSide;
      gx = sx;
      gz = sz;
      sp = 1;
    }
    this.gSpeed = sp;
    if (sp > 0.05) this._pickHeading(e, gx, gz, t < this.dodgeUntil ? 2.2 : 3);
    else {
      this.mvx = 0;
      this.mvz = 0;
    }
  }

  // waypoint toward (gx,gz); routes via the stairs when the goal is on the dais
  _nav(e, gx, gz) {
    this.nx = gx;
    this.nz = gz;
    if (onDais(gx, gz) && !onDais(e.pos.x, e.pos.z) && e.pos.y < 0.5) {
      const st = ARENA.stairs;
      if (stairsApproach(e.pos.x, e.pos.z) && e.pos.z < st.zTop + 4.2) {
        this.nx = st.x;
        this.nz = st.zTop - 1.5;
      } else {
        this.nx = st.x;
        this.nz = st.zTop + 4.6;
      }
    }
  }

  // clear distance along a heading (metres, up to maxD), considering colliders, ice walls, edge, lava and ledges
  _free(e, hx, hz, maxD, step) {
    const st = step || 0.6;
    const x0 = e.pos.x;
    const z0 = e.pos.z;
    const y = e.pos.y;
    const margin = this.cfg.edge * 0.5 + 0.8;
    const R = ARENA.radius - Math.max(1.2, margin);
    const rad = PLAYER_RADIUS + 0.25;
    const outward = x0 * hx + z0 * hz > 0;
    const walls = this.w.wallCols;
    let d = st;
    for (; d <= maxD + 1e-6; d += st) {
      const x = x0 + hx * d;
      const z = z0 + hz * d;
      if (outward && x * x + z * z > R * R) return d - st;
      const gh = groundHeight(x, z);
      if (!(gh <= y + STEP_HEIGHT)) return d - st;
      if (gh < y - 1.5) return d - st;
      for (let i = 0; i < ARENA.lava.length; i++) {
        const l = ARENA.lava[i];
        const lr = l.r + 1.1;
        const ldx = x - l.x;
        const ldz = z - l.z;
        if (ldx * ldx + ldz * ldz < lr * lr) return d - st;
      }
      for (let i = 0; i < STATIC_COLLIDERS.length; i++) {
        const cc = STATIC_COLLIDERS[i];
        if (cc.y1 > y + 0.05 && cc.y0 < y + 1.7 && circleOverlaps(cc, x, z, rad)) return d - st;
      }
      for (let i = 0; i < walls.length; i++) {
        const cc = walls[i];
        if (cc.y1 > y + 0.05 && cc.y0 < y + 1.7 && circleOverlaps(cc, x, z, rad)) return d - st;
      }
    }
    return maxD;
  }

  _pickHeading(e, gx, gz, probe) {
    const gl = Math.hypot(gx, gz) || 1;
    gx /= gl;
    gz /= gl;
    const fg = this._free(e, gx, gz, probe);
    if (fg >= probe) {
      this.mvx = gx;
      this.mvz = gz;
      return;
    }
    let bs = -Infinity;
    let bx = gx;
    let bz = gz;
    for (let i = 0; i < NH; i++) {
      const hx = COS_H[i];
      const hz = SIN_H[i];
      const f = this._free(e, hx, hz, probe);
      if (f < 0.55) continue;
      const s = (hx * gx + hz * gz) + f * 0.3 + (hx * this.mvx + hz * this.mvz) * 0.2;
      if (s > bs) {
        bs = s;
        bx = hx;
        bz = hz;
      }
    }
    if (bs === -Infinity) {
      // boxed in: back off from the goal
      bx = -gx;
      bz = -gz;
      this.gSpeed = Math.min(this.gSpeed, 0.4);
    }
    this.mvx = bx;
    this.mvz = bz;
  }

  // hiding spot behind a tall collider, on the side away from the target
  _findCover(e) {
    const tg = this.target;
    if (!tg) return false;
    let best = Infinity;
    let found = false;
    for (let i = 0; i < STATIC_COLLIDERS.length; i++) {
      const c = STATIC_COLLIDERS[i];
      if (!isTall(c)) continue;
      const dx = c.x - tg.x;
      const dz = c.z - tg.z;
      const dl = Math.hypot(dx, dz) || 1;
      const off = colRadius(c) + 1.0;
      const sx = c.x + (dx / dl) * off;
      const sz = c.z + (dz / dl) * off;
      if (Math.hypot(sx, sz) > ARENA.radius - 4) continue;
      let bad = false;
      for (let k = 0; k < ARENA.lava.length; k++) {
        const l = ARENA.lava[k];
        if (Math.hypot(sx - l.x, sz - l.z) < l.r + 1.5) bad = true;
      }
      if (bad) continue;
      const cost = Math.hypot(sx - e.pos.x, sz - e.pos.z) + (dl < 5 ? 8 : 0);
      if (cost < best && cost < 20) {
        best = cost;
        this.coverX = sx;
        this.coverZ = sz;
        found = true;
      }
    }
    this.coverOn = found;
    return found;
  }
}

export function createBot(world, entityId, difficulty, opts) {
  const bot = new Bot(world, entityId, difficulty, opts);
  return {
    difficulty: bot.difficulty,
    get lastError() {
      return bot.lastError;
    },
    get mode() {
      return bot.mode;
    },
    update(dt) {
      bot.update(dt);
    },
    dispose() {
      bot.dispose();
    },
  };
}
