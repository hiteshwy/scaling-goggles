// Snapshot interpolation for remote entities (DOM-free). Samples are stamped with server time; the caller samples
// at (estimated server time - INTERP_DELAY). Between samples position lerps and yaw takes the shortest arc; past
// the newest sample it extrapolates along velocity for at most MAX_EXTRAPOLATE seconds; large jumps (blink,
// respawn) are never smoothed.

import { wrapAngle } from './protocol.js';

export const MAX_EXTRAPOLATE = 0.1;
export const TELEPORT_DISTANCE = 3;
const MAX_SAMPLES = 32;

export class Track {
  constructor() {
    this.samples = [];
  }

  clear() {
    this.samples.length = 0;
  }

  get length() {
    return this.samples.length;
  }

  get last() {
    return this.samples.length ? this.samples[this.samples.length - 1] : null;
  }

  push(t, x, y, z, vx, vy, vz, yaw, pitch) {
    const s = this.samples;
    const prev = s.length ? s[s.length - 1] : null;
    if (prev && t <= prev.t) return;
    const jump = !!prev && Math.hypot(x - prev.x, y - prev.y, z - prev.z) > TELEPORT_DISTANCE;
    s.push({ t, x, y, z, vx, vy, vz, yaw, pitch, jump });
    if (s.length > MAX_SAMPLES) s.shift();
  }

  /** Marks the next push as a discontinuity (used on respawn when the jump may be shorter than the threshold). */
  markDiscontinuity() {
    const prev = this.last;
    if (prev) prev.cut = true;
  }

  sample(t, out) {
    const s = this.samples;
    const n = s.length;
    if (n === 0) return false;
    const first = s[0];
    if (t <= first.t) return copy(first, out);
    const last = s[n - 1];
    if (t >= last.t) {
      const dt = Math.min(t - last.t, MAX_EXTRAPOLATE);
      out.x = last.x + last.vx * dt;
      out.y = last.y + last.vy * dt;
      out.z = last.z + last.vz * dt;
      out.vx = last.vx;
      out.vy = last.vy;
      out.vz = last.vz;
      out.yaw = last.yaw;
      out.pitch = last.pitch;
      return true;
    }
    let i = n - 1;
    while (i > 0 && s[i - 1].t > t) i--;
    const b = s[i];
    const a = s[i - 1];
    if (b.jump || a.cut) return copy(a, out);
    const f = (t - a.t) / (b.t - a.t);
    out.x = a.x + (b.x - a.x) * f;
    out.y = a.y + (b.y - a.y) * f;
    out.z = a.z + (b.z - a.z) * f;
    out.vx = a.vx + (b.vx - a.vx) * f;
    out.vy = a.vy + (b.vy - a.vy) * f;
    out.vz = a.vz + (b.vz - a.vz) * f;
    out.yaw = a.yaw + wrapAngle(b.yaw - a.yaw) * f;
    out.pitch = a.pitch + (b.pitch - a.pitch) * f;
    return true;
  }
}

function copy(s, out) {
  out.x = s.x;
  out.y = s.y;
  out.z = s.z;
  out.vx = s.vx;
  out.vy = s.vy;
  out.vz = s.vz;
  out.yaw = s.yaw;
  out.pitch = s.pitch;
  return true;
}

/** Smoothed estimate of server time from snapshot arrivals (clock offset EMA; snaps on large steps). */
export class ServerClock {
  constructor() {
    this.offset = 0;
    this.ready = false;
  }

  reset() {
    this.ready = false;
    this.offset = 0;
  }

  /** serverTime: snapshot stamp (s); localNow: local clock at arrival (s). */
  observe(serverTime, localNow) {
    const o = serverTime - localNow;
    if (!this.ready || Math.abs(o - this.offset) > 0.5) {
      this.offset = o;
      this.ready = true;
    } else {
      // arrivals are never early, so pull quickly toward smaller offsets (fresher packets) and slowly toward larger
      this.offset += (o - this.offset) * (o < this.offset ? 0.15 : 0.03);
    }
  }

  now(localNow) {
    return localNow + this.offset;
  }
}
