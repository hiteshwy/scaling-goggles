// Server-side validation of everything a client sends (DOM-free). Every parser returns null for malformed input.

import { PITCH_LIMIT } from '../shared/constants.js';
import { SPELLS } from '../shared/spells.js';
import { LIMITS, ROOM_ALPHABET } from './protocol.js';

const MAX_COORD = 1e4;
const fin = (v) => typeof v === 'number' && Number.isFinite(v);

export function sanitizeName(raw, fallback) {
  let s = typeof raw === 'string' ? raw.slice(0, 120) : '';
  s = s.replace(/<[^>]*>/g, '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g, ' ');
  s = s.replace(/[<>&"'`\\]/g, '').replace(/\s+/g, ' ').trim().slice(0, LIMITS.nameLength).trim();
  return s || fallback;
}

export function parseCode(raw) {
  if (typeof raw !== 'string') return null;
  const c = raw.trim().toUpperCase();
  if (c.length !== LIMITS.roomCodeLength) return null;
  for (let i = 0; i < c.length; i++) if (ROOM_ALPHABET.indexOf(c[i]) < 0) return null;
  return c;
}

export function parseInput(m) {
  if (!m || typeof m !== 'object') return null;
  if (!Number.isInteger(m.seq) || m.seq < 1 || m.seq > 2 ** 31) return null;
  if (!fin(m.mx) || !fin(m.mz) || !fin(m.yaw) || !fin(m.pitch)) return null;
  if (Math.abs(m.yaw) > 1e5) return null;
  return {
    seq: m.seq,
    mx: Math.max(-1, Math.min(1, m.mx)),
    mz: Math.max(-1, Math.min(1, m.mz)),
    jump: !!m.jump,
    yaw: m.yaw,
    pitch: Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, m.pitch)),
  };
}

function vec(v) {
  if (!v || typeof v !== 'object' || !fin(v.x) || !fin(v.y) || !fin(v.z)) return null;
  if (Math.abs(v.x) > MAX_COORD || Math.abs(v.y) > MAX_COORD || Math.abs(v.z) > MAX_COORD) return null;
  return { x: v.x, y: v.y, z: v.z };
}

export function parseCast(m) {
  if (!m || typeof m !== 'object') return null;
  if (!Number.isInteger(m.seq) || m.seq < 1 || m.seq > 2 ** 31) return null;
  if (typeof m.spellId !== 'string' || !Object.prototype.hasOwnProperty.call(SPELLS, m.spellId)) return null;
  let aim = null;
  if (m.aim) {
    const dir = vec(m.aim.dir);
    if (!dir || Math.hypot(dir.x, dir.y, dir.z) < 1e-6) return null;
    const origin = m.aim.origin ? vec(m.aim.origin) : null;
    if (m.aim.origin && !origin) return null;
    aim = origin ? { origin, dir } : { dir };
  }
  return { seq: m.seq, spellId: m.spellId, aim, t: fin(m.t) ? m.t : null };
}

export function parseFizzle(m) {
  if (!m || typeof m !== 'object' || !Number.isInteger(m.seq) || m.seq < 1 || m.seq > 2 ** 31) return null;
  return { seq: m.seq, spellId: null, aim: null, t: null, fizzle: true };
}
