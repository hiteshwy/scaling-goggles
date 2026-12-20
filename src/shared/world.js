// RUNE DUEL authoritative simulation (isomorphic: browser at 60 Hz, Node server at 30 Hz).
// Everything spell-related is driven by the SPELLS table `type`; a new table entry with an existing type just works.
// Choices not fixed by the contract:
//  - world.castLock (set by Match during countdowns) makes canCast return reason 'locked'.
//  - world.onEvent(fn) -> off: extra in-process listener (Match uses it for deaths); the constructor `emit` still fires.
//  - Entities never respawn by themselves; Match / tutorial / training call world.respawn.
//  - Dots, lava and falls bypass shields; instant damage is absorbed by Aegis, the excess passes through.
//  - Dummies default to noRegen = true. Ice walls are boxes: width along local x, thickness along local z, yaw = caster yaw.
//  - Event/aim position payloads are fresh objects; internal scratch objects are reused so step() does not allocate.

import { SPELLS, SPELL_IDS } from './spells.js';
import { ARENA, groundHeight, isOnIsland, lavaAt } from './arena.js';
import {
  PLAYER_RADIUS, PLAYER_HEIGHT, EYE_HEIGHT, MAX_HP, MAX_MANA, MANA_REGEN, FIZZLE_MANA_COST, KILL_Y, KILL_CREDIT_TIME,
  STAFF_OFFSET, TEAM_NONE, STEP_HEIGHT,
} from './constants.js';
import { stepMovement } from './movement.js';
import {
  STATIC_COLLIDERS, ENTITY_RADIUS, rayVsCollider, rayVsGround, rayVsVCylinder, circleOverlaps, zoneToCollider,
} from './collision.js';

export const SIM_VERSION = 1;

const HIST_LEN = 40;
const MAX_SUBSTEP = 1 / 30 + 1e-6;
const DOT_TICK = 0.5;
const HEAL_TICK = 0.25;
const LAVA_TICK = 0.25;
const BEAM_TICK = 0.2;
const MAX_REWIND = 0.5;
const MAX_REFLECTS = 4;
const AIM_ORIGIN_SLACK = 2.5;
const FAR = 120;

const P = (x, y, z) => ({ x, y, z });
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const num = (v, d) => (Number.isFinite(v) ? v : d);

export class World {
  constructor(opts = {}) {
    this._emit = typeof opts.emit === 'function' ? opts.emit : null;
    this.rules = Object.assign({ infiniteMana: false, noCooldowns: false, friendlyFire: false, teams: false }, opts.rules || {});
    this.time = 0;
    this.localId = null;
    this.castLock = false;
    this.entities = new Map();
    this.projectiles = new Map();
    this.zones = new Map();
    this.beams = new Map();
    this.wallCols = [];
    this._entList = [];
    this._projList = [];
    this._zoneList = [];
    this._beamList = [];
    this._listeners = [];
    this._nextId = 1;
    // scratch
    this._hit = { t: 0, nx: 0, ny: 0, nz: 0 };
    this._ray = this._newRay();
    this._ray2 = this._newRay();
    this._tip = { x: 0, y: 0, z: 0 };
    this._rw = { x: 0, y: 0, z: 0 };
    this._absorbed = 0;
  }

  _newRay() {
    return {
      hit: false, dist: 0, x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, kind: 'none', entityId: null, zoneId: null,
    };
  }

  emit(type, payload) {
    if (this._emit) this._emit(type, payload);
    for (let i = 0; i < this._listeners.length; i++) this._listeners[i](type, payload);
  }

  onEvent(fn) {
    this._listeners.push(fn);
    return () => {
      const i = this._listeners.indexOf(fn);
      if (i >= 0) this._listeners.splice(i, 1);
    };
  }

  // ---------------------------------------------------------------- entities

  addEntity(o = {}) {
    let id = o.id;
    if (id === undefined || id === null) id = 'e' + this._nextId++;
    if (this.entities.has(id)) this.removeEntity(id);
    const kind = o.kind === 'dummy' ? 'dummy' : 'wizard';
    const pos = o.pos || { x: 0, y: 0, z: 0 };
    const maxHp = num(o.maxHp, MAX_HP);
    const maxMana = num(o.maxMana, MAX_MANA);
    const yaw = num(o.yaw, 0);
    const cooldowns = {};
    for (let i = 0; i < SPELL_IDS.length; i++) cooldowns[SPELL_IDS[i]] = 0;
    const gh = groundHeight(pos.x, pos.z);
    const e = {
      id,
      name: o.name || String(id),
      kind,
      isBot: !!o.isBot,
      team: o.team | 0,
      color: o.color || '#3f5bd8',
      pos: { x: num(pos.x, 0), y: num(pos.y, Number.isFinite(gh) ? gh : 0), z: num(pos.z, 0) },
      vel: { x: 0, y: 0, z: 0 },
      yaw,
      pitch: 0,
      onGround: true,
      alive: true,
      hp: maxHp,
      maxHp,
      mana: maxMana,
      maxMana,
      cooldowns,
      shieldHp: 0,
      shieldTime: 0,
      mirrorTime: 0,
      healTime: 0,
      healRate: 0,
      burnTime: 0,
      burnDps: 0,
      poisonTime: 0,
      poisonDps: 0,
      slowTime: 0,
      slowFactor: 1,
      castAnim: 99,
      lastSpellId: null,
      lastDamagerId: null,
      lastDamageTime: -999,
      damageMult: 1,
      damageTakenMult: 1,
      invulnerable: false,
      frozen: false,
      noRegen: kind === 'dummy',
      stats: { casts: 0, hits: 0, damageDealt: 0, damageTaken: 0, kills: 0, deaths: 0, healed: 0, fizzles: 0 },
      input: { mx: 0, mz: 0, jump: false, yaw, pitch: 0 },
      _burnSrc: null, _burnSpell: null, _burnAcc: 0,
      _poisonSrc: null, _poisonSpell: null, _poisonAcc: 0,
      _healSrc: null, _healAcc: 0, _healPend: 0,
      _lavaAcc: 0, _lastDmgSpell: null,
      _hist: new Float64Array(HIST_LEN * 4), _histHead: 0, _histCount: 0,
    };
    if (o.damageMult !== undefined) e.damageMult = num(o.damageMult, 1);
    if (o.damageTakenMult !== undefined) e.damageTakenMult = num(o.damageTakenMult, 1);
    if (o.invulnerable !== undefined) e.invulnerable = !!o.invulnerable;
    if (o.frozen !== undefined) e.frozen = !!o.frozen;
    if (o.noRegen !== undefined) e.noRegen = !!o.noRegen;
    this.entities.set(id, e);
    this._entList.push(e);
    this._recordOne(e);
    return e;
  }

  removeEntity(id) {
    const e = this.entities.get(id);
    if (!e) return;
    for (let i = this._beamList.length - 1; i >= 0; i--) {
      const b = this._beamList[i];
      if (b.casterId === id || b.targetId === id) this._endBeam(b);
    }
    this.entities.delete(id);
    const i = this._entList.indexOf(e);
    if (i >= 0) this._entList.splice(i, 1);
  }

  setInput(id, inp) {
    const e = this.entities.get(id);
    if (!e || !inp) return;
    const t = e.input;
    t.mx = clamp(num(inp.mx, 0), -1, 1);
    t.mz = clamp(num(inp.mz, 0), -1, 1);
    t.jump = !!inp.jump;
    if (Number.isFinite(inp.yaw)) t.yaw = inp.yaw;
    if (Number.isFinite(inp.pitch)) t.pitch = inp.pitch;
  }

