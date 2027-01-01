// Ruined-temple props: pillars, arches, walls, statues, braziers, crystals. Every piece is pushed into
// merge buckets (B.stone: vertex-coloured toon, B.glow: emissive) so the whole set costs 2 draw calls.
import * as THREE from 'three';
import { PALETTE as P } from '../shared/constants.js';
import {
  C, TAU, rng, noise3, fbm, smooth, clamp, lathe, taper, limb, sphere, rbox, slab, tube, blob, crystal, xf,
  paint, vcol, gradient, bakeAO, bakeLight, jitter, finish,
} from './geo.js';
import { stonePaint, metalPaint } from './look.js';

const _c = new THREE.Color();

function addStone(B, geo, o = {}) {
  stonePaint(geo, o);
  B.stone.push(geo);
}

function flute(geo, y0, y1, n = 8, depth = 0.045) {
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    const w = smooth(y0, y0 + 0.25, y) * (1 - smooth(y1 - 0.25, y1, y));
    if (w <= 0) continue;
    const k = 1 + depth * w * Math.cos(Math.atan2(p.getZ(i), p.getX(i)) * n);
    p.setX(i, p.getX(i) * k);
    p.setZ(i, p.getZ(i) * k);
  }
  geo.computeVertexNormals();
}

function rubble(B, x, z, y0, count, spread, size, seed) {
  const rnd = rng(seed);
  for (let i = 0; i < count; i++) {
    const a = rnd() * TAU, d = spread * (0.6 + rnd() * 0.7), s = size * (0.5 + rnd() * 0.8);
    const g = blob(s, seed + i * 3, { detail: 1, squash: 0.65, amp: 0.35 });
    xf(g, { x: x + Math.cos(a) * d, y: y0 + s * 0.35, z: z + Math.sin(a) * d, ry: rnd() * TAU, rz: (rnd() - 0.5) * 0.4 });
    addStone(B, finish(g, { flat: true }), { seed: seed + i, y0, moss: 0.4 });
  }
}

/** Fluted column with base and capital. `rs` scales the radius (arch legs). Broken columns end in a ragged cut. */
export function pillar(B, x, z, h, broken, seed, y0 = 0, rs = 1) {
  const prof = broken
    ? [[0, 0], [0.9, 0], [0.9, 0.16], [0.76, 0.26], [0.64, 0.34], [0.62, 0.42], [0.63, 0.9], [0.6, h * 0.8], [0.58, h], [0, h]]
    : [[0, 0], [0.9, 0], [0.9, 0.16], [0.76, 0.26], [0.64, 0.34], [0.62, 0.42], [0.64, 1.4], [0.6, h * 0.6], [0.56, h - 0.8],
      [0.52, h - 0.72], [0.62, h - 0.66], [0.58, h - 0.58], [0.7, h - 0.5], [0.84, h - 0.36], [0.9, h - 0.26], [0.9, h - 0.2], [0, h - 0.2]];
  const g = lathe(prof.map((q) => [q[0] * rs, q[1]]), 36);
  if (broken) {
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      if (p.getY(i) > h - 0.001) {
        const j = fbm(p.getX(i) * 3.1 + seed, p.getZ(i) * 3.1, seed, 2);
        p.setY(i, h - j * 0.38 * (0.4 + Math.hypot(p.getX(i), p.getZ(i)) / (0.6 * rs)));
      }
    }
  }
  flute(g, 0.5, broken ? h - 0.05 : h - 0.85);
  xf(g, { x, y: y0, z });
  addStone(B, g, { seed, y0, moss: broken ? 0.75 : 0.55 });
  if (!broken) {
    const ab = rbox(1.75 * rs, 0.22, 1.75 * rs, 0.05);
    xf(ab, { x, y: y0 + h - 0.11, z, ry: 0.0 });
    addStone(B, ab, { seed: seed + 5, y0, moss: 0.35, warm: 0.7 });
    // Faint rune band: magic is the brightest thing in the arena.
    const band = lathe([[0.64 * rs, h * 0.5], [0.67 * rs, h * 0.5 + 0.015], [0.67 * rs, h * 0.5 + 0.075], [0.64 * rs, h * 0.5 + 0.09]], 36);
    xf(band, { x, y: y0, z });
    vcol(band, C('#7fe7ff'));
    paint(band, (px, py, pz, nx, ny, nz, o) => {
      const a = Math.atan2(pz - z, px - x);
      o.multiplyScalar(1.5 * (0.5 + 0.5 * Math.max(0, Math.sin(a * 12))));
    });
    B.glow.push(band);
  } else {
    const rnd = rng(seed + 70);
    const a = rnd() * TAU;
    const drum = taper(0.58 * rs, 0.58 * rs, 0.75, 16, 2);
    xf(drum, { x: x + Math.cos(a) * 1.5, y: y0 + 0.58 * rs, z: z + Math.sin(a) * 1.5, rz: Math.PI / 2, ry: a + 0.6 });
    jitter(drum, 0.015, 3, seed);
    addStone(B, drum, { seed: seed + 9, y0, moss: 0.6 });
    rubble(B, x, z, y0, 4, 1.15 * rs, 0.26, seed + 33);
  }
}

