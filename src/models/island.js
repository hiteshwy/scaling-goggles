// Floating island body: grassy top disc with irregular rim, strata underside, hanging chunks, roots, crystals,
// plus the small floating islets and the instanced vegetation geometries (grass tuft, flower, pebble).
import * as THREE from 'three';
import { PALETTE as P } from '../shared/constants.js';
import {
  C, TAU, rng, fbm, noise3, smooth, clamp, lathe, taper, sphere, tube, blob, crystal, xf, paint, finish, vcol,
  bakeLight, bakeAO, jitter,
} from './geo.js';
import { stonePaint, rockPaint } from './look.js';

const _a = new THREE.Color();
const _b = new THREE.Color();

/**
 * Generic floating island. R = rim radius, depth = underside depth. Returns geometries plus a surface sampler
 * `under(theta, v)` for placing roots/chunks. `grass(x,z,r,out)` paints the top surface.
 */
export function islandBody({ R, depth, seed, rings = 52, sectors = 128, underRings = 30, edgeStart = 0.905, rimVar = 0.045, grass, rock, flat = true }) {
  const rimR = (a) => R * (1 - rimVar + rimVar * fbm(Math.cos(a) * 1.7 + seed, Math.sin(a) * 1.7, seed * 1.3, 3));
  const edge = R * edgeStart;
  const drop = 0.5 * Math.min(1, R / 10);
  const topY = (x, z, r, rr) => {
    if (r <= edge) return 0.12 * R / 26.5 * (fbm(x * 0.4, z * 0.4, seed, 2) - 0.5) * smooth(edge - 3, edge, r) * (R > 5 ? 1 : 0);
    const t = (r - edge) / Math.max(0.001, rr - edge);
    return -drop * t * t * (3 - 2 * t);
  };

  // Top surface.
  const pos = [], idx = [];
  for (let i = 0; i <= rings; i++) {
    for (let j = 0; j < sectors; j++) {
      const a = (j / sectors) * TAU, rr = rimR(a);
      // Rings are denser near the rim where the surface bends.
      const t = i / rings, r = (t < 0.8 ? t / 0.8 * 0.92 : 0.92 + (t - 0.8) / 0.2 * 0.08) * rr;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      pos.push(x, topY(x, z, r, rr), z);
    }
  }
  for (let i = 0; i < rings; i++) for (let j = 0; j < sectors; j++) {
    const a = i * sectors + j, b = i * sectors + ((j + 1) % sectors), c = a + sectors, d = b + sectors;
    idx.push(a, b, c, b, d, c);
  }
  const top = new THREE.BufferGeometry();
  top.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  top.setIndex(idx);
  top.computeVertexNormals();
  paint(top, (x, y, z, nx, ny, nz, o) => grass(x, y, z, Math.hypot(x, z), o));

  // Underside: bulged then tapering to a point.
  const rimY = (a) => { const rr = rimR(a); return topY(Math.cos(a) * rr, Math.sin(a) * rr, rr, rr); };
  const underPoint = (a, v, out) => {
    const rr = rimR(a);
    const f = (1 + 0.05 * Math.sin(v * Math.PI)) * Math.pow(Math.max(0, 1 - Math.pow(v, 1.45)), 0.82);
    const n = fbm(Math.cos(a) * 1.4 * R / 8 + seed, v * 3.2, Math.sin(a) * 1.4 * R / 8, 3);
    const n2 = fbm(Math.cos(a) * 3.1 * R / 8 + 3.3, v * 5.5 + seed, Math.sin(a) * 3.1 * R / 8, 2);
    const wob = Math.pow(Math.sin(v * Math.PI), 0.6);
    const r = rr * f * (1 + (n - 0.5) * 0.34 * wob) + (n2 - 0.5) * 0.04 * R * wob;
    const y = rimY(a) - (depth - 0.4) * Math.pow(v, 0.92) + (n2 - 0.5) * 0.06 * depth * wob;
    out.x = Math.cos(a) * Math.max(0, r); out.z = Math.sin(a) * Math.max(0, r); out.y = y;
    return out;
  };
  const upos = [], uidx = [], tmp = { x: 0, y: 0, z: 0 };
  for (let j = 0; j <= underRings; j++) {
    for (let k = 0; k < sectors; k++) {
      underPoint((k / sectors) * TAU, j / underRings, tmp);
      upos.push(tmp.x, tmp.y, tmp.z);
    }
  }
  for (let j = 0; j < underRings; j++) for (let k = 0; k < sectors; k++) {
    const a = j * sectors + k, b = j * sectors + ((k + 1) % sectors), c = a + sectors, d = b + sectors;
    uidx.push(a, b, c, b, d, c);
  }
  const under = new THREE.BufferGeometry();
  under.setAttribute('position', new THREE.Float32BufferAttribute(upos, 3));
  under.setIndex(uidx);
  under.computeVertexNormals();
  const ug = finish(under, { flat });
  rock(ug);
  return { top: finish(top), under: ug, underPoint, rimR };
}

