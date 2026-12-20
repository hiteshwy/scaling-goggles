// Wire protocol shared by server.js and src/net/client.js (DOM-free).
//
// client -> server
//   quick {name} | create {name, mode, botFill, botDifficulty, public} | join {name, code} | rejoin {code, token}
//   leave | ready {ready} | opt {key, value} | team {team} | start
//   input {seq, mx, mz, jump, yaw, pitch, dt}   one per server tick (dt is advisory: the server always steps TICK_DT)
//   cast {seq, spellId, aim:{origin,dir}, t}    t = server time the shooter was looking at (lag compensation)
//   fizzle {seq}
//   pingc <clientTime> (ack callback)
// server -> client
//   joined {code, selfId, token} | lobby {...} | matchStart {...} | snap {...} | left {reason} | kicked {reason}
//
// Entity wire format (array, quantised): see F. Positions/velocities in millimetres, angles in milliradians.

import { SPELL_IDS } from '../shared/spells.js';

export const PROTOCOL_VERSION = 1;

export const F = {
  ID: 0, X: 1, Y: 2, Z: 3, VX: 4, VY: 5, VZ: 6, YAW: 7, PITCH: 8, HP: 9, MANA: 10, SHIELD_HP: 11, SHIELD_T: 12,
  MIRROR_T: 13, HEAL_T: 14, HEAL_R: 15, BURN_T: 16, BURN_DPS: 17, POISON_T: 18, POISON_DPS: 19, SLOW_T: 20,
  SLOW_F: 21, ANIM: 22, FLAGS: 23, SPELL: 24, STATS: 25,
};

export const FLAG = { ALIVE: 1, GROUND: 2, FROZEN: 4, INVULN: 8, OFFLINE: 16 };

export const STAT_KEYS = ['casts', 'hits', 'damageDealt', 'damageTaken', 'kills', 'deaths', 'healed', 'fizzles'];

export const LIMITS = {
  nameLength: 16,
  roomCodeLength: 4,
  maxQueuedInputs: 12,
  maxQueuedCasts: 8,
  maxRewindMs: 250,
  maxCreditTicks: 15,
  maxExtraSteps: 3,
  idleTicks: 6,
};

export const ROOM_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export const SPELL_INDEX = SPELL_IDS;

export function r3(v) {
  return Math.round(v * 1000) / 1000;
}

/** Deep copy of an event payload with floats rounded to 3 decimals (fresh object, safe to retain). */
export function quantise(v) {
  if (typeof v === 'number') return Number.isInteger(v) ? v : r3(v);
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(quantise);
  const out = {};
  for (const k in v) out[k] = quantise(v[k]);
  return out;
}

const mm = (v) => Math.round(v * 1000);
const x10 = (v) => Math.round(v * 10);
const x100 = (v) => Math.round(v * 100);

export function encodeEntity(e, offline, withStats) {
  const flags = (e.alive ? FLAG.ALIVE : 0) | (e.onGround ? FLAG.GROUND : 0) | (e.frozen ? FLAG.FROZEN : 0)
    | (e.invulnerable ? FLAG.INVULN : 0) | (offline ? FLAG.OFFLINE : 0);
  const a = [
    e.id, mm(e.pos.x), mm(e.pos.y), mm(e.pos.z), mm(e.vel.x), mm(e.vel.y), mm(e.vel.z), mm(e.yaw), mm(e.pitch),
    x10(e.hp), x10(e.mana), x10(e.shieldHp), x100(e.shieldTime), x100(e.mirrorTime), x100(e.healTime), x10(e.healRate),
    x100(e.burnTime), x10(e.burnDps), x100(e.poisonTime), x10(e.poisonDps), x100(e.slowTime), x100(e.slowFactor),
    x100(Math.min(99, e.castAnim)), flags, e.lastSpellId ? SPELL_INDEX.indexOf(e.lastSpellId) : -1, 0,
  ];
  if (withStats) {
    const s = e.stats;
    a[F.STATS] = [s.casts, s.hits, x10(s.damageDealt), x10(s.damageTaken), s.kills, s.deaths, x10(s.healed), s.fizzles];
  }
  return a;
}

/** Decode a wire entity into a plain object (SI units). */
export function decodeEntity(a) {
  const flags = a[F.FLAGS];
  return {
    id: a[F.ID],
    x: a[F.X] / 1000, y: a[F.Y] / 1000, z: a[F.Z] / 1000,
    vx: a[F.VX] / 1000, vy: a[F.VY] / 1000, vz: a[F.VZ] / 1000,
    yaw: a[F.YAW] / 1000, pitch: a[F.PITCH] / 1000,
    hp: a[F.HP] / 10, mana: a[F.MANA] / 10, shieldHp: a[F.SHIELD_HP] / 10, shieldTime: a[F.SHIELD_T] / 100,
    mirrorTime: a[F.MIRROR_T] / 100, healTime: a[F.HEAL_T] / 100, healRate: a[F.HEAL_R] / 10,
    burnTime: a[F.BURN_T] / 100, burnDps: a[F.BURN_DPS] / 10, poisonTime: a[F.POISON_T] / 100,
    poisonDps: a[F.POISON_DPS] / 10, slowTime: a[F.SLOW_T] / 100, slowFactor: a[F.SLOW_F] / 100,
    castAnim: a[F.ANIM] / 100,
    alive: (flags & FLAG.ALIVE) !== 0, onGround: (flags & FLAG.GROUND) !== 0, frozen: (flags & FLAG.FROZEN) !== 0,
    invulnerable: (flags & FLAG.INVULN) !== 0, offline: (flags & FLAG.OFFLINE) !== 0,
    lastSpellId: a[F.SPELL] >= 0 ? SPELL_INDEX[a[F.SPELL]] || null : null,
    stats: a[F.STATS] || null,
  };
}

export function wrapAngle(a) {
  const t = Math.PI * 2;
  return a - t * Math.floor((a + Math.PI) / t);
}
