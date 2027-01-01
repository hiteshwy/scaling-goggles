// Collision primitives shared by movement.js and world.js (isomorphic, allocation-free in hot paths).
// A collider is a plain object { type: 0 cylinder | 1 box, x, z, r, hw, hd, c, s, br, y0, y1, ... }.
// Box local axes follow three.js yaw: local +x = (cos rot, -sin rot), local +z = (sin rot, cos rot).
// Colliders from ARENA sit on groundHeight(x, z); ice walls are built from zones (zoneToCollider).

import { ARENA, groundHeight } from './arena.js';

export const ENTITY_RADIUS = 0.5; // ray/projectile hit radius of a wizard or dummy

const DAIS_TOP = ARENA.dais.h;

export function makeCylinder(x, z, r, y0, y1) {
  return { type: 0, x, z, r, hw: r, hd: r, c: 1, s: 0, br: r, y0, y1, zoneId: null };
}

export function makeBox(x, z, hw, hd, rot, y0, y1) {
  return {
    type: 1, x, z, r: 0, hw, hd, c: Math.cos(rot), s: Math.sin(rot), br: Math.hypot(hw, hd), y0, y1, zoneId: null,
  };
}

/** Collider for an ice-wall zone (width along local x, thickness along local z). Cached on the zone. */
export function zoneToCollider(zone) {
  let col = zone._col;
  if (!col) {
    col = makeBox(zone.pos.x, zone.pos.z, zone.width / 2, zone.thickness / 2, zone.yaw, zone.pos.y, zone.pos.y + zone.height);
    col.zoneId = zone.id;
    zone._col = col;
  }
  return col;
}

export const STATIC_COLLIDERS = ARENA.colliders.map((c) => {
  const gh = groundHeight(c.x, c.z);
  const base = Number.isFinite(gh) ? gh : 0;
  return c.type === 'box'
    ? makeBox(c.x, c.z, c.hw, c.hd, c.rot || 0, base, base + c.h)
    : makeCylinder(c.x, c.z, c.r, base, base + c.h);
});

/**
 * Push a circle (centre px,pz radius r) out of a collider. Returns true when it overlapped; the corrected
 * centre and the push normal are written to out {x, z, nx, nz}.
 */
export function pushOutCircle(col, px, pz, r, out) {
  if (col.type === 0) {
    const dx = px - col.x;
    const dz = pz - col.z;
    const R = col.r + r;
    const d2 = dx * dx + dz * dz;
    if (d2 >= R * R) return false;
    const d = Math.sqrt(d2);
    const nx = d > 1e-6 ? dx / d : 1;
    const nz = d > 1e-6 ? dz / d : 0;
    out.x = col.x + nx * R;
    out.z = col.z + nz * R;
    out.nx = nx;
    out.nz = nz;
    return true;
  }
  const dx = px - col.x;
  const dz = pz - col.z;
  const lx = dx * col.c - dz * col.s;
  const lz = dx * col.s + dz * col.c;
  const cx = lx < -col.hw ? -col.hw : lx > col.hw ? col.hw : lx;
  const cz = lz < -col.hd ? -col.hd : lz > col.hd ? col.hd : lz;
  const ex = lx - cx;
  const ez = lz - cz;
  const d2 = ex * ex + ez * ez;
  if (d2 >= r * r && d2 > 0) return false;
  let nlx;
  let nlz;
  let tx;
  let tz;
  if (d2 > 1e-12) {
    const d = Math.sqrt(d2);
    nlx = ex / d;
    nlz = ez / d;
    tx = cx + nlx * r;
    tz = cz + nlz * r;
  } else {
    // centre inside the box: exit through the nearest face
    const penX = col.hw - Math.abs(lx);
    const penZ = col.hd - Math.abs(lz);
    if (penX < penZ) {
      nlx = lx >= 0 ? 1 : -1;
      nlz = 0;
      tx = nlx * (col.hw + r);
      tz = lz;
    } else {
      nlx = 0;
      nlz = lz >= 0 ? 1 : -1;
      tx = lx;
      tz = nlz * (col.hd + r);
    }
  }
  out.x = col.x + tx * col.c + tz * col.s;
  out.z = col.z - tx * col.s + tz * col.c;
  out.nx = nlx * col.c + nlz * col.s;
  out.nz = -nlx * col.s + nlz * col.c;
  return true;
}

/** True when a circle overlaps the collider footprint (no output). */
export function circleOverlaps(col, px, pz, r) {
  const dx = px - col.x;
  const dz = pz - col.z;
  if (col.type === 0) {
    const R = col.r + r;
    return dx * dx + dz * dz < R * R;
  }
  const lx = dx * col.c - dz * col.s;
  const lz = dx * col.s + dz * col.c;
  const cx = lx < -col.hw ? -col.hw : lx > col.hw ? col.hw : lx;
  const cz = lz < -col.hd ? -col.hd : lz > col.hd ? col.hd : lz;
  const ex = lx - cx;
  const ez = lz - cz;
  return ex * ex + ez * ez < r * r || (ex === 0 && ez === 0);
}

/**
 * Ray vs vertical capped cylinder. Writes out {t, nx, ny, nz} and returns true for the nearest entry within
 * [0, maxT]. A ray that starts inside reports t = 0.
 */