  respawn(id, at) {
    const e = this.entities.get(id);
    if (!e) return;
    const p = at || ARENA.spawns[0];
    e.pos.x = num(p.x, 0);
    e.pos.z = num(p.z, 0);
    const gh = groundHeight(e.pos.x, e.pos.z);
    e.pos.y = Number.isFinite(p.y) ? p.y : Number.isFinite(gh) ? gh : 0;
    e.vel.x = 0;
    e.vel.y = 0;
    e.vel.z = 0;
    if (Number.isFinite(p.yaw)) e.yaw = p.yaw;
    e.pitch = 0;
    e.input.yaw = e.yaw;
    e.input.pitch = 0;
    e.input.mx = 0;
    e.input.mz = 0;
    e.input.jump = false;
    e.onGround = true;
    e.alive = true;
    e.hp = e.maxHp;
    e.mana = e.maxMana;
    for (let i = 0; i < SPELL_IDS.length; i++) e.cooldowns[SPELL_IDS[i]] = 0;
    this._clearStatuses(e);
    e.castAnim = 99;
    e.lastDamagerId = null;
    e.lastDamageTime = -999;
    e._lastDmgSpell = null;
    e._lavaAcc = 0;
    e._histCount = 0;
    for (let i = this._beamList.length - 1; i >= 0; i--) {
      const b = this._beamList[i];
      if (b.casterId === id || b.targetId === id) this._endBeam(b);
    }
    this._recordOne(e);
    this.emit('w:respawn', { id, pos: P(e.pos.x, e.pos.y, e.pos.z) });
  }

  clearTransient() {
    for (let i = this._beamList.length - 1; i >= 0; i--) this._endBeam(this._beamList[i]);
    for (let i = this._zoneList.length - 1; i >= 0; i--) this._removeZone(this._zoneList[i], 'expire');
    this.projectiles.clear();
    this._projList.length = 0;
  }

  _clearStatuses(e) {
    if (e.burnTime > 0) this.emit('w:status', { targetId: e.id, status: 'burn', on: false });
    if (e.poisonTime > 0) this.emit('w:status', { targetId: e.id, status: 'poison', on: false });
    if (e.slowTime > 0) this.emit('w:status', { targetId: e.id, status: 'slow', on: false });
    if (e.shieldHp > 0 || e.shieldTime > 0) this.emit('w:shield', { targetId: e.id, kind: 'shield', on: false });
    if (e.mirrorTime > 0) this.emit('w:shield', { targetId: e.id, kind: 'mirror', on: false });
    e.burnTime = 0;
    e.burnDps = 0;
    e.poisonTime = 0;
    e.poisonDps = 0;
    e.slowTime = 0;
    e.slowFactor = 1;
    e.shieldHp = 0;
    e.shieldTime = 0;
    e.mirrorTime = 0;
    e.healTime = 0;
    e.healRate = 0;
    e._healPend = 0;
    e._healAcc = 0;
    e._burnAcc = 0;
    e._poisonAcc = 0;
  }

  // ---------------------------------------------------------------- geometry helpers

  eyeY(e) {
    return e.pos.y + EYE_HEIGHT;
  }

  aimRay(id, out) {
    const e = this.entities.get(id);
    const r = out || { origin: { x: 0, y: 0, z: 0 }, dir: { x: 0, y: 0, z: -1 } };
    if (!e) return r;
    const cp = Math.cos(e.pitch);
    r.origin.x = e.pos.x;
    r.origin.y = e.pos.y + EYE_HEIGHT;
    r.origin.z = e.pos.z;
    r.dir.x = -Math.sin(e.yaw) * cp;
    r.dir.y = Math.sin(e.pitch);
    r.dir.z = -Math.cos(e.yaw) * cp;
    return r;
  }

  _tipFrom(ox, oy, oz, dx, dy, dz, out) {
    const hl = Math.hypot(dx, dz);
    let rx = 1;
    let rz = 0;
    if (hl > 1e-6) {
      rx = -dz / hl;
      rz = dx / hl;
    }
    // up = right x forward
    const ux = rz * dy - 0 * dz;
    const uy = 0 * dx - rx * dz;
    const uz = rx * dy - rz * dx;
    out.x = ox + rx * STAFF_OFFSET.right + ux * STAFF_OFFSET.up + dx * STAFF_OFFSET.forward;
    out.y = oy + 0 + uy * STAFF_OFFSET.up + dy * STAFF_OFFSET.forward;
    out.z = oz + rz * STAFF_OFFSET.right + uz * STAFF_OFFSET.up + dz * STAFF_OFFSET.forward;
    return out;
  }

  staffTip(id, out) {
    const o = out || { x: 0, y: 0, z: 0 };
    const e = this.entities.get(id);
    if (!e) return o;
    const cp = Math.cos(e.pitch);
    return this._tipFrom(
      e.pos.x, e.pos.y + EYE_HEIGHT, e.pos.z,
      -Math.sin(e.yaw) * cp, Math.sin(e.pitch), -Math.cos(e.yaw) * cp, o,
    );
  }

  _hostile(srcId, srcTeam, e) {
    if (e.id === srcId) return false;
    if (srcTeam === TEAM_NONE || e.team === TEAM_NONE) return true;
    return e.team !== srcTeam || this.rules.friendlyFire;
  }

  /** Position of entity e `back` seconds ago, written into out. */
  _rewound(e, back, out) {
    if (back <= 0 || e._histCount < 2) {
      out.x = e.pos.x;
      out.y = e.pos.y;
      out.z = e.pos.z;
      return out;
    }
    const target = this.time - back;
    const h = e._hist;
    let idx = (e._histHead + HIST_LEN - 1) % HIST_LEN;
    let t1 = h[idx * 4];
    let x1 = h[idx * 4 + 1];
    let y1 = h[idx * 4 + 2];
    let z1 = h[idx * 4 + 3];
    if (target >= t1) {
      out.x = e.pos.x;
      out.y = e.pos.y;
      out.z = e.pos.z;
      return out;
    }
    for (let n = 1; n < e._histCount; n++) {
      idx = (idx + HIST_LEN - 1) % HIST_LEN;
      const t0 = h[idx * 4];
      const x0 = h[idx * 4 + 1];
      const y0 = h[idx * 4 + 2];
      const z0 = h[idx * 4 + 3];
      if (target >= t0) {
        const f = t1 > t0 ? (target - t0) / (t1 - t0) : 0;
        out.x = x0 + (x1 - x0) * f;
        out.y = y0 + (y1 - y0) * f;
        out.z = z0 + (z1 - z0) * f;
        return out;
      }
      t1 = t0;
      x1 = x0;
      y1 = y0;
      z1 = z0;
    }
    out.x = x1;
    out.y = y1;
    out.z = z1;
    return out;
  }

  _recordOne(e) {
    const i = e._histHead;
    e._hist[i * 4] = this.time;
    e._hist[i * 4 + 1] = e.pos.x;
    e._hist[i * 4 + 2] = e.pos.y;
    e._hist[i * 4 + 3] = e.pos.z;
    e._histHead = (i + 1) % HIST_LEN;
    if (e._histCount < HIST_LEN) e._histCount++;
  }

  recordHistory() {
    for (let i = 0; i < this._entList.length; i++) this._recordOne(this._entList[i]);
  }

