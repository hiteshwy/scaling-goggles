// Server-side input scheduling for one human wizard (DOM-free).
//
// Scheme: each input packet is one movement step of exactly TICK_DT (the client's dt field is ignored), applied
// with stepMovement in order. Per server tick the queue's oldest input becomes the world's own movement step
// (world.step runs stepMovement for every entity); when a client has a backlog and has earlier "banked" a missed
// tick, up to LIMITS.maxExtraSteps more inputs are stepped directly first. A tick with no input skips the entity's
// movement (restoreMotion undoes the world's step), so server and client always apply the same sequence of steps
// and reconciliation has nothing to correct. Credit is only earned by missing ticks, which bounds speed hacks to
// real time plus LIMITS.maxCreditTicks of burst.

import { stepMovement } from '../shared/movement.js';
import { TICK_DT } from '../shared/constants.js';
import { LIMITS } from './protocol.js';

export const STEP = 0;   // world.step applies this tick's input
export const SKIP = 1;   // no input arrived: movement is undone after world.step
export const IDLE = 2;   // client silent for a while: world.step runs with neutral input

export class InputQueue {
  constructor() {
    this.queue = [];
    this.credit = 0;
    this.starved = 0;
    this.ack = 0;
    this.lastSeq = 0;
  }

  /** rec: validated {seq, mx, mz, jump, yaw, pitch}. Returns false when dropped as stale or absurdly ahead. */
  push(rec) {
    if (rec.seq <= this.lastSeq || rec.seq > this.lastSeq + 1000) return false;
    this.lastSeq = rec.seq;
    this.queue.push(rec);
    return true;
  }

  clear() {
    this.queue.length = 0;
    this.starved = 0;
  }

  /** Consume this tick's inputs for entity e. Returns STEP, SKIP or IDLE. */
  begin(world, e) {
    const q = this.queue;
    if (q.length === 0) {
      this.starved++;
      this.credit = Math.min(LIMITS.maxCreditTicks, this.credit + 1);
      if (this.starved >= LIMITS.idleTicks) {
        world.setInput(e.id, { mx: 0, mz: 0, jump: false, yaw: e.input.yaw, pitch: e.input.pitch });
        return IDLE;
      }
      return SKIP;
    }
    this.starved = 0;
    while (q.length > LIMITS.maxQueuedInputs) this.ack = q.shift().seq;
    let n = 1;
    while (n <= LIMITS.maxExtraSteps && q.length > n && this.credit >= 1) {
      n++;
      this.credit -= 1;
    }
    for (let i = 1; i < n; i++) {
      const inp = q.shift();
      if (e.alive) stepMovement(e, inp, TICK_DT, world.wallCols);
      this.ack = inp.seq;
    }
    const last = q.shift();
    this.ack = last.seq;
    world.setInput(e.id, last);
    return STEP;
  }
}

/** Save the movement-owned fields before world.step for an entity whose tick is skipped. */
export function saveMotion(e, out) {
  out.x = e.pos.x;
  out.y = e.pos.y;
  out.z = e.pos.z;
  out.vx = e.vel.x;
  out.vy = e.vel.y;
  out.vz = e.vel.z;
  out.onGround = e.onGround;
  return out;
}

/** Undo the world's movement step; `knocked` keeps the new velocity when an impulse landed during the step. */
export function restoreMotion(e, m, knocked) {
  if (!e.alive) return;
  e.pos.x = m.x;
  e.pos.y = m.y;
  e.pos.z = m.z;
  if (knocked) return;
  e.vel.x = m.vx;
  e.vel.y = m.vy;
  e.vel.z = m.vz;
  e.onGround = m.onGround;
}
