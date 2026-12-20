// Pure character movement (used by World.step and by client-side prediction).
// stepMovement(entity, input, dt, extraColliders?) mutates entity.{pos, vel, yaw, pitch, onGround}.
// Entity fields read: slowTime, slowFactor, frozen. extraColliders = array of colliders from collision.js
// (ice walls: see wallColliders). Knockback is plain velocity above MOVE_SPEED that decays with friction.
// The sim is substepped (<= 0.2 m per substep) so results are stable at 30 and 60 Hz.

import { groundHeight } from './arena.js';
import {
  PLAYER_RADIUS, PLAYER_HEIGHT, MOVE_SPEED, AIR_CONTROL, GROUND_ACCEL, GROUND_FRICTION, JUMP_SPEED, GRAVITY,
  STEP_HEIGHT, PITCH_LIMIT,
} from './constants.js';
import { STATIC_COLLIDERS, pushOutCircle, zoneToCollider } from './collision.js';

export { zoneToCollider };

const MAX_FALL_SPEED = 45;
const KNOCK_FRICTION_GROUND = GROUND_FRICTION * 0.45;
const KNOCK_FRICTION_AIR = 0.5;
const _push = { x: 0, z: 0, nx: 0, nz: 0 };

/** Fill `out` with the colliders of all ice-wall zones in a zones Map/array (allocation-free after warm-up). */
export function wallColliders(zones, out) {
  out.length = 0;
  if (!zones) return out;
  if (Array.isArray(zones)) {
    for (let i = 0; i < zones.length; i++) if (zones[i].kind === 'icewall') out.push(zoneToCollider(zones[i]));
  } else {
    zones.forEach((z) => {
      if (z.kind === 'icewall') out.push(zoneToCollider(z));
    });
  }
  return out;
}

function resolveList(e, list) {
  const pos = e.pos;
  const vel = e.vel;
  for (let i = 0; i < list.length; i++) {
    const col = list[i];
    if (pos.y >= col.y1 - 0.02 || pos.y + PLAYER_HEIGHT <= col.y0) continue;
    const dx = pos.x - col.x;
    const dz = pos.z - col.z;
    const reach = col.br + PLAYER_RADIUS;
    if (dx * dx + dz * dz > reach * reach) continue;
    if (!pushOutCircle(col, pos.x, pos.z, PLAYER_RADIUS, _push)) continue;
    pos.x = _push.x;
    pos.z = _push.z;
    const vn = vel.x * _push.nx + vel.z * _push.nz;
    if (vn < 0) {
      vel.x -= vn * _push.nx;
      vel.z -= vn * _push.nz;
    }
  }
}

function resolveAll(e, extra) {
  for (let pass = 0; pass < 2; pass++) {
    resolveList(e, STATIC_COLLIDERS);
    if (extra) resolveList(e, extra);
  }
}

export function stepMovement(e, input, dt, extraColliders) {
  const pos = e.pos;
  const vel = e.vel;
  if (input) {
    if (Number.isFinite(input.yaw)) e.yaw = input.yaw;
    if (Number.isFinite(input.pitch)) e.pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, input.pitch));
  }
  const frozen = !!e.frozen;
  let mx = input && !frozen && Number.isFinite(input.mx) ? input.mx : 0;
  let mz = input && !frozen && Number.isFinite(input.mz) ? input.mz : 0;
  const ml = Math.hypot(mx, mz);
  if (ml > 1) {
    mx /= ml;
    mz /= ml;
  }
  const sy = Math.sin(e.yaw);
  const cy = Math.cos(e.yaw);
  // forward = (-sin, -cos), right = (cos, -sin)
  const wx = mx * cy - mz * sy;
  const wz = -mx * sy - mz * cy;
  const cap = MOVE_SPEED * (e.slowTime > 0 && e.slowFactor > 0 ? e.slowFactor : 1);
  const grounded0 = !!e.onGround;

  // horizontal velocity
  const speed0 = Math.hypot(vel.x, vel.z);
  if (speed0 > cap * 1.05 + 0.3) {
    // knockback / overspeed: decay with friction, input may only steer
    const k = Math.exp(-(grounded0 ? KNOCK_FRICTION_GROUND : KNOCK_FRICTION_AIR) * dt);
    vel.x *= k;
    vel.z *= k;
    const steer = GROUND_ACCEL * 0.25 * dt * (grounded0 ? 1 : AIR_CONTROL);
    vel.x += wx * steer;
    vel.z += wz * steer;
    const sp = Math.hypot(vel.x, vel.z);
    const lim = speed0 * k;
    if (sp > lim && sp > 1e-9) {
      vel.x *= lim / sp;
      vel.z *= lim / sp;
    }
  } else {
    const accel = (grounded0 ? GROUND_ACCEL : GROUND_ACCEL * AIR_CONTROL) * dt;
    const tx = wx * cap;
    const tz = wz * cap;
    let ddx = tx - vel.x;
    let ddz = tz - vel.z;
    const dl = Math.hypot(ddx, ddz);
    if (dl <= accel) {
      vel.x = tx;
      vel.z = tz;
    } else {
      ddx /= dl;
      ddz /= dl;
      vel.x += ddx * accel;
      vel.z += ddz * accel;
    }
  }

  if (grounded0 && input && input.jump && !frozen) {
    vel.y = JUMP_SPEED;
    e.onGround = false;
  }

  const dist = Math.hypot(vel.x, vel.z) * dt;
  const n = Math.max(1, Math.min(12, Math.ceil(dist / 0.2)));
  const h = dt / n;
  let grounded = !!e.onGround;
  for (let i = 0; i < n; i++) {
    vel.y -= GRAVITY * h;
    if (vel.y < -MAX_FALL_SPEED) vel.y = -MAX_FALL_SPEED;
    pos.y += vel.y * h;

    const nx = pos.x + vel.x * h;
    const nz = pos.z + vel.z * h;
    const reach = pos.y + STEP_HEIGHT;
    if (groundHeight(nx, nz) <= reach) {
      pos.x = nx;
      pos.z = nz;
    } else if (groundHeight(nx, pos.z) <= reach) {
      pos.x = nx;
      vel.z = 0;
    } else if (groundHeight(pos.x, nz) <= reach) {
      pos.z = nz;
      vel.x = 0;
    } else {
      vel.x = 0;
      vel.z = 0;
    }

    const gh = groundHeight(pos.x, pos.z);
    if (gh > -Infinity) {
      if (vel.y <= 0 && pos.y <= gh + 1e-4) {
        pos.y = gh;
        vel.y = 0;
        grounded = true;
      } else if (grounded && vel.y <= 0 && pos.y - gh <= STEP_HEIGHT) {
        pos.y = gh;
        vel.y = 0;
      } else {
        grounded = false;
      }
    } else {
      grounded = false;
    }
    resolveAll(e, extraColliders);
  }
  e.onGround = grounded;
  return e;
}