  /**
   * Core ray/sweep query. Fills `out`; nearest of ground, static colliders, ice walls and (optionally) entities.
   * hId/hTeam: when hId !== null only entities hostile to that source are hit. rewind: seconds for lag comp.
   */
  _cast(ox, oy, oz, dx, dy, dz, maxD, rad, ignoreId, hId, hTeam, withEntities, rewind, out) {
    const h = this._hit;
    let best = maxD;
    out.kind = 'none';
    out.entityId = null;
    out.zoneId = null;
    out.nx = 0;
    out.ny = 1;
    out.nz = 0;
    if (rayVsGround(ox, oy, oz, dx, dy, dz, best, rad, h)) {
      best = h.t;
      out.kind = 'world';
      out.nx = h.nx;
      out.ny = h.ny;
      out.nz = h.nz;
    }
    for (let i = 0; i < STATIC_COLLIDERS.length; i++) {
      if (rayVsCollider(STATIC_COLLIDERS[i], ox, oy, oz, dx, dy, dz, best, rad, h) && h.t <= best) {
        best = h.t;
        out.kind = 'world';
        out.nx = h.nx;
        out.ny = h.ny;
        out.nz = h.nz;
      }
    }
    for (let i = 0; i < this.wallCols.length; i++) {
      const c = this.wallCols[i];
      if (rayVsCollider(c, ox, oy, oz, dx, dy, dz, best, rad, h) && h.t <= best) {
        best = h.t;
        out.kind = 'zone';
        out.zoneId = c.zoneId;
        out.nx = h.nx;
        out.ny = h.ny;
        out.nz = h.nz;
      }
    }
    if (withEntities) {
      const rw = this._rw;
      for (let i = 0; i < this._entList.length; i++) {
        const e = this._entList[i];
        if (!e.alive || e.id === ignoreId) continue;
        if (hId !== null && !this._hostile(hId, hTeam, e)) continue;
        let px = e.pos.x;
        let py = e.pos.y;
        let pz = e.pos.z;
        if (rewind > 0) {
          this._rewound(e, rewind, rw);
          px = rw.x;
          py = rw.y;
          pz = rw.z;
        }
        if (rayVsVCylinder(ox, oy, oz, dx, dy, dz, best, px, pz, ENTITY_RADIUS + rad, py - rad, py + PLAYER_HEIGHT + rad, h) && h.t < best) {
          best = h.t;
          out.kind = 'entity';
          out.entityId = e.id;
          out.zoneId = null;
          out.nx = h.nx;
          out.ny = h.ny;
          out.nz = h.nz;
        }
      }
    }
    out.hit = out.kind !== 'none';
    out.dist = best;
    out.x = ox + dx * best;
    out.y = oy + dy * best;
    out.z = oz + dz * best;
    return out;
  }

  raycast(origin, dir, maxDist, ignoreId) {
    const l = Math.hypot(dir.x, dir.y, dir.z) || 1;
    const r = this._cast(
      origin.x, origin.y, origin.z, dir.x / l, dir.y / l, dir.z / l, maxDist, 0,
      ignoreId === undefined ? null : ignoreId, null, 0, true, 0, this._newRay(),
    );
    return {
      hit: r.hit, dist: r.dist, point: P(r.x, r.y, r.z), entityId: r.entityId, kind: r.kind,
    };
  }

  lineOfSight(idA, idB) {
    const a = this.entities.get(idA);
    const b = this.entities.get(idB);
    if (!a || !b) return false;
    return this._los(a, b);
  }

  _los(a, b) {
    const ox = a.pos.x;
    const oy = a.pos.y + EYE_HEIGHT;
    const oz = a.pos.z;
    let dx = b.pos.x - ox;
    let dy = b.pos.y + 1.2 - oy;
    let dz = b.pos.z - oz;
    const d = Math.hypot(dx, dy, dz);
    if (d < 1e-6) return true;
    dx /= d;
    dy /= d;
    dz /= d;
    const r = this._cast(ox, oy, oz, dx, dy, dz, d, 0, null, null, 0, false, 0, this._ray2);
    return !r.hit;
  }

  // ---------------------------------------------------------------- casting

  _castReason(e, spell) {
    if (!e) return 'unknown';
    if (!spell) return 'unknown';
    if (!e.alive) return 'dead';
    if (this.castLock) return 'locked';
    if (!this.rules.noCooldowns && e.cooldowns[spell.id] > 0) return 'cooldown';
    if (!this.rules.infiniteMana && e.mana < spell.manaCost) return 'mana';
    return null;
  }

  canCast(id, spellId) {
    const reason = this._castReason(this.entities.get(id), SPELLS[spellId]);
    return reason ? { ok: false, reason } : { ok: true };
  }

  fizzle(id) {
    const e = this.entities.get(id);
    if (!e || !e.alive) return;
    if (!this.rules.infiniteMana) e.mana = Math.max(0, e.mana - FIZZLE_MANA_COST);
    e.stats.fizzles++;
    this.emit('w:fizzle', { casterId: id });
  }

  castSpell(id, spellId, aim, opts) {
    const e = this.entities.get(id);
    const spell = SPELLS[spellId];
    const reason = this._castReason(e, spell);
    if (reason) return { ok: false, reason };

    // aim: trust direction, but never an origin far from the caster's eye (server-side sanity)
    const eyeY = e.pos.y + EYE_HEIGHT;
    let ox = e.pos.x;
    let oy = eyeY;
    let oz = e.pos.z;
    const cp = Math.cos(e.pitch);
    let dx = -Math.sin(e.yaw) * cp;
    let dy = Math.sin(e.pitch);
    let dz = -Math.cos(e.yaw) * cp;
    if (aim && aim.dir) {
      const l = Math.hypot(num(aim.dir.x, 0), num(aim.dir.y, 0), num(aim.dir.z, 0));
      if (l > 1e-6) {
        dx = aim.dir.x / l;
        dy = aim.dir.y / l;
        dz = aim.dir.z / l;
      }
      if (aim.origin) {
        const ax = num(aim.origin.x, ox);
        const ay = num(aim.origin.y, oy);
        const az = num(aim.origin.z, oz);
        if (Math.hypot(ax - ox, ay - oy, az - oz) <= AIM_ORIGIN_SLACK) {
          ox = ax;
          oy = ay;
          oz = az;
        }
      }
    }

    if (!this.rules.infiniteMana) e.mana -= spell.manaCost;
    if (!this.rules.noCooldowns) e.cooldowns[spellId] = spell.cooldown;
    e.stats.casts++;
    e.lastSpellId = spellId;
    e.castAnim = 0;
    this.emit('w:cast', { casterId: id, spellId, origin: P(ox, oy, oz), dir: P(dx, dy, dz) });

    switch (spell.type) {
      case 'projectile': this._castProjectile(e, spell, ox, oy, oz, dx, dy, dz); break;
      case 'heal': this._castHeal(e, spell); break;
      case 'shield': this._castShield(e, spell); break;
      case 'wall': this._castWall(e, spell, dx, dz); break;
      case 'hitscan': this._castHitscan(e, spell, ox, oy, oz, dx, dy, dz, opts); break;
      case 'blink': this._castBlink(e, spell, dx, dz); break;
      case 'meteor': this._castMeteor(e, spell, ox, oy, oz, dx, dy, dz); break;
      case 'beam': this._castBeam(e, spell, ox, oy, oz, dx, dy, dz); break;
      case 'nova': this._castNova(e, spell); break;
      case 'cone': this._castCone(e, spell, ox, oy, oz, dx, dy, dz); break;
      case 'mirror': this._castMirror(e, spell); break;
      default: break;
    }
    return { ok: true };
  }

