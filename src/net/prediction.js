// Client-side prediction + server reconciliation for the local wizard (DOM-free).
//
// Exactness contract with the server (src/net/inputqueue.js): every input packet is exactly one movement step of
// TICK_DT, applied with the same pure stepMovement() on the same wall colliders. The server acknowledges the last
// input it consumed; the client takes the authoritative state at that ack, replays every later input and compares
// the result with what it is showing. With no outside forces the error is zero; knockback, blink, slow and
// separation arrive in the server state and the replay carries them forward.

import { stepMovement, wallColliders } from '../shared/movement.js';
import { TICK_DT } from '../shared/constants.js';

export const SNAP_DISTANCE = 2;      // errors above this snap instantly
export const DEADZONE = 0.02;        // errors below this are ignored (wire quantisation)
export const SMOOTH_TIME = 0.1;      // smaller corrections fade out over this long
const MAX_PENDING = 180;

function blank() {
  return {
    pos: { x: 0, y: 0, z: 0 }, vel: { x: 0, y: 0, z: 0 }, yaw: 0, pitch: 0, onGround: true, alive: true, frozen: false,
    slowTime: 0, slowFactor: 1,
  };
}

function load(dst, s) {
  dst.pos.x = s.x;
  dst.pos.y = s.y;
  dst.pos.z = s.z;
  dst.vel.x = s.vx;
  dst.vel.y = s.vy;
  dst.vel.z = s.vz;
  dst.yaw = s.yaw;
  dst.pitch = s.pitch;
  dst.onGround = s.onGround;
  dst.alive = s.alive;
  dst.frozen = s.frozen;
  dst.slowTime = s.slowTime;
  dst.slowFactor = s.slowFactor;
}

function copyEnt(dst, src) {
  dst.pos.x = src.pos.x;
  dst.pos.y = src.pos.y;
  dst.pos.z = src.pos.z;
  dst.vel.x = src.vel.x;
  dst.vel.y = src.vel.y;
  dst.vel.z = src.vel.z;
  dst.yaw = src.yaw;
  dst.pitch = src.pitch;
  dst.onGround = src.onGround;
  dst.alive = src.alive;
  dst.frozen = src.frozen;
  dst.slowTime = src.slowTime;
  dst.slowFactor = src.slowFactor;
}

export class Predictor {
  /** getZones: () => Map|Array of zones (ice walls become colliders, like the server's world.wallCols). */
  constructor(getZones) {
    this.getZones = getZones || (() => null);
    this.ent = blank();
    this.pending = [];
    this.seq = 0;
    this.offset = { x: 0, y: 0, z: 0 };
    this.ready = false;
    this.stats = { reconciles: 0, smoothed: 0, snaps: 0, maxError: 0, lastError: 0 };
    this._walls = [];
    this._tmp = blank();
    this._disp = blank();
  }

  reset() {
    this.ready = false;
    this.pending.length = 0;
    this.seq = 0;
    this.offset.x = this.offset.y = this.offset.z = 0;
  }

  /** Re-adopt the next authoritative state wholesale (respawn, blink, rejoin) but keep unacked inputs for replay. */
  resync() {
    this.ready = false;
    this.offset.x = this.offset.y = this.offset.z = 0;
  }

  _colliders() {
    return wallColliders(this.getZones(), this._walls);
  }

  _advance(ent, input, dt) {
    if (!ent.alive) return;
    if (ent.slowTime > 0) {
      ent.slowTime -= dt;
      if (ent.slowTime <= 0) {
        ent.slowTime = 0;
        ent.slowFactor = 1;
      }
    }
    stepMovement(ent, input, dt, this._walls);
  }

  /** Apply one input (exactly one server tick of movement) and remember it for replay. Returns the packet body. */
  step(input) {
    const rec = {
      seq: ++this.seq, mx: input.mx, mz: input.mz, jump: !!input.jump, yaw: input.yaw, pitch: input.pitch,
    };
    this.pending.push(rec);
    if (this.pending.length > MAX_PENDING) this.pending.shift();
    if (this.ready) {
      this._colliders();
      this._advance(this.ent, rec, TICK_DT);
    }
    return rec;
  }

  /**
   * Take an authoritative state `s` (decoded entity) as of input `ack` and re-derive the predicted state.
   * Returns 'init' | 'none' | 'smooth' | 'snap'.
   */
  reconcile(s, ack) {
    const p = this.pending;
    let drop = 0;
    while (drop < p.length && p[drop].seq <= ack) drop++;
    if (drop) p.splice(0, drop);

    const tmp = this._tmp;
    load(tmp, s);
    if (!this.ready) {
      this._colliders();
      for (let i = 0; i < p.length; i++) this._advance(tmp, p[i], TICK_DT);
      copyEnt(this.ent, tmp);
      this.offset.x = this.offset.y = this.offset.z = 0;
      this.ready = true;
      return 'init';
    }
    this._colliders();
    for (let i = 0; i < p.length; i++) this._advance(tmp, p[i], TICK_DT);

    const ent = this.ent;
    const ex = tmp.pos.x - ent.pos.x;
    const ey = tmp.pos.y - ent.pos.y;
    const ez = tmp.pos.z - ent.pos.z;
    const err = Math.hypot(ex, ey, ez);
    const st = this.stats;
    st.reconciles++;
    st.lastError = err;
    if (err > st.maxError) st.maxError = err;

    if (err > SNAP_DISTANCE) {
      copyEnt(ent, tmp);
      this.offset.x = this.offset.y = this.offset.z = 0;
      st.snaps++;
      return 'snap';
    }
    // non-positional state always follows the server (frozen, alive, slow); position only past the deadzone
    ent.alive = tmp.alive;
    ent.frozen = tmp.frozen;
    ent.slowTime = tmp.slowTime;
    ent.slowFactor = tmp.slowFactor;
    if (err <= DEADZONE) return 'none';
    copyEnt(ent, tmp);
    this.offset.x -= ex;
    this.offset.y -= ey;
    this.offset.z -= ez;
    st.smoothed++;
    return 'smooth';
  }

  /** Fade the visual correction offset. */
  decay(dt) {
    const k = Math.max(0, 1 - dt / SMOOTH_TIME);
    this.offset.x *= k;
    this.offset.y *= k;
    this.offset.z *= k;
  }

  /**
   * Presentation state: predicted state advanced by the partial tick `partialDt` under `input`, plus the smoothing
   * offset. Writes into `out` {pos, vel, onGround} and returns it.
   */
  display(partialDt, input, out) {
    const d = this._disp;
    copyEnt(d, this.ent);
    if (partialDt > 1e-5 && input && d.alive) {
      this._colliders();
      stepMovement(d, input, partialDt, this._walls);
    }
    out.pos.x = d.pos.x + this.offset.x;
    out.pos.y = d.pos.y + this.offset.y;
    out.pos.z = d.pos.z + this.offset.z;
    out.vel.x = d.vel.x;
    out.vel.y = d.vel.y;
    out.vel.z = d.vel.z;
    out.onGround = d.onGround;
    return out;
  }
}
