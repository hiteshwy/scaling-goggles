// Shared painting recipes ("hand-painted" vertex colour looks) used by arena, wizard and dummy builders.
import * as THREE from 'three';
import { PALETTE as P } from '../shared/constants.js';
import { C, fbm, smooth, clamp, paint } from './geo.js';

const _t = new THREE.Color();
const _m = new THREE.Color();

/** Mossy twilight stone with baked ground AO. Call AFTER the final transform (uses world coordinates). */
export function stonePaint(geo, { seed = 0, warm = 0.45, moss = 0.5, y0 = 0, tone = 1, ao = 0.45 } = {}) {
  return paint(geo, (x, y, z, nx, ny, nz, o) => {
    const n = fbm(x * 1.3 + seed * 7.1, y * 1.3, z * 1.3 + seed * 3.7, 3);
    _t.copy(C(P.stone)).lerp(C(P.stoneWarm), clamp(warm * 0.6 + (n - 0.5) * 1.5, 0, 1));
    o.copy(_t).multiplyScalar(tone * (0.8 + 0.34 * n));
    const cr = fbm(x * 4.3, y * 4.3 + seed, z * 4.3, 2);
    o.multiplyScalar(0.86 + 0.24 * cr);
    const h = y - y0;
    let m = smooth(0.35, 0.75, ny) * smooth(0.4, 0.66, fbm(x * 2.2 + seed, y * 2.2, z * 2.2, 3));
    m += (1 - smooth(0.05, 0.6, h)) * 0.75 * smooth(0.3, 0.6, fbm(x * 3 + seed, z * 3, 7.7, 2));
    _m.copy(C(P.moss)).lerp(C(P.grassLight), fbm(x * 1.7, z * 1.7, seed, 2) * 0.55);
    o.lerp(_m, clamp(m * moss, 0, 0.9));
    o.multiplyScalar((1 - ao * (1 - smooth(0, 0.75, h))) * (1 - 0.28 * Math.max(0, -ny)) * (1 + 0.1 * Math.max(0, ny)));
  });
}

/** Rock strata colours for an underside / hanging chunk. depth01: 0 at the rim, 1 at the tip. */
export function rockPaint(geo, { seed = 0, y0 = 0, depth = 16, warm = 0.4 } = {}) {
  return paint(geo, (x, y, z, nx, ny, nz, o) => {
    const d = clamp((y0 - y) / depth, 0, 1);
    const band = 0.5 + 0.5 * Math.sin(y * 1.6 + fbm(x * 0.35, y * 0.2, z * 0.35, 3) * 5.0 + seed);
    _t.copy(C(P.stoneDark)).lerp(C(P.stone), band * 0.7).lerp(C(P.stoneWarm), clamp(warm * 0.4 * (1 - d) + band * 0.12, 0, 1));
    _t.lerp(C(P.dirt), (1 - smooth(0.0, 0.14, d)) * 0.8);
    _t.lerp(C(P.dusk), smooth(0.25, 1.0, d) * 0.72);
    const cr = fbm(x * 1.1 + seed, y * 1.1, z * 1.1, 3);
    o.copy(_t).multiplyScalar(0.7 + 0.5 * cr);
    o.multiplyScalar(1 - 0.35 * Math.max(0, -ny) * 0.0 + 0.0);
    o.multiplyScalar(0.8 + 0.25 * Math.max(0, ny));
  });
}

export const GOLD = P.gold;
export function metalPaint(geo, { y0 = 0, tone = 1 } = {}) {
  return paint(geo, (x, y, z, nx, ny, nz, o) => {
    o.copy(C(P.woodDark)).lerp(C(P.stoneDark), 0.55).multiplyScalar(tone * (0.85 + 0.3 * fbm(x * 5, y * 5, z * 5, 2)));
    o.multiplyScalar(1 - 0.35 * (1 - smooth(0, 0.4, y - y0)));
  });
}