  _castProjectile(e, spell, ox, oy, oz, dx, dy, dz) {
    const tip = this._tipFrom(ox, oy, oz, dx, dy, dz, this._tip);
    const r = this._cast(ox, oy, oz, dx, dy, dz, FAR, 0, e.id, null, 0, true, 0, this._ray);
    let vx = dx;
    let vy = dy;
    let vz = dz;
    if (r.dist > 1.5) {
      vx = r.x - tip.x;
      vy = r.y - tip.y;
      vz = r.z - tip.z;
      const l = Math.hypot(vx, vy, vz);
      if (l > 1e-6) {
        vx /= l;
        vy /= l;
        vz /= l;
      } else {
        vx = dx;
        vy = dy;
        vz = dz;
      }
    }
    const s = spell.speed || 30;
    const p = {
      id: this._nextId++,
      spellId: spell.id,
      ownerId: e.id,
      team: e.team,
      pos: P(tip.x, tip.y, tip.z),
      vel: P(vx * s, vy * s, vz * s),
      radius: spell.radius || 0.3,
      age: 0,
      life: spell.life || 3,
      _hit: false,
      _reflects: 0,
    };
    this.projectiles.set(p.id, p);
    this._projList.push(p);
    this.emit('w:projSpawn', {
      id: p.id, spellId: p.spellId, ownerId: p.ownerId, pos: P(p.pos.x, p.pos.y, p.pos.z), vel: P(p.vel.x, p.vel.y, p.vel.z),
    });
  }

  _castHeal(e, spell) {
    e.healTime = spell.duration || 1.5;
    e.healRate = (spell.heal || 0) / e.healTime;
    e._healSrc = e.id;
  }

  _castShield(e, spell) {
    e.shieldHp = spell.shieldHp || 40;
    e.shieldTime = spell.duration || 3;
    this.emit('w:shield', { targetId: e.id, kind: 'shield', on: true });
  }

  _castMirror(e, spell) {
    e.mirrorTime = spell.duration || 1.6;
    this.emit('w:shield', { targetId: e.id, kind: 'mirror', on: true });
  }

  _castWall(e, spell, dx, dz) {
    let fx = dx;
    let fz = dz;
    const hl = Math.hypot(fx, fz);
    if (hl < 1e-6) {
      fx = -Math.sin(e.yaw);
      fz = -Math.cos(e.yaw);
    } else {
      fx /= hl;
      fz /= hl;
    }
    let dist = spell.range || 6;
    let x = e.pos.x + fx * dist;
    let z = e.pos.z + fz * dist;
    const maxR = ARENA.radius - 1;
    const rr = Math.hypot(x, z);
    if (rr > maxR) {
      x *= maxR / rr;
      z *= maxR / rr;
      dist = Math.hypot(x - e.pos.x, z - e.pos.z);
    }
    const gh = groundHeight(x, z);
    const y = Number.isFinite(gh) ? gh : 0;
    const yaw = Math.atan2(-fx, -fz); // wall faces the caster
    const zone = this._addZone({
      kind: 'icewall', spellId: spell.id, ownerId: e.id, team: e.team, pos: P(x, y, z), yaw,
      radius: (spell.wallWidth || 6) / 2, width: spell.wallWidth || 6, height: spell.wallHeight || 3.2,
      thickness: spell.wallThickness || 0.9, duration: spell.duration || 5, delay: 0,
      hp: spell.wallHp || 90,
    });
    const col = zoneToCollider(zone);
    this.wallCols.push(col);
    // anyone caught in the footprint is chilled and hurt (and pushed out by the collider)
    const tr = { counted: false };
    for (let i = 0; i < this._entList.length; i++) {
      const t = this._entList[i];
      if (!t.alive || !this._hostile(e.id, e.team, t)) continue;
      if (t.pos.y > col.y1 || !circleOverlaps(col, t.pos.x, t.pos.z, PLAYER_RADIUS)) continue;
      const dealt = this._damage(t, spell.damage || 0, e.id, spell.id, 'direct', t.pos.x, t.pos.y + 1, t.pos.z, tr);
      if (dealt > 0 || this._absorbed > 0) this._applySlow(t, spell.slow);
    }
  }

  _castHitscan(e, spell, ox, oy, oz, dx, dy, dz, opts) {
    const rewind = opts && opts.rewindMs > 0 ? Math.min(MAX_REWIND, opts.rewindMs / 1000) : 0;
    const range = spell.range || 40;
    const tip = this._tipFrom(ox, oy, oz, dx, dy, dz, this._tip);
    const fx = tip.x;
    const fy = tip.y;
    const fz = tip.z;
    const r = this._cast(ox, oy, oz, dx, dy, dz, range, 0.12, e.id, e.id, e.team, true, rewind, this._ray);
    const tr = { counted: false };
    let targetId = null;
    let to = P(r.x, r.y, r.z);
    let from = P(fx, fy, fz);
    if (r.kind === 'entity') {
      const t = this.entities.get(r.entityId);
      targetId = t.id;
      if (t.mirrorTime > 0) {
        // reflect the bolt back onto the caster
        this.emit('w:shieldHit', {
          targetId: t.id, kind: 'mirror', amount: spell.damage || 0, pos: P(r.x, r.y, r.z), broken: false,
        });
        from = P(r.x, r.y, r.z);
        to = P(e.pos.x, e.pos.y + 1.2, e.pos.z);
        const dealt = this._damage(e, spell.damage || 0, t.id, spell.id, 'direct', to.x, to.y, to.z, tr);
        if (dealt > 0 || this._absorbed > 0) this._applySlow(e, spell.slow);
        targetId = e.id;
        this.emit('w:beam', { casterId: t.id, spellId: spell.id, from, to, targetId: e.id });
        return;
      }
      const dealt = this._damage(t, spell.damage || 0, e.id, spell.id, 'direct', r.x, r.y, r.z, tr);
      if (dealt > 0 || this._absorbed > 0) this._applySlow(t, spell.slow);
    } else if (r.kind === 'zone') {
      this._damageWall(this.zones.get(r.zoneId), spell.damage || 0, r.x, r.y, r.z);
    }
    this.emit('w:beam', { casterId: e.id, spellId: spell.id, from, to, targetId });
  }

  _castBlink(e, spell, dx, dz) {
    let fx = dx;
    let fz = dz;
    const hl = Math.hypot(fx, fz);
    if (hl < 1e-4) {
      fx = -Math.sin(e.yaw);
      fz = -Math.cos(e.yaw);
    } else {
      fx /= hl;
      fz /= hl;
    }
    const from = P(e.pos.x, e.pos.y, e.pos.z);
    const range = spell.range || 10;
    const maxR = ARENA.radius - 0.8;
    const STEP = 0.25;
    let y = e.pos.y;
    let bx = e.pos.x;
    let bz = e.pos.z;
    for (let d = STEP; d <= range + 1e-6; d += STEP) {
      const x = e.pos.x + fx * d;
      const z = e.pos.z + fz * d;
      if (x * x + z * z > maxR * maxR) break;
      const gh = groundHeight(x, z);
      if (!(gh <= y + STEP_HEIGHT)) break;
      if (this._blocked(x, z, gh)) break;
      bx = x;
      bz = z;
      y = gh;
    }
    e.pos.x = bx;
    e.pos.z = bz;
    e.pos.y = y;
    e.vel.y = 0;
    e.onGround = true;
    this._recordOne(e);
    this.emit('w:blink', { id: e.id, from, to: P(bx, y, bz) });
  }

  _blocked(x, z, base) {
    const top = base + PLAYER_HEIGHT;
    for (let i = 0; i < STATIC_COLLIDERS.length; i++) {
      const c = STATIC_COLLIDERS[i];
      if (c.y1 > base + 0.02 && c.y0 < top && circleOverlaps(c, x, z, PLAYER_RADIUS + 0.05)) return true;
    }
    for (let i = 0; i < this.wallCols.length; i++) {
      const c = this.wallCols[i];
      if (c.y1 > base + 0.02 && c.y0 < top && circleOverlaps(c, x, z, PLAYER_RADIUS + 0.05)) return true;
    }
    return false;
  }