/** Hanging rock chunks, roots and crystals dressing the main island underside. */
export function underDressing(body, R, depth, seed, B) {
  const rnd = rng(seed + 5);
  const pt = { x: 0, y: 0, z: 0 };
  for (let i = 0; i < 16; i++) {
    const a = rnd() * TAU, v = 0.08 + rnd() * 0.5;
    body.underPoint(a, v, pt);
    const s = (0.6 + rnd() * 1.1) * (1 - v * 0.6) * R / 26.5 * 1.1;
    const g = blob(s, seed * 3 + i, { detail: 1, squash: 1.8, amp: 0.4 });
    xf(g, { x: pt.x * 0.97, y: pt.y - s * 0.4, z: pt.z * 0.97, ry: rnd() * 3 });
    rockPaint(g, { seed: i, y0: 0, depth });
    B.stone.push(finish(g, { flat: true }));
  }
  for (let i = 0; i < 11; i++) {
    const a = rnd() * TAU, v = 0.05 + rnd() * 0.25;
    body.underPoint(a, v, pt);
    const len = 1.5 + rnd() * 3.2;
    const g = taper(0.3 + rnd() * 0.25, 0.02, len * 0.7, 6, 3);
    g.rotateX(Math.PI);
    jitter(g, 0.08, 1.1, i);
    xf(g, { x: pt.x * 0.95, y: pt.y + 0.5, z: pt.z * 0.95, ry: rnd() * 3 });
    rockPaint(g, { seed: i + 4, y0: 0, depth });
    B.stone.push(finish(g, { flat: true }));
  }
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * TAU + rnd() * 0.3;
    const wob = rnd() * 0.5 - 0.25;
    const pts = [];
    const steps = 6 + Math.floor(rnd() * 3), vMax = 0.28 + rnd() * 0.3;
    for (let k = 0; k <= steps; k++) {
      const v = (k / steps) * vMax;
      body.underPoint(a + wob * (k / steps), v, pt);
      const l = Math.hypot(pt.x, pt.z) || 1, out = 0.1 + 0.06 * Math.sin(k * 1.7);
      pts.push(new THREE.Vector3(pt.x + (pt.x / l) * out, pt.y, pt.z + (pt.z / l) * out));
    }
    const last = pts[pts.length - 1];
    pts.push(new THREE.Vector3(last.x * 0.97, last.y - 0.9 - rnd() * 1.2, last.z * 0.97));
    const g = tube(pts, (t) => 0.17 * (1 - t) + 0.02, 5, 20, true);
    paint(g, (x, y, z, nx, ny, nz, o) => {
      o.copy(C(P.wood)).lerp(C(P.woodDark), fbm(x * 2, y * 2, z * 2, 2) * 0.6);
      o.lerp(C(P.moss), smooth(0.2, 0.7, fbm(x * 1.3, y * 1.3, z * 1.3, 2)) * 0.5).multiplyScalar(0.85);
    });
    B.stone.push(g);
  }
  // Glowing crystal clusters hanging below the island.
  const cols = ['#7fe7ff', '#ff8ae2', '#b48aff'];
  for (let i = 0; i < 8; i++) {
    const a = rnd() * TAU, v = 0.25 + rnd() * 0.45;
    body.underPoint(a, v, pt);
    const cc = new THREE.Color(cols[i % 3]);
    const hsl = {};
    cc.getHSL(hsl);
    for (let k = 0; k < 3; k++) {
      const h = (0.8 + rnd() * 1.6) * (k === 0 ? 1.2 : 0.7);
      const g = crystal(0.2 + rnd() * 0.1, h, 6, i * 5 + k);
      g.rotateX(Math.PI);
      xf(g, { x: pt.x * 0.98 + (rnd() - 0.5) * 0.7, y: pt.y + 0.2, z: pt.z * 0.98 + (rnd() - 0.5) * 0.7, rx: (rnd() - 0.5) * 0.7, rz: (rnd() - 0.5) * 0.7 });
      paint(g, (x, y, z, nx, ny, nz, o) => {
        const t = smooth(pt.y - h, pt.y + 0.2, y);
        _a.setHSL(hsl.h, 0.8, 0.28 + 0.3 * (1 - t));
        o.copy(_a).multiplyScalar(0.9 + 1.2 * (1 - t));
      });
      bakeLight(g, 0.3, 0.7, 0.4, 0.5);
      B.glow.push(g);
    }
  }
}