/** Elliptical voussoir arch between two pillars. Local frame: span along x, thickness along z. */
export function arch(B, { cx, cz, ry, halfSpan, legR, legH, seed, dropBlock = -1 }) {
  const t = legR * 1.7, depth = legR * 1.9;
  const aIn = halfSpan - t / 2, aOut = halfSpan + t / 2, bIn = 1.0, bOut = 1.0 + t;
  const N = 13;
  const rnd = rng(seed);
  for (let i = 0; i < N; i++) {
    const t0 = (i / N) * Math.PI, t1 = ((i + 1) / N) * Math.PI;
    const g0 = 0.012;
    const P0 = [Math.cos(t0 + g0) * aIn, Math.sin(t0 + g0) * bIn], P1 = [Math.cos(t0 + g0) * aOut, Math.sin(t0 + g0) * bOut];
    const P2 = [Math.cos(t1 - g0) * aOut, Math.sin(t1 - g0) * bOut], P3 = [Math.cos(t1 - g0) * aIn, Math.sin(t1 - g0) * bIn];
    const key = i === (N - 1) / 2;
    const tone = 0.9 + rnd() * 0.25, warm = 0.3 + rnd() * 0.5;
    if (i === dropBlock) {
      // Fallen voussoir lying beside the arch.
      const g = rbox(0.8, 0.5, depth * 0.9, 0.05);
      const s = rnd() > 0.5 ? 1 : -1;
      xf(g, { x: s * (halfSpan + legR + 1.1), y: 0.25, z: legR * 2.3, ry: (rnd() - 0.5) * 1.2, rz: (rnd() - 0.5) * 0.2 });
      g.rotateY(ry);
      g.translate(cx, 0, cz);
      addStone(B, g, { seed: seed + i, y0: 0, moss: 0.7 });
      continue;
    }
    const d = depth * (key ? 1.08 : 0.94 + rnd() * 0.08);
    const g = slab(key ? [P0, [P1[0], P1[1] + 0.12], [P2[0], P2[1] + 0.12], P3] : [P0, P1, P2, P3], d, 0.035);
    g.translate(0, legH, 0);
    g.rotateY(ry);
    g.translate(cx, 0, cz);
    addStone(B, g, { seed: seed + i * 3, y0: 0, ao: 0, moss: 0.35, tone, warm });
  }
}