  _castMeteor(e, spell, ox, oy, oz, dx, dy, dz) {
    const range = spell.range || 40;
    const r = this._cast(ox, oy, oz, dx, dy, dz, range, 0, e.id, null, 0, true, 0, this._ray);
    let x = r.x;
    let z = r.z;
    if (!r.hit) {
      if (dy < -1e-3 && oy > 0) {
        const t = Math.min(range, -oy / dy);
        x = ox + dx * t;
        z = oz + dz * t;
      } else {
        const hl = Math.hypot(dx, dz) || 1;
        x = ox + (dx / hl) * range;
        z = oz + (dz / hl) * range;
      }
    }
    const ddx = x - e.pos.x;
    const ddz = z - e.pos.z;
    const dd = Math.hypot(ddx, ddz);
    if (dd > range) {
      x = e.pos.x + (ddx / dd) * range;
      z = e.pos.z + (ddz / dd) * range;
    }
    const maxR = ARENA.radius - 0.5;
    const rr = Math.hypot(x, z);
    if (rr > maxR) {
      x *= maxR / rr;
      z *= maxR / rr;
    }
    const gh = groundHeight(x, z);
    this._addZone({
      kind: 'meteor', spellId: spell.id, ownerId: e.id, team: e.team, pos: P(x, Number.isFinite(gh) ? gh : 0, z), yaw: 0,
      radius: spell.aoe || 4, width: 0, height: 0, thickness: 0, duration: spell.delay || 1.4, delay: spell.delay || 1.4,
      hp: 0,
    });
  }

  _castBeam(e, spell, ox, oy, oz, dx, dy, dz) {
    const range = spell.range || 20;
    const maxAng = 0.105; // ~6 degrees
    let best = null;
    let bestAng = 1e9;
    for (let i = 0; i < this._entList.length; i++) {
      const t = this._entList[i];
      if (!t.alive || !this._hostile(e.id, e.team, t)) continue;
      const vx = t.pos.x - ox;
      const vy = t.pos.y + 1.0 - oy;
      const vz = t.pos.z - oz;
      const d = Math.hypot(vx, vy, vz);
      if (d > range || d < 1e-3) continue;
      const cosA = (vx * dx + vy * dy + vz * dz) / d;
      if (cosA <= 0) continue;
      const ang = Math.acos(clamp(cosA, -1, 1));
      if (ang > maxAng + Math.asin(Math.min(1, 0.5 / d))) continue;
      if (ang >= bestAng || !this._los(e, t)) continue;
      best = t;
      bestAng = ang;
    }
    if (!best) return;
    if (best.mirrorTime > 0) {
      this.emit('w:shieldHit', {
        targetId: best.id, kind: 'mirror', amount: 0, pos: P(best.pos.x, best.pos.y + 1.2, best.pos.z), broken: false,
      });
      return;
    }
    const b = {
      id: this._nextId++, spellId: spell.id, casterId: e.id, targetId: best.id, age: 0, duration: spell.duration || 2,
      _acc: 0, _tr: { counted: false },
    };
    this.beams.set(b.id, b);
    this._beamList.push(b);
    this.emit('w:beamStart', { id: b.id, spellId: b.spellId, casterId: b.casterId, targetId: b.targetId, duration: b.duration });
  }

  _castNova(e, spell) {
    const zone = this._addZone({
      kind: 'nova', spellId: spell.id, ownerId: e.id, team: e.team, pos: P(e.pos.x, e.pos.y, e.pos.z), yaw: 0,
      radius: spell.aoe || 7, width: 0, height: 0, thickness: 0, duration: spell.duration || 0.55, delay: 0, hp: 0,
    });
    zone._hitIds = [];
    zone._tr = { counted: false };
    this.emit('w:nova', { casterId: e.id, spellId: spell.id, pos: P(e.pos.x, e.pos.y, e.pos.z), radius: zone.radius, duration: zone.duration });
  }

  _castCone(e, spell, ox, oy, oz, dx, dy, dz) {
    const range = spell.range || 10;
    const ang = spell.coneAngle || 0.6;
    this.emit('w:cone', { casterId: e.id, spellId: spell.id, origin: P(ox, oy, oz), dir: P(dx, dy, dz), range, angle: ang });
    const tr = { counted: false };
    const cosLimit = Math.cos(ang);
    for (let i = 0; i < this._entList.length; i++) {
      const t = this._entList[i];
      if (!t.alive || !this._hostile(e.id, e.team, t)) continue;
      const vx = t.pos.x - ox;
      const vy = t.pos.y + 1.0 - oy;
      const vz = t.pos.z - oz;
      const d = Math.hypot(vx, vy, vz);
      if (d > range + ENTITY_RADIUS || d < 1e-3) continue;
      const cosA = (vx * dx + vy * dy + vz * dz) / d;
      const margin = Math.asin(Math.min(1, 0.5 / d));
      if (Math.acos(clamp(cosA, -1, 1)) > ang + margin && cosA < cosLimit) continue;
      if (!this._los(e, t)) continue;
      this._damage(t, spell.damage || 0, e.id, spell.id, 'direct', t.pos.x, t.pos.y + 1, t.pos.z, tr);
      const hl = Math.hypot(dx, dz);
      const kx = hl > 1e-4 ? dx / hl : 0;
      const kz = hl > 1e-4 ? dz / hl : 0;
      const fall = 1 - 0.4 * (d / range);
      this._push(t, kx, kz, (spell.knockback || 12) * fall, 4.5, e.id);
    }
    // deflect enemy projectiles in the cone back at their owners
    for (let i = 0; i < this._projList.length; i++) {
      const p = this._projList[i];
      if (p.ownerId === e.id || (p.team !== TEAM_NONE && p.team === e.team && !this.rules.friendlyFire)) continue;
      const vx = p.pos.x - ox;
      const vy = p.pos.y - oy;
      const vz = p.pos.z - oz;
      const d = Math.hypot(vx, vy, vz);
      if (d > range + 1 || d < 1e-3) continue;
      const cosA = (vx * dx + vy * dy + vz * dz) / d;
      if (Math.acos(clamp(cosA, -1, 1)) > ang + 0.2) continue;
      const sp = Math.max(Math.hypot(p.vel.x, p.vel.y, p.vel.z), 12);
      p.vel.x = dx * sp;
      p.vel.y = dy * sp;
      p.vel.z = dz * sp;
      p.ownerId = e.id;
      p.team = e.team;
      p.age = Math.min(p.age, p.life * 0.5);
      this.emit('w:projHit', {
        id: p.id, spellId: p.spellId, ownerId: e.id, pos: P(p.pos.x, p.pos.y, p.pos.z), normal: P(-dx, -dy, -dz),
        targetId: e.id, kind: 'reflect',
      });
    }
  }

  // ---------------------------------------------------------------- damage, status, death

  _damage(t, amount, srcId, spellId, kind, px, py, pz, tracker) {
    this._absorbed = 0;
    if (!t.alive || t.invulnerable || !(amount > 0)) return 0;
    const src = srcId !== null && srcId !== undefined ? this.entities.get(srcId) : null;
    if (kind === 'direct' || kind === 'dot') {
      if (src) amount *= src.damageMult;
      amount *= t.damageTakenMult;
    }
    if (!(amount > 0)) return 0;
    let absorbed = 0;
    if (kind === 'direct' && t.shieldHp > 0) {
      absorbed = Math.min(t.shieldHp, amount);
      t.shieldHp -= absorbed;
      amount -= absorbed;
      const broken = t.shieldHp <= 1e-6;
      if (broken) {
        t.shieldHp = 0;
        t.shieldTime = 0;
      }
      this.emit('w:shieldHit', { targetId: t.id, kind: 'shield', amount: absorbed, pos: P(px, py, pz), broken });
      if (broken) this.emit('w:shield', { targetId: t.id, kind: 'shield', on: false });
    }
    this._absorbed = absorbed;
    const hp = Math.min(t.hp, amount);
    t.hp -= hp;
    t.stats.damageTaken += hp;
    if (srcId !== null && srcId !== undefined && srcId !== t.id) {
      t.lastDamagerId = srcId;
      t.lastDamageTime = this.time;
      t._lastDmgSpell = spellId;
    }
    if (src && src !== t) {
      src.stats.damageDealt += hp;
      if (tracker && !tracker.counted && hp + absorbed > 0) {
        tracker.counted = true;
        src.stats.hits++;
      }
    }
    if (hp > 0 || absorbed > 0) {
      this.emit('w:damage', {
        targetId: t.id, sourceId: srcId === undefined ? null : srcId, spellId, amount: hp, absorbed, pos: P(px, py, pz),
        hpAfter: t.hp, kind,
      });
    }
    if (t.hp <= 1e-6) this._die(t, srcId, spellId, false);
    return hp;
  }