/** Grass tuft: 5 curved tapering blades. Keeps `uv` (v = height fraction) so GFX foliage shaders can use it. */
export function grassTuft() {
  const pos = [], uv = [], col = [], idx = [];
  const rnd = rng(42);
  const blades = 6;
  for (let b = 0; b < blades; b++) {
    const a = (b / blades) * TAU + rnd() * 0.7, d = 0.03 + rnd() * 0.12;
    const bx = Math.cos(a) * d, bz = Math.sin(a) * d;
    const h = 0.22 + rnd() * 0.28, w = 0.034 + rnd() * 0.016;
    const lean = 0.07 + rnd() * 0.16, la = a + (rnd() - 0.5) * 1.4;
    const lx = Math.cos(la) * lean, lz = Math.sin(la) * lean;
    // Blade width axis is perpendicular to its lean direction.
    const wx = -Math.sin(la) * w, wz = Math.cos(la) * w;
    const base = pos.length / 3;
    const rows = [[0, 1.0], [0.5, 0.7], [1, 0]];
    for (const [t, ww] of rows) {
      const bend = t * t;
      const y = h * t, cx = bx + lx * bend, cz = bz + lz * bend;
      const shade = 0.55 + 0.6 * t;
      const hue = 0.85 + 0.3 * rnd();
      if (t === 1) {
        pos.push(cx, y, cz); uv.push(0.5, 1); col.push(shade * 1.25, shade * 1.35 * hue, shade * 0.9);
      } else {
        pos.push(cx - wx * ww, y, cz - wz * ww, cx + wx * ww, y, cz + wz * ww);
        uv.push(0, t, 1, t);
        col.push(shade, shade * 1.0 * hue, shade * 0.75, shade, shade * hue, shade * 0.75);
      }
    }
    idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2, base + 2, base + 3, base + 4);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const out = g.toNonIndexed();
  g.dispose();
  // Blades are single sided: point every normal up-ish so lighting reads as soft meadow, not razor edges.
  const n = out.attributes.normal;
  for (let i = 0; i < n.count; i++) n.setXYZ(i, n.getX(i) * 0.35, 0.94, n.getZ(i) * 0.35);
  // Tint base greens: multiply into the palette grass.
  paint(out, (x, y, z, nx, ny, nz, o) => {
    _a.copy(C(P.grass)).lerp(C(P.grassLight), smooth(0.0, 0.5, y));
    o.multiply(_a);
  });
  return out;
}

export function flowerGeo() {
  const parts = [];
  const stem = tube([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.012, 0.1, 0), new THREE.Vector3(0, 0.2, 0.01)], 0.007, 4, 5, false);
  vcol(stem, new THREE.Color(0.45, 0.8, 0.45));
  parts.push(stem);
  const head = lathe([[0, 0], [0.05, 0.015], [0.1, 0.05], [0.075, 0.085], [0, 0.065]], 5);
  const p = head.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const k = 1 + 0.35 * Math.cos(Math.atan2(p.getZ(i), p.getX(i)) * 5);
    p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * k);
  }
  head.computeVertexNormals();
  xf(head, { y: 0.2, rx: 0.25 });
  vcol(head, new THREE.Color(1, 1, 1));
  parts.push(head);
  const mid = sphere(0.03, 6, 4);
  xf(mid, { y: 0.255, z: 0.01 });
  vcol(mid, C(P.gold));
  parts.push(mid);
  return parts;
}