/** Mossy block wall that exactly fills the collider box (hw, hd, rot, h) with a broken top edge. */
function wall(B, c, idx) {
  const rnd = rng(900 + idx);
  const rows = Math.max(3, Math.round(c.h / 0.4));
  const rh = [];
  let sum = 0;
  for (let r = 0; r < rows; r++) { const v = 0.8 + rnd() * 0.45; rh.push(v); sum += v; }
  const L = c.hw * 2;
  let y = 0;
  const heightAt = (u) => c.h * (1 - 0.42 * smooth(0.45, 1.0, Math.abs(u) / c.hw) * (0.5 + noise3(u * 1.7 + idx * 5, 3.3, idx) * 0.9));
  const parts = [];
  for (let r = 0; r < rows; r++) {
    const bh = (rh[r] / sum) * c.h;
    let u = -c.hw + (r % 2 ? 0.45 : 0);
    // The first block of staggered rows starts mid-block so the bond alternates.
    while (u < c.hw - 0.05) {
      const bw = Math.min(0.75 + rnd() * 0.65, c.hw - u);
      const um = u + bw / 2;
      const top = y + bh;
      const keep = r === rows - 1 ? top <= heightAt(um) + bh * 0.9 && rnd() > 0.18 : y + bh * 0.4 < heightAt(um);
      if (keep && bw > 0.12) {
        const d = c.hd * 2 * (0.9 + rnd() * 0.1);
        const g = rbox(bw * 0.96, bh * 0.96, d, 0.045);
        xf(g, { x: um + (rnd() - 0.5) * 0.04, y: y + bh / 2, z: (rnd() - 0.5) * c.hd * 0.2, ry: (rnd() - 0.5) * 0.05 });
        parts.push(g);
      }
      u += bw;
    }
    y += bh;
  }
  // Capstone slab on the tallest section so the silhouette reaches the collider height.
  const cap = rbox(1.1, 0.14, c.hd * 2.15, 0.05);
  xf(cap, { x: 0.0, y: c.h + 0.0, z: 0 });
  parts.push(cap);
  for (const g of parts) {
    g.rotateY(c.rot);
    g.translate(c.x, 0, c.z);
    addStone(B, g, { seed: idx * 5 + Math.floor(g.attributes.position.getX(0) * 3), y0: 0, moss: 0.65, warm: 0.4 + rnd() * 0.4 });
  }
  rubble(B, c.x, c.z, 0, 4, c.hw * 0.9, 0.22, 600 + idx);
}

/** Robed guardian statue facing +z. side=+1/-1 mirrors which hand holds the staff. */
function statue(B, c, side, idx) {
  const y0 = 1.2;
  const x = c.x, z = c.z, parts = [];
  const rnd = rng(300 + idx);
  // Pedestal.
  parts.push(xf(taper(0.9, 0.86, 0.3, 8), { x, y: y0, z }));
  parts.push(xf(taper(0.74, 0.7, 0.62, 8), { x, y: y0 + 0.3, z }));
  parts.push(xf(taper(0.82, 0.78, 0.1, 8), { x, y: y0 + 0.9, z }));
  const by = y0 + 1.0;
  // Robe with a flared hem and a drape fold.
  const robe = lathe([[0, 0], [0.66, 0], [0.64, 0.12], [0.55, 0.5], [0.42, 1.0], [0.34, 1.5], [0.36, 1.82], [0.32, 2.05], [0.17, 2.18], [0.13, 2.3], [0, 2.3]], 28);
  flute(robe, 0.2, 1.8, 7, 0.06);
  parts.push(xf(robe, { x, y: by, z }));
  // Mantle over the shoulders.
  parts.push(xf(lathe([[0.14, 2.3], [0.42, 2.12], [0.5, 1.9], [0.46, 1.72], [0.3, 1.8], [0.14, 2.1]], 20), { x, y: by, z }));
  // Head, hood and tall pointed hat.
  parts.push(xf(sphere(0.2, 14, 10), { x, y: by + 2.42, z: z + 0.03, sy: 1.1 }));
  const hat = lathe([[0, 0], [0.48, 0], [0.46, 0.06], [0.3, 0.1], [0.24, 0.3], [0.17, 0.6], [0.1, 0.86], [0, 1.02]], 18);
  parts.push(xf(hat, { x, y: by + 2.52, z: z - 0.04, rx: -0.12 }));
  // Arms: outer arm raises a staff, inner arm offers an orb.
  const arm = (sx, sy, ex, ey, ez, r0, r1) => {
    const dx = ex - sx, dy = ey - sy, dz = ez, len = Math.hypot(dx, dy, dz);
    const g = limb(r0, r1, len, 10);
    // Orient +Y of the limb along (dx,dy,dz).
    const dir = new THREE.Vector3(dx, dy, dz).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    g.applyQuaternion(q);
    g.translate(x + sx, by + sy, z + 0.05);
    return g;
  };
  const ox = 0.42 * side;
  parts.push(arm(ox, 1.95, ox * 1.25, 1.35, 0.5, 0.13, 0.2));       // outer upper arm + wide sleeve
  parts.push(arm(-ox, 1.95, -ox * 0.7, 1.4, 0.55, 0.13, 0.2));
  parts.push(xf(sphere(0.085, 8, 6), { x: x + ox * 1.25, y: by + 1.35, z: z + 0.58 }));
  parts.push(xf(sphere(0.085, 8, 6), { x: x - ox * 0.7, y: by + 1.4, z: z + 0.62 }));
  // Staff: stone shaft to the collider top.
  const topY = y0 + c.h - 0.05;
  parts.push(xf(taper(0.05, 0.04, topY - y0 - 0.2, 8), { x: x + ox * 1.25, y: y0 + 0.2, z: z + 0.58 }));
  for (const g of parts) {
    addStone(B, g, { seed: 200 + idx, y0, moss: 0.55, warm: 0.5 });
  }
  // Gold circlet and staff crystal + orb crystal (glowing).
  const gem = crystal(0.1, 0.34, 6, idx);
  xf(gem, { x: x + ox * 1.25, y: topY - 0.3, z: z + 0.58 });
  bakeLight(vcol(gem, C('#ffe27a')), 0.4, 0.8, 0.4, 0.4);
  paint(gem, (px, py, pz, nx, ny, nz, o) => { o.multiplyScalar(2.2); });
  B.glow.push(gem);
  const orb = crystal(0.11, 0.2, 5, idx + 5);
  xf(orb, { x: x - ox * 0.7, y: by + 1.52, z: z + 0.66, ry: rnd() * 3 });
  bakeLight(vcol(orb, C('#9fefff')), 0.4, 0.8, 0.4, 0.4);
  paint(orb, (px, py, pz, nx, ny, nz, o) => { o.multiplyScalar(2.2); });
  B.glow.push(orb);
  const circlet = lathe([[0.215, 0], [0.225, 0.02], [0.225, 0.06], [0.212, 0.08]], 18);
  xf(circlet, { x, y: by + 2.46, z: z + 0.03 });
  vcol(circlet, C(P.gold));
  B.stone.push(circlet);
}