export function rayVsVCylinder(ox, oy, oz, dx, dy, dz, maxT, cx, cz, R, y0, y1, out) {
  const rx = ox - cx;
  const rz = oz - cz;
  const a = dx * dx + dz * dz;
  const c = rx * rx + rz * rz - R * R;
  let bestT = Infinity;
  let nx = 0;
  let ny = 0;
  let nz = 0;
  if (c <= 0) {
    if (oy >= y0 && oy <= y1) {
      const d = Math.sqrt(rx * rx + rz * rz);
      out.t = 0;
      out.nx = d > 1e-6 ? rx / d : 0;
      out.ny = d > 1e-6 ? 0 : 1;
      out.nz = d > 1e-6 ? rz / d : 0;
      return true;
    }
  } else if (a > 1e-12) {
    const b = rx * dx + rz * dz;
    const disc = b * b - a * c;
    if (disc >= 0 && b < 0) {
      const t = (-b - Math.sqrt(disc)) / a;
      if (t >= 0 && t <= maxT) {
        const y = oy + dy * t;
        if (y >= y0 && y <= y1) {
          bestT = t;
          nx = (rx + dx * t) / R;
          nz = (rz + dz * t) / R;
        }
      }
    }
  }
  if (dy < -1e-9 && oy > y1) {
    const t = (y1 - oy) / dy;
    if (t < bestT && t <= maxT) {
      const px = rx + dx * t;
      const pz = rz + dz * t;
      if (px * px + pz * pz <= R * R) {
        bestT = t;
        nx = 0;
        ny = 1;
        nz = 0;
      }
    }
  } else if (dy > 1e-9 && oy < y0) {
    const t = (y0 - oy) / dy;
    if (t < bestT && t <= maxT) {
      const px = rx + dx * t;
      const pz = rz + dz * t;
      if (px * px + pz * pz <= R * R) {
        bestT = t;
        nx = 0;
        ny = -1;
        nz = 0;
      }
    }
  }
  if (bestT === Infinity) return false;
  out.t = bestT;
  out.nx = nx;
  out.ny = ny;
  out.nz = nz;
  return true;
}

/** Swept sphere (radius rad) vs collider, approximated by the Minkowski-expanded shape. */
export function rayVsCollider(col, ox, oy, oz, dx, dy, dz, maxT, rad, out) {
  if (col.type === 0) {
    return rayVsVCylinder(ox, oy, oz, dx, dy, dz, maxT, col.x, col.z, col.r + rad, col.y0 - rad, col.y1 + rad, out);
  }
  const rx = ox - col.x;
  const rz = oz - col.z;
  const lox = rx * col.c - rz * col.s;
  const loz = rx * col.s + rz * col.c;
  const ldx = dx * col.c - dz * col.s;
  const ldz = dx * col.s + dz * col.c;
  const hx = col.hw + rad;
  const hz = col.hd + rad;
  const y0 = col.y0 - rad;
  const y1 = col.y1 + rad;
  let tMin = 0;
  let tMax = maxT;
  let axis = -1;
  let sign = 0;
  // x slab
  if (Math.abs(ldx) < 1e-9) {
    if (lox < -hx || lox > hx) return false;
  } else {
    let t1 = (-hx - lox) / ldx;
    let t2 = (hx - lox) / ldx;
    let sg = -1;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
      sg = 1;
    }
    if (t1 > tMin) {
      tMin = t1;
      axis = 0;
      sign = sg;
    }
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return false;
  }
  // z slab
  if (Math.abs(ldz) < 1e-9) {
    if (loz < -hz || loz > hz) return false;
  } else {
    let t1 = (-hz - loz) / ldz;
    let t2 = (hz - loz) / ldz;
    let sg = -1;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
      sg = 1;
    }
    if (t1 > tMin) {
      tMin = t1;
      axis = 1;
      sign = sg;
    }
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return false;
  }
  // y slab
  if (Math.abs(dy) < 1e-9) {
    if (oy < y0 || oy > y1) return false;
  } else {
    let t1 = (y0 - oy) / dy;
    let t2 = (y1 - oy) / dy;
    let sg = -1;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
      sg = 1;
    }
    if (t1 > tMin) {
      tMin = t1;
      axis = 2;
      sign = sg;
    }
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return false;
  }
  out.t = tMin;
  if (axis === 0) {
    out.nx = sign * col.c;
    out.ny = 0;
    out.nz = -sign * col.s;
  } else if (axis === 1) {
    out.nx = sign * col.s;
    out.ny = 0;
    out.nz = sign * col.c;
  } else if (axis === 2) {
    out.nx = 0;
    out.ny = sign;
    out.nz = 0;
  } else {
    out.nx = -dx;
    out.ny = -dy;
    out.nz = -dz;
  }
  return true;
}

/** Swept sphere vs the walkable ground (island, dais, stairs). Marches in small steps near the surface. */
export function rayVsGround(ox, oy, oz, dx, dy, dz, maxT, rad, out) {
  let t = 0;
  if (oy - rad > DAIS_TOP + 0.02) {
    if (dy >= -1e-9) return false;
    t = (oy - rad - DAIS_TOP) / -dy;
    if (t > maxT) return false;
    t = Math.max(0, t - 0.05);
  }
  const STEP = 0.2;
  let prev = t;
  for (; ; t += STEP) {
    if (t > maxT) t = maxT;
    const x = ox + dx * t;
    const z = oz + dz * t;
    const y = oy + dy * t - rad;
    if (y <= groundHeight(x, z)) {
      let lo = prev;
      let hi = t;
      if (t > 0 && lo < hi) {
        for (let i = 0; i < 6; i++) {
          const mid = (lo + hi) * 0.5;
          if (oy + dy * mid - rad <= groundHeight(ox + dx * mid, oz + dz * mid)) hi = mid;
          else lo = mid;
        }
      }
      out.t = hi;
      out.nx = 0;
      out.ny = 1;
      out.nz = 0;
      return true;
    }
    if (t >= maxT) return false;
    prev = t;
  }
}