export function pebbleGeo(seed) {
  const g = blob(0.28, seed, { detail: 1, squash: 0.7, amp: 0.35 });
  xf(g, { y: 0.07 });
  stonePaint(g, { seed, y0: -0.2, moss: 0.5 });
  return finish(g, { flat: true });
}

/** A mini floating islet in unit radius. variant 0: little tree; variant 1: ruined arch + crystals. */
export function isletGeometry(variant, B) {
  const body = islandBody({
    R: 1, depth: 1.9 + variant * 0.3, seed: 31 + variant * 9, rings: 8, sectors: 28, underRings: 8, edgeStart: 0.86, rimVar: 0.12,
    grass: (x, y, z, r, o) => {
      o.copy(C(P.grass)).lerp(C(P.grassLight), fbm(x * 3, z * 3, variant, 2) * 0.8);
      o.lerp(C(P.dirt), smooth(0.78, 1.0, r) * 0.7);
    },
    rock: (g) => rockPaint(g, { seed: variant, y0: 0, depth: 1.9 }),
  });
  const parts = [body.top, body.under];
  const rnd = rng(900 + variant);
  if (variant === 0) {
    const trunk = tube([new THREE.Vector3(0.0, 0, 0), new THREE.Vector3(0.04, 0.35, 0.02), new THREE.Vector3(-0.02, 0.7, -0.03), new THREE.Vector3(0.05, 1.05, 0.0)], (t) => 0.07 - 0.035 * t, 6, 12, true);
    paint(trunk, (x, y, z, nx, ny, nz, o) => { o.copy(C(P.wood)).lerp(C(P.woodDark), 0.4 + 0.3 * fbm(x * 8, y * 8, z * 8, 2)).multiplyScalar(0.6 + 0.5 * smooth(0, 1, y)); });
    parts.push(trunk);
    for (let i = 0; i < 5; i++) {
      const c = blob(0.3 + rnd() * 0.12, 60 + i, { detail: 1, squash: 0.8, amp: 0.28 });
      xf(c, { x: 0.05 + (rnd() - 0.5) * 0.5, y: 1.05 + rnd() * 0.32, z: (rnd() - 0.5) * 0.5 });
      paint(c, (x, y, z, nx, ny, nz, o) => {
        o.copy(C(P.grass)).lerp(C(P.grassLight), smooth(1.0, 1.6, y) * 0.9 + (ny > 0.4 ? 0.2 : 0));
        o.lerp(C(P.crystalPink), 0.0);
        o.multiplyScalar(0.7 + 0.5 * smooth(0.9, 1.6, y));
      });
      parts.push(finish(c, { flat: true }));
    }
  } else {
    for (const sx of [-0.34, 0.34]) {
      const col = lathe([[0, 0], [0.12, 0], [0.1, 0.08], [0.08, 0.4], [0.075, 0.7], [0.1, 0.78], [0, 0.78]], 8);
      xf(col, { x: sx });
      stonePaint(col, { seed: 3, y0: 0, moss: 0.5 });
      parts.push(col);
    }
    const lin = new THREE.BoxGeometry(0.9, 0.12, 0.17);
    xf(lin, { y: 0.84, rz: 0.08 });
    stonePaint(lin, { seed: 4, y0: 0, moss: 0.5 });
    parts.push(lin);
    for (let i = 0; i < 3; i++) {
      const c = crystal(0.07, 0.3 + rnd() * 0.25, 5, i);
      xf(c, { x: -0.1 + i * 0.13, y: 0, z: 0.35 + rnd() * 0.2, rx: (rnd() - 0.5) * 0.4, rz: (rnd() - 0.5) * 0.5 });
      paint(c, (x, y, z, nx, ny, nz, o) => { o.copy(C(i % 2 ? '#ff8ae2' : '#7fe7ff')).multiplyScalar(0.8 + 0.8 * smooth(0, 0.5, y)); });
      bakeLight(c, 0.3, 0.8, 0.4, 0.45);
      parts.push(c);
    }
  }
  return parts;
}