  _heal(t, amount, srcId) {
    if (!t.alive || amount <= 0) return 0;
    const add = Math.min(amount, t.maxHp - t.hp);
    if (add <= 0) return 0;
    t.hp += add;
    t.stats.healed += add;
    this.emit('w:heal', { targetId: t.id, sourceId: srcId === undefined ? null : srcId, amount: add, hpAfter: t.hp });
    return add;
  }

  _die(t, killerId, spellId, ringOut) {
    if (!t.alive) return;
    let kid = killerId;
    let sid = spellId;
    if (kid === undefined || kid === null || kid === t.id) {
      kid = null;
      if (t.lastDamagerId !== null && t.lastDamagerId !== t.id && this.time - t.lastDamageTime <= KILL_CREDIT_TIME) {
        kid = t.lastDamagerId;
        sid = t._lastDmgSpell;
      }
    }
    t.alive = false;
    t.hp = 0;
    t.vel.x = 0;
    t.vel.z = 0;
    t.stats.deaths++;
    this._clearStatuses(t);
    for (let i = this._beamList.length - 1; i >= 0; i--) {
      const b = this._beamList[i];
      if (b.casterId === t.id || b.targetId === t.id) this._endBeam(b);
    }
    if (kid !== null) {
      const k = this.entities.get(kid);
      if (k && k !== t) k.stats.kills++;
    }
    this.emit('w:death', {
      targetId: t.id, killerId: kid, spellId: sid === undefined ? null : sid, pos: P(t.pos.x, t.pos.y, t.pos.z), ringOut: !!ringOut,
    });
  }

  _addDot(t, status, dps, duration, srcId, spellId) {
    if (!t.alive || !(dps > 0)) return;
    if (status === 'burn') {
      if (!(t.burnTime > 0)) this.emit('w:status', { targetId: t.id, status: 'burn', on: true });
      t.burnTime = Math.max(t.burnTime, duration);
      t.burnDps = Math.max(t.burnTime > duration ? t.burnDps : 0, dps);
      t._burnSrc = srcId;
      t._burnSpell = spellId;
    } else {
      if (!(t.poisonTime > 0)) this.emit('w:status', { targetId: t.id, status: 'poison', on: true });
      t.poisonTime = Math.max(t.poisonTime, duration);
      t.poisonDps = Math.max(t.poisonTime > duration ? t.poisonDps : 0, dps);
      t._poisonSrc = srcId;
      t._poisonSpell = spellId;
    }
  }

  _applySlow(t, slow) {
    if (!slow || !t.alive) return;
    if (!(t.slowTime > 0)) this.emit('w:status', { targetId: t.id, status: 'slow', on: true });
    t.slowTime = Math.max(t.slowTime, slow.duration);
    t.slowFactor = t.slowTime > slow.duration && t.slowFactor < slow.factor ? t.slowFactor : slow.factor;
  }

  _push(t, dx, dz, speed, up, srcId) {
    t.vel.x += dx * speed;
    t.vel.z += dz * speed;
    if (up > 0) {
      t.vel.y = Math.max(t.vel.y, up);
      t.onGround = false;
    }
    this.emit('w:knockback', { targetId: t.id, sourceId: srcId === undefined ? null : srcId });
  }

  // ---------------------------------------------------------------- zones, projectiles, beams

  _addZone(z) {
    z.id = this._nextId++;
    z.age = 0;
    z.maxHp = z.hp;
    this.zones.set(z.id, z);
    this._zoneList.push(z);
    this.emit('w:zoneSpawn', {
      id: z.id, kind: z.kind, spellId: z.spellId, ownerId: z.ownerId, pos: P(z.pos.x, z.pos.y, z.pos.z), yaw: z.yaw,
      radius: z.radius, width: z.width, height: z.height, duration: z.duration, delay: z.delay,
    });
    return z;
  }

  _removeZone(z, reason) {
    if (!this.zones.has(z.id)) return;
    this.zones.delete(z.id);
    const i = this._zoneList.indexOf(z);
    if (i >= 0) this._zoneList.splice(i, 1);
    if (z.kind === 'icewall') {
      const c = z._col;
      const j = this.wallCols.indexOf(c);
      if (j >= 0) this.wallCols.splice(j, 1);
    }
    this.emit('w:zoneEnd', { id: z.id, kind: z.kind, spellId: z.spellId, pos: P(z.pos.x, z.pos.y, z.pos.z), reason });
  }

  _damageWall(z, amount, px, py, pz) {
    if (!z || amount <= 0) return;
    z.hp -= amount;
    this.emit('w:zoneHit', { id: z.id, kind: z.kind, pos: P(px, py, pz), amount });
    if (z.hp <= 0) this._removeZone(z, 'destroyed');
  }

  _endBeam(b) {
    if (!this.beams.has(b.id)) return;
    this.beams.delete(b.id);
    const i = this._beamList.indexOf(b);
    if (i >= 0) this._beamList.splice(i, 1);
    this.emit('w:beamEnd', { id: b.id, spellId: b.spellId, casterId: b.casterId, targetId: b.targetId });
  }

  _removeProjectile(p) {
    this.projectiles.delete(p.id);
    const i = this._projList.indexOf(p);
    if (i >= 0) this._projList.splice(i, 1);
  }

  _falloff(spell, d, aoe) {
    const f = spell.aoeFalloff === undefined ? 0.4 : spell.aoeFalloff;
    return 1 - (1 - f) * clamp(d / aoe, 0, 1);
  }

  /** Distance from point to the entity's body (vertical segment) minus its radius. */
  _bodyDist(t, x, y, z) {
    const cy = clamp(y, t.pos.y, t.pos.y + PLAYER_HEIGHT);
    return Math.max(0, Math.hypot(x - t.pos.x, y - cy, z - t.pos.z) - ENTITY_RADIUS);
  }

  _explode(p, spell, x, y, z, nx, ny, nz, directId, kind) {
    this.emit('w:projHit', {
      id: p.id, spellId: p.spellId, ownerId: p.ownerId, pos: P(x, y, z), normal: P(nx, ny, nz), targetId: directId, kind,
    });
    const owner = this.entities.get(p.ownerId);
    const dmg = spell.damage || 0;
    if (directId !== null) {
      const t = this.entities.get(directId);
      if (t && t.alive) {
        const dealt = this._damage(t, dmg, p.ownerId, p.spellId, 'direct', x, y, z, p);
        if (dealt > 0) this._onHitEffects(spell, t, p.ownerId);
      }
    }
    if (kind === 'wall' && p._wallId) this._damageWall(this.zones.get(p._wallId), dmg, x, y, z);
    const aoe = spell.aoe || 0;
    if (aoe > 0) {
      for (let i = 0; i < this._entList.length; i++) {
        const t = this._entList[i];
        if (!t.alive || t.id === directId || !this._hostile(p.ownerId, p.team, t)) continue;
        const d = this._bodyDist(t, x, y, z);
        if (d > aoe) continue;
        const dealt = this._damage(t, dmg * this._falloff(spell, d, aoe), p.ownerId, p.spellId, 'direct', t.pos.x, t.pos.y + 1, t.pos.z, p);
        if (dealt > 0) this._onHitEffects(spell, t, p.ownerId);
        if (spell.knockback > 0 && t.alive) {
          const kx = t.pos.x - x;
          const kz = t.pos.z - z;
          const kl = Math.hypot(kx, kz) || 1;
          this._push(t, kx / kl, kz / kl, spell.knockback * (1 - 0.5 * (d / aoe)), 3, p.ownerId);
        }
      }
    }
    void owner;
  }