function brazier(B, c, idx) {
  const prof = [[0, 0], [0.5, 0], [0.5, 0.08], [0.34, 0.16], [0.2, 0.4], [0.16, 0.8], [0.24, 0.88], [0.3, 1.0], [0.42, 1.16],
    [0.55, 1.32], [0.52, 1.36], [0.46, 1.32], [0.38, 1.22], [0.2, 1.16], [0, 1.15]];
  const g = lathe(prof, 18);
  xf(g, { x: c.x, z: c.z });
  metalPaint(g, { y0: 0 });
  paint(g, (x, y, z, nx, ny, nz, o) => {
    const band = Math.abs(y - 0.88) < 0.03 || Math.abs(y - 1.31) < 0.04 || Math.abs(y - 0.12) < 0.03;
    if (band) o.copy(C(P.gold)).multiplyScalar(0.9);
  });
  B.stone.push(g);
  // Three tripod legs + gold feet.
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * TAU + idx;
    const leg = tube([new THREE.Vector3(Math.cos(a) * 0.62, 0.0, Math.sin(a) * 0.62), new THREE.Vector3(Math.cos(a) * 0.52, 0.45, Math.sin(a) * 0.52),
      new THREE.Vector3(Math.cos(a) * 0.3, 0.98, Math.sin(a) * 0.3)], 0.035, 6, 8);
    xf(leg, { x: c.x, z: c.z });
    metalPaint(leg, { y0: 0 });
    B.stone.push(leg);
  }
  // Glowing coals heaped in the bowl.
  const coals = blob(0.4, idx + 40, { detail: 1, squash: 0.45, amp: 0.3 });
  xf(coals, { x: c.x, y: 1.32, z: c.z });
  paint(coals, (x, y, z, nx, ny, nz, o) => {
    const k = fbm(x * 6, y * 6, z * 6, 2);
    o.setRGB(2.6 + k, 0.7 + k * 0.9, 0.12);
  });
  B.glow.push(coals);
}