  _onHitEffects(spell, t, srcId) {
    if (spell.dot) this._addDot(t, spell.dot.status, spell.dot.dps, spell.dot.duration, srcId, spell.id);
    if (spell.slow) this._applySlow(t, spell.slow);
  }

  _updateProjectile(p, dt) {
    const spell = SPELLS[p.spellId];
    p.age += dt;
    if (p.age >= p.life || !spell) {
      this.emit('w:projHit', {
        id: p.id, spellId: p.spellId, ownerId: p.ownerId, pos: P(p.pos.x, p.pos.y, p.pos.z), normal: P(0, 1, 0), targetId: null, kind: 'expire',
      });
      this._removeProjectile(p);
      return;
    }
    if (spell.gravity) p.vel.y -= spell.gravity * dt;
    const sp = Math.hypot(p.vel.x, p.vel.y, p.vel.z);
    if (sp < 1e-6) {
      this._removeProjectile(p);
      return;
    }
    const dx = p.vel.x / sp;
    const dy = p.vel.y / sp;
    const dz = p.vel.z / sp;
    const dist = sp * dt;
    const r = this._cast(p.pos.x, p.pos.y, p.pos.z, dx, dy, dz, dist, p.radius, null, p.ownerId, p.team, true, 0, this._ray);
    if (!r.hit) {
      p.pos.x += p.vel.x * dt;
      p.pos.y += p.vel.y * dt;
      p.pos.z += p.vel.z * dt;
      if (p.pos.y < KILL_Y || Math.abs(p.pos.x) > 200 || Math.abs(p.pos.z) > 200) {
        this._removeProjectile(p);
      }
      return;
    }
    const hx = r.x;
    const hy = r.y;
    const hz = r.z;
    const nx = r.nx;
    const ny = r.ny;
    const nz = r.nz;
    if (r.kind === 'entity') {
      const t = this.entities.get(r.entityId);
      if (t.mirrorTime > 0 && p._reflects < MAX_REFLECTS) {
        this._reflectProjectile(p, t, hx, hy, hz, nx, ny, nz);
        return;
      }
      const kind = t.shieldHp > 0 ? 'shield' : 'entity';
      this._removeProjectile(p);
      this._explode(p, spell, hx, hy, hz, nx, ny, nz, t.id, kind);
      return;
    }
    this._removeProjectile(p);
    if (r.kind === 'zone') {
      p._wallId = r.zoneId;
      this._explode(p, spell, hx + nx * 0.1, hy + ny * 0.1, hz + nz * 0.1, nx, ny, nz, null, 'wall');
    } else {
      this._explode(p, spell, hx + nx * 0.1, hy + ny * 0.1, hz + nz * 0.1, nx, ny, nz, null, 'world');
    }
  }

  _reflectProjectile(p, t, hx, hy, hz, nx, ny, nz) {
    const spell = SPELLS[p.spellId];
    const owner = this.entities.get(p.ownerId);
    let tx = -p.vel.x;
    let ty = -p.vel.y;
    let tz = -p.vel.z;
    if (owner && owner.alive) {
      tx = owner.pos.x - hx;
      ty = owner.pos.y + 1.2 - hy;
      tz = owner.pos.z - hz;
    }
    const l = Math.hypot(tx, ty, tz) || 1;
    const sp = Math.max(Math.hypot(p.vel.x, p.vel.y, p.vel.z), 10);
    this.emit('w:projHit', {
      id: p.id, spellId: p.spellId, ownerId: p.ownerId, pos: P(hx, hy, hz), normal: P(nx, ny, nz), targetId: t.id, kind: 'reflect',
    });
    this.emit('w:shieldHit', {
      targetId: t.id, kind: 'mirror', amount: spell.damage || 0, pos: P(hx, hy, hz), broken: false,
    });
    p.pos.x = hx + nx * 0.2;
    p.pos.y = hy + ny * 0.2;
    p.pos.z = hz + nz * 0.2;
    p.vel.x = (tx / l) * sp;
    p.vel.y = (ty / l) * sp;
    p.vel.z = (tz / l) * sp;
    p.ownerId = t.id;
    p.team = t.team;
    p.age = 0;
    p._reflects++;
    p._hit = false;
  }

  _updateZone(z, dt) {
    z.age += dt;
    const spell = SPELLS[z.spellId];
    if (z.kind === 'icewall') {
      if (z.age >= z.duration) this._removeZone(z, 'expire');
    } else if (z.kind === 'meteor') {
      if (z.age >= z.delay) this._meteorImpact(z, spell);
    } else if (z.kind === 'nova') {
      const cur = z.radius * Math.min(1, z.age / z.duration);
      for (let i = 0; i < this._entList.length; i++) {
        const t = this._entList[i];
        if (!t.alive || z._hitIds.indexOf(t.id) >= 0 || !this._hostile(z.ownerId, z.team, t)) continue;
        const dy = t.pos.y - z.pos.y;
        if (dy < -1.5 || dy > 3.5) continue;
        const d = Math.hypot(t.pos.x - z.pos.x, t.pos.z - z.pos.z) - ENTITY_RADIUS;
        if (d > cur) continue;
        z._hitIds.push(t.id);
        const dealt = this._damage(t, spell.damage || 0, z.ownerId, z.spellId, 'direct', t.pos.x, t.pos.y + 1, t.pos.z, z._tr);
        if (dealt > 0) this._onHitEffects(spell, t, z.ownerId);
      }
      if (z.age >= z.duration) this._removeZone(z, 'expire');
    }
  }

  _meteorImpact(z, spell) {
    const aoe = z.radius;
    const dmg = spell.damage || 0;
    const tr = { counted: false };
    for (let i = 0; i < this._entList.length; i++) {
      const t = this._entList[i];
      if (!t.alive || !this._hostile(z.ownerId, z.team, t)) continue;
      const dy = t.pos.y - z.pos.y;
      if (dy > 4 || dy < -2) continue;
      const d = Math.max(0, Math.hypot(t.pos.x - z.pos.x, t.pos.z - z.pos.z) - ENTITY_RADIUS);
      if (d > aoe) continue;
      const dealt = this._damage(t, dmg * this._falloff(spell, d, aoe), z.ownerId, z.spellId, 'direct', t.pos.x, t.pos.y + 1, t.pos.z, tr);
      if (dealt > 0) this._onHitEffects(spell, t, z.ownerId);
      if (spell.knockback > 0 && t.alive) {
        const kx = t.pos.x - z.pos.x;
        const kz = t.pos.z - z.pos.z;
        const kl = Math.hypot(kx, kz) || 1;
        this._push(t, kx / kl, kz / kl, spell.knockback * (1 - 0.5 * (d / aoe)), 5, z.ownerId);
      }
    }
    // a meteor also shatters ice walls inside the blast
    for (let i = this._zoneList.length - 1; i >= 0; i--) {
      const w = this._zoneList[i];
      if (w.kind === 'icewall' && Math.hypot(w.pos.x - z.pos.x, w.pos.z - z.pos.z) <= aoe) this._damageWall(w, dmg * 0.5, w.pos.x, w.pos.y + 1, w.pos.z);
    }
    this._removeZone(z, 'impact');
  }

  _updateBeam(b, dt) {
    const c = this.entities.get(b.casterId);
    const t = this.entities.get(b.targetId);
    const spell = SPELLS[b.spellId];
    if (!c || !t || !c.alive || !t.alive || !spell) {
      this._endBeam(b);
      return;
    }
    b.age += dt;
    const d = Math.hypot(t.pos.x - c.pos.x, t.pos.y - c.pos.y, t.pos.z - c.pos.z);
    if (d > (spell.range || 20) * 1.25 || !this._los(c, t)) {
      this._endBeam(b);
      return;
    }
    b._acc += dt;
    const last = b.age >= b.duration;
    if (b._acc >= BEAM_TICK || last) {
      const amount = (spell.damage || 0) * b._acc;
      b._acc = 0;
      const dealt = this._damage(t, amount, c.id, spell.id, 'direct', t.pos.x, t.pos.y + 1.1, t.pos.z, b._tr);
      if (dealt > 0 && spell.lifesteal > 0 && c.alive) this._heal(c, dealt * spell.lifesteal, c.id);
    }
    if (last && this.beams.has(b.id)) this._endBeam(b);
  }

  // ---------------------------------------------------------------- stepping

  step(dt) {
    if (!(dt > 0)) return;
    let rem = dt;
    while (rem > 1e-9) {
      const h = rem > MAX_SUBSTEP ? MAX_SUBSTEP : rem;
      this._step(h);
      rem -= h;
    }
  }

  _tickDot(e, dt, burn) {
    const time = burn ? e.burnTime : e.poisonTime;
    if (!(time > 0)) return;
    const used = Math.min(dt, time);
    const acc = (burn ? e._burnAcc : e._poisonAcc) + used;
    const left = time - dt;
    const dps = burn ? e.burnDps : e.poisonDps;
    const ending = left <= 0;
    let nacc = acc;
    if (acc >= DOT_TICK || ending) {
      nacc = 0;
      this._damage(
        e, dps * acc, burn ? e._burnSrc : e._poisonSrc, burn ? e._burnSpell : e._poisonSpell, 'dot',
        e.pos.x, e.pos.y + 1.2, e.pos.z, null,
      );
    }
    if (burn) {
      e._burnAcc = nacc;
      e.burnTime = ending ? 0 : left;
      if (ending) {
        e.burnDps = 0;
        this.emit('w:status', { targetId: e.id, status: 'burn', on: false });
      }
    } else {
      e._poisonAcc = nacc;
      e.poisonTime = ending ? 0 : left;
      if (ending) {
        e.poisonDps = 0;
        this.emit('w:status', { targetId: e.id, status: 'poison', on: false });
      }
    }
  }

  _step(dt) {
    this.time += dt;
    const list = this._entList;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      e.castAnim = Math.min(99, e.castAnim + dt);
      for (let k = 0; k < SPELL_IDS.length; k++) {
        const cd = e.cooldowns[SPELL_IDS[k]];
        if (cd > 0) e.cooldowns[SPELL_IDS[k]] = cd > dt ? cd - dt : 0;
      }
      if (!e.alive) continue;
      if (!e.noRegen && e.mana < e.maxMana) e.mana = Math.min(e.maxMana, e.mana + MANA_REGEN * dt);
      if (this.rules.infiniteMana) e.mana = e.maxMana;

      if (e.shieldTime > 0) {
        e.shieldTime -= dt;
        if (e.shieldTime <= 0) {
          e.shieldTime = 0;
          if (e.shieldHp > 0) {
            e.shieldHp = 0;
            this.emit('w:shield', { targetId: e.id, kind: 'shield', on: false });
          }
        }
      }
      if (e.mirrorTime > 0) {
        e.mirrorTime -= dt;
        if (e.mirrorTime <= 0) {
          e.mirrorTime = 0;
          this.emit('w:shield', { targetId: e.id, kind: 'mirror', on: false });
        }
      }
      if (e.slowTime > 0) {
        e.slowTime -= dt;
        if (e.slowTime <= 0) {
          e.slowTime = 0;
          e.slowFactor = 1;
          this.emit('w:status', { targetId: e.id, status: 'slow', on: false });
        }
      }
      if (e.healTime > 0) {
        const used = Math.min(dt, e.healTime);
        e.healTime -= dt;
        e._healPend += e.healRate * used;
        e._healAcc += dt;
        if (e._healAcc >= HEAL_TICK || e.healTime <= 0) {
          e._healAcc = 0;
          const amt = e._healPend;
          e._healPend = 0;
          this._heal(e, amt, e._healSrc);
        }
        if (e.healTime <= 0) {
          e.healTime = 0;
          e.healRate = 0;
        }
      }
      this._tickDot(e, dt, true);
      if (!e.alive) continue;
      this._tickDot(e, dt, false);
      if (!e.alive) continue;

      stepMovement(e, e.input, dt, this.wallCols);

      if (e.onGround && e.pos.y < 0.6 && lavaAt(e.pos.x, e.pos.z) >= 0) {
        e._lavaAcc += dt;
        if (e._lavaAcc >= LAVA_TICK) {
          const lv = ARENA.lava[lavaAt(e.pos.x, e.pos.z)];
          const amt = lv.dps * e._lavaAcc;
          e._lavaAcc = 0;
          this._damage(e, amt, null, 'lava', 'lava', e.pos.x, e.pos.y + 0.5, e.pos.z, null);
          if (e.alive) this._addDot(e, 'burn', 3, 2, null, 'lava');
        }
      } else {
        e._lavaAcc = 0;
      }
      if (e.alive && e.pos.y < KILL_Y) {
        if (e.invulnerable) {
          const s = ARENA.spawns[0];
          this.respawn(e.id, s);
        } else {
          this.emit('w:damage', {
            targetId: e.id, sourceId: null, spellId: null, amount: e.hp, absorbed: 0, pos: P(e.pos.x, e.pos.y, e.pos.z), hpAfter: 0, kind: 'fall',
          });
          this._die(e, undefined, null, true);
        }
      }
    }

    this._separate();

    for (let i = this._zoneList.length - 1; i >= 0; i--) this._updateZone(this._zoneList[i], dt);
    for (let i = this._projList.length - 1; i >= 0; i--) this._updateProjectile(this._projList[i], dt);
    for (let i = this._beamList.length - 1; i >= 0; i--) this._updateBeam(this._beamList[i], dt);
    this.recordHistory();
  }

  /** Soft entity-vs-entity separation (dummies are immovable). */
  _separate() {
    const list = this._entList;
    const minD = PLAYER_RADIUS * 2;
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      if (!a.alive) continue;
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j];
        if (!b.alive) continue;
        if (a.kind === 'dummy' && b.kind === 'dummy') continue;
        if (Math.abs(a.pos.y - b.pos.y) > PLAYER_HEIGHT * 0.8) continue;
        let dx = b.pos.x - a.pos.x;
        let dz = b.pos.z - a.pos.z;
        const d2 = dx * dx + dz * dz;
        if (d2 >= minD * minD) continue;
        let d = Math.sqrt(d2);
        if (d < 1e-5) {
          dx = 1;
          dz = 0;
          d = 1e-5;
        }
        const push = (minD - d) * 0.5;
        const nx = dx / Math.max(d, 1e-5);
        const nz = dz / Math.max(d, 1e-5);
        const wa = a.kind === 'dummy' ? 0 : b.kind === 'dummy' ? 2 : 1;
        const wb = b.kind === 'dummy' ? 0 : a.kind === 'dummy' ? 2 : 1;
        a.pos.x -= nx * push * wa;
        a.pos.z -= nz * push * wa;
        b.pos.x += nx * push * wb;
        b.pos.z += nz * push * wb;
      }
    }
  }
}