function crystalCluster(B, c, idx, y0 = 0) {
  const rnd = rng(500 + idx);
  const base = new THREE.Color(c.color);
  const hsl = { h: 0, s: 0, l: 0 };
  base.getHSL(hsl);
  const mk = (r, h, x, z, tiltOut, a, seed) => {
    const g = crystal(r, h, 6, seed);
    xf(g, { rx: Math.sin(a) * tiltOut, rz: -Math.cos(a) * tiltOut, ry: rnd() * TAU });
    g.translate(x, y0 + 0.05, z);
    paint(g, (px, py, pz, nx, ny, nz, o) => {
      const t = smooth(y0, y0 + h * 0.95, py);
      _c.setHSL(hsl.h, 0.75, 0.3 + 0.26 * t);
      o.copy(_c).multiplyScalar(0.8 + 1.25 * t);
    });
    bakeLight(g, 0.35, 0.8, 0.5, 0.55);
    B.glow.push(g);
  };
  mk(c.r * 0.4, c.h, c.x, c.z, 0.05, 0, idx);
  const n = 6;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + rnd() * 0.6;
    const d = c.r * (0.45 + rnd() * 0.4);
    mk(c.r * (0.18 + rnd() * 0.12), c.h * (0.3 + rnd() * 0.4), c.x + Math.cos(a) * d, c.z + Math.sin(a) * d, 0.35 + rnd() * 0.3, a, idx * 7 + i);
  }
  const rock = blob(c.r * 0.95, 70 + idx, { detail: 1, squash: 0.38, amp: 0.3 });
  xf(rock, { x: c.x, y: 0.1, z: c.z });
  addStone(B, finish(rock, { flat: true }), { seed: 90 + idx, y0: 0, moss: 0.7, warm: 0.3 });
  for (let i = 0; i < 3; i++) {
    const a = rnd() * TAU;
    const s = blob(0.3 + rnd() * 0.2, 120 + i + idx, { detail: 1, squash: 0.7 });
    xf(s, { x: c.x + Math.cos(a) * c.r * 1.2, y: 0.12, z: c.z + Math.sin(a) * c.r * 1.2 });
    addStone(B, finish(s, { flat: true }), { seed: 5 + i, y0: 0, moss: 0.6 });
  }
}

/** Builds every ruin prop from the ARENA colliders. Returns anchors for VFX. */
export function buildRuins(ARENA, B) {
  const anchors = { braziers: [], crystals: [] };
  const arches = {};
  let wallIdx = 0, statueIdx = 0, brazierIdx = 0, crystalIdx = 0;
  for (const c of ARENA.colliders) {
    switch (c.tag) {
      case 'pillar': pillar(B, c.x, c.z, c.h, false, c.seed, 0, 1); break;
      case 'brokenPillar': pillar(B, c.x, c.z, c.h, true, c.seed, 0, 1); break;
      case 'archLeg':
        (arches[c.arch] = arches[c.arch] || []).push(c);
        pillar(B, c.x, c.z, c.h, false, c.x * 3 + c.z, 0, c.r / 0.75);
        break;
      case 'wall': wall(B, c, wallIdx++); break;
      case 'statue': statue(B, c, c.x < 0 ? 1 : -1, statueIdx++); break;
      case 'brazier':
        brazier(B, c, brazierIdx++);
        anchors.braziers.push({ x: c.x, y: 1.5, z: c.z });
        break;
      case 'crystal':
        crystalCluster(B, c, crystalIdx++);
        anchors.crystals.push({ x: c.x, y: c.h * 0.55, z: c.z, color: c.color });
        break;
      default: break;
    }
  }
  const archInfo = [];
  for (const name of Object.keys(arches)) {
    const [a, b] = arches[name];
    const cx = (a.x + b.x) / 2, cz = (a.z + b.z) / 2;
    const alongX = Math.abs(a.x - b.x) > Math.abs(a.z - b.z);
    const half = Math.hypot(a.x - b.x, a.z - b.z) / 2;
    const info = { name, cx, cz, ry: alongX ? 0 : Math.PI / 2, halfSpan: half, legR: a.r, legH: a.h, soffit: a.h + 1.0 };
    arch(B, Object.assign({ seed: name.length * 17 + 3, dropBlock: name === 'south' ? -1 : 2 }, info));
    archInfo.push(info);
  }
  return { anchors, archInfo };
}
