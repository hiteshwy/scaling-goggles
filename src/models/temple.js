// Temple dressing: dais + stairs, pool and lava rims, paving, lantern kit with posts, armillary sphere.
import * as THREE from 'three';
import { PALETTE as P } from '../shared/constants.js';
import {
  C, TAU, rng, fbm, smooth, clamp, lathe, taper, sphere, rbox, prism, tube, blob, crystal, xf, paint, paintFaces, vcol, finish,
  bakeLight,
} from './geo.js';
import { stonePaint, metalPaint } from './look.js';

/** True when (x,z) is inside any solid/feature footprint (+pad). Used to keep grass and paving clear. */
export function blocked(A, x, z, pad = 0.3, opts = {}) {
  for (const c of A.colliders) {
    const dx = x - c.x, dz = z - c.z;
    const rr = (c.type === 'box' ? c.hw : c.r) + pad;
    if (dx * dx + dz * dz < rr * rr) return true;
  }
  for (const w of A.water) { const dx = x - w.x, dz = z - w.z; if (dx * dx + dz * dz < (w.r + pad + 0.5) ** 2) return true; }
  for (const l of A.lava) { const dx = x - l.x, dz = z - l.z; if (dx * dx + dz * dz < (l.r + pad + 1.0) ** 2) return true; }
  const d = A.dais, ddx = x - d.x, ddz = z - d.z;
  if (ddx * ddx + ddz * ddz < (d.r + pad + 0.3) ** 2) return true;
  const s = A.stairs;
  if (Math.abs(x - s.x) < s.halfWidth + pad + 0.5 && z > s.zTop - pad && z < s.zBottom + pad) return true;
  if (opts.runes) for (const r of A.runeCircles) { const dx = x - r.x, dz = z - r.z; if (dx * dx + dz * dz < (r.r * 0.96) ** 2) return true; }
  return false;
}

function addStone(B, geo, o) { stonePaint(geo, o); B.stone.push(geo); }

function dais(A, B) {
  const d = A.dais, y0 = 0;
  const wallG = lathe([[0, 0], [6.22, 0], [6.22, 0.2], [6.06, 0.28], [6.0, 0.34], [6.0, 1.08], [5.94, 1.12], [6.0, 1.16], [6.0, 1.2]], 56);
  xf(wallG, { x: d.x, z: d.z });
  addStone(B, wallG, { seed: 41, y0, moss: 0.7, warm: 0.6 });
  paint(wallG, (x, y, z, nx, ny, nz, o) => {
    if (Math.abs(y - 0.7) < 0.035 && Math.abs(ny) < 0.5) o.copy(C(P.gold)).multiplyScalar(0.85);
  });
  // Pilasters round the dais wall.
  const n = 28;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU;
    const g = rbox(0.5, 0.8, 0.14, 0.04);
    xf(g, { x: Math.cos(a) * 6.0, y: 0.7, z: Math.sin(a) * 6.0, ry: Math.PI / 2 - a });
    g.translate(d.x, 0, d.z);
    addStone(B, g, { seed: 50 + i, y0, moss: 0.5, warm: 0.7 });
  }
  // Paved top: polar grid at exactly y = dais height, flagstone tiles painted per face.
  const rings = 12, sec = 64;
  const pos = [], idx = [];
  for (let i = 0; i <= rings; i++) for (let j = 0; j < sec; j++) {
    const r = (i / rings) * d.r, a = (j / sec) * TAU;
    pos.push(d.x + Math.cos(a) * r, d.h, d.z + Math.sin(a) * r);
  }
  for (let i = 0; i < rings; i++) for (let j = 0; j < sec; j++) {
    const a = i * sec + j, b = i * sec + ((j + 1) % sec), c = a + sec, e = b + sec;
    idx.push(a, b, c, b, e, c);
  }
  const top = new THREE.BufferGeometry();
  top.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  top.setIndex(idx);
  top.computeVertexNormals();
  const tf = finish(top);
  vcol(tf, C(P.stoneWarm));
  paintFaces(tf, (x, y, z, o) => {
    const dx = x - d.x, dz = z - d.z, r = Math.hypot(dx, dz), th = Math.atan2(dz, dx) + Math.PI;
    const ring = Math.floor(r / 0.5), cnt = Math.max(6, Math.round((TAU * (ring + 0.5) * 0.5) / 0.9));
    const sector = Math.floor((th / TAU) * cnt);
    const h = fbm(ring * 1.7, sector * 2.3, 4.1, 2);
    o.copy(C(P.stoneWarm)).lerp(C(P.stone), 0.35 + h * 0.4).multiplyScalar(0.8 + 0.4 * h);
    if (Math.abs(r - 3.5) < 0.1 || Math.abs(r - 5.5) < 0.08) o.copy(C(P.gold)).multiplyScalar(0.92);
    const cr = fbm(x * 3, z * 3, 8.8, 2);
    if (cr > 0.7) o.multiplyScalar(0.8);
    // Edge shading toward the lip + contact darkening under statues.
    o.multiplyScalar(1 - 0.35 * smooth(5.1, 6.0, r));
    for (const s of [-4.2, 4.2]) {
      const q = Math.hypot(x - s, z + 17.2);
      o.multiplyScalar(1 - 0.5 * (1 - smooth(0.9, 1.9, q)));
    }
  });
  B.stone.push(tf);
}

function stairs(A, B) {
  const s = A.stairs, d = A.dais;
  const stepD = (s.zBottom - s.zTop) / s.steps;
  for (let i = 0; i < s.steps; i++) {
    const zMid = s.zTop + stepD * (i + 0.5);
    const t = (zMid - s.zTop) / (s.zBottom - s.zTop);
    const h = d.h * (1 - t);
    const g = rbox(s.halfWidth * 2, h, stepD * 1.02, 0.035);
    xf(g, { x: s.x, y: h / 2, z: zMid });
    addStone(B, g, { seed: 70 + i, y0: 0, moss: 0.25, warm: 0.75, tone: 1.05 });
    // Worn lighter centre strip on the tread.
    paint(g, (x, y, z, nx, ny, nz, o) => {
      if (ny > 0.8) o.multiplyScalar(1.1 + 0.1 * smooth(1.7, 0, Math.abs(x - s.x)));
    });
  }
  // Cheek walls with a sloping top and gold-capped orb finials.
  for (const sx of [-1, 1]) {
    const x = s.x + sx * (s.halfWidth + 0.22);
    const hTop = d.h + 0.35, hBot = 0.35;
    const zA = s.zTop - 0.2, zB = s.zBottom + 0.1;
    const shape = new THREE.Shape([new THREE.Vector2(zA, 0), new THREE.Vector2(zB, 0), new THREE.Vector2(zB, hBot), new THREE.Vector2(zA, hTop)]);
    const w = new THREE.ExtrudeGeometry(shape, { depth: 0.38, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 1 });
    w.rotateY(-Math.PI / 2);
    w.translate(x + 0.19, 0, 0);
    w.computeVertexNormals();
    addStone(B, w, { seed: 80 + sx, y0: 0, moss: 0.5, warm: 0.5 });
    const ball = sphere(0.2, 10, 8);
    xf(ball, { x: x, y: hBot + 0.18, z: zB - 0.05 });
    addStone(B, ball, { seed: 88, y0: 0, moss: 0.2 });
    const ring = lathe([[0.17, 0], [0.24, 0.02], [0.24, 0.07], [0.15, 0.1]], 14);
    xf(ring, { x: x, y: hBot - 0.02, z: zB - 0.05 });
    vcol(ring, C(P.gold));
    B.stone.push(ring);
  }
}

function pool(A, B) {
  const w = A.water[0], rnd = rng(1234);
  const N = 30;
  for (let i = 0; i < N; i++) {
    const a = (i / N) * TAU + rnd() * 0.05;
    const r = w.r + 0.28 + rnd() * 0.12;
    const hh = 0.18 + rnd() * 0.2;
    const g = rbox(0.82 + rnd() * 0.25, hh, 0.52 + rnd() * 0.12, 0.07);
    xf(g, { x: Math.cos(a) * r, y: hh / 2 - 0.02, z: Math.sin(a) * r, ry: Math.PI / 2 - a + (rnd() - 0.5) * 0.15, rz: (rnd() - 0.5) * 0.14 });
    g.translate(w.x, 0, w.z);
    addStone(B, g, { seed: 300 + i, y0: -0.1, moss: 0.8, warm: 0.5 });
  }
  // Lily pads and lotus buds.
  for (let i = 0; i < 7; i++) {
    const a = rnd() * TAU, r = rnd() * (w.r - 0.7);
    const pad = taper(0.26 + rnd() * 0.12, 0.25, 0.015, 9, 1);
    xf(pad, { x: w.x + Math.cos(a) * r, y: 0.045, z: w.z + Math.sin(a) * r, ry: rnd() * TAU });
    paint(pad, (x, y, z, nx, ny, nz, o) => { o.copy(C(P.grass)).lerp(C(P.grassLight), rnd() * 0.5); });
    B.stone.push(pad);
    if (i % 3 === 0) {
      const lot = lathe([[0, 0], [0.07, 0.03], [0.1, 0.1], [0.06, 0.17], [0, 0.2]], 6);
      xf(lot, { x: w.x + Math.cos(a) * r, y: 0.05, z: w.z + Math.sin(a) * r });
      vcol(lot, C(P.crystalPink));
      B.stone.push(lot);
    }
  }
}

function lava(A, B) {
  const l = A.lava[0];
  const crust = lathe([[l.r - 0.12, -0.05], [l.r + 0.02, 0.12], [l.r + 0.3, 0.24], [l.r + 0.7, 0.16], [l.r + 1.0, -0.02]], 40);
  xf(crust, { x: l.x, z: l.z });
  paint(crust, (x, y, z, nx, ny, nz, o) => {
    const r = Math.hypot(x - l.x, z - l.z);
    const n = fbm(x * 1.5, z * 1.5, 2, 3);
    o.copy(C('#2e1b3a')).lerp(C('#4a2432'), n).multiplyScalar(0.8 + 0.5 * n);
    const g = 1 - smooth(l.r + 0.1, l.r + 0.55, r);
    o.lerp(C('#ff7a2a'), g * 0.85);
  });
  jitterRing(crust);
  B.stone.push(crust);
  const rnd = rng(777);
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * TAU + rnd() * 0.3, r = l.r + 0.25 + rnd() * 0.9, s = 0.3 + rnd() * 0.45;
    const g = blob(s, 800 + i, { detail: 1, squash: 0.8, amp: 0.4 });
    xf(g, { x: l.x + Math.cos(a) * r, y: s * 0.5, z: l.z + Math.sin(a) * r, ry: rnd() * TAU });
    paint(g, (x, y, z, nx, ny, nz, o) => {
      const rr = Math.hypot(x - l.x, z - l.z);
      o.copy(C('#35203f')).multiplyScalar(0.7 + 0.5 * fbm(x * 2, y * 2, z * 2, 2));
      o.lerp(C('#ff6a22'), (1 - smooth(l.r + 0.2, l.r + 0.9, rr)) * 0.75 * (0.5 + 0.5 * (1 - ny)));
    });
    B.stone.push(finish(g, { flat: true }));
  }
}

function jitterRing(g) {
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) + (fbm(p.getX(i) * 2, p.getZ(i) * 2, 1, 2) - 0.5) * 0.08);
  g.computeVertexNormals();
}

function pavers(A, B) {
  const rnd = rng(55);
  const stone = (x, z, w, l, ry) => {
    const j = () => (rnd() - 0.5) * 0.1;
    const c = Math.cos(ry), s = Math.sin(ry);
    const pts = [[-w / 2 + j(), -l / 2 + j()], [w / 2 + j(), -l / 2 + j()], [w / 2 + j(), l / 2 + j()], [-w / 2 + j(), l / 2 + j()]]
      .map(([u, v]) => [u * c + v * s, -u * s + v * c]);
    const g = prism(pts.map((q) => [q[0], -q[1]]), 0.1, 0.025);
    g.translate(x, -0.06, z);
    addStone(B, g, { seed: Math.floor(rnd() * 90), y0: -0.7, moss: 0.55, warm: 0.5 + rnd() * 0.4, tone: 0.92 + rnd() * 0.2, ao: 0.1 });
  };
  const path = (x1, z1, x2, z2, width) => {
    const len = Math.hypot(x2 - x1, z2 - z1), dx = (x2 - x1) / len, dz = (z2 - z1) / len;
    const rows = Math.floor(len / 0.85);
    const cols = Math.max(1, Math.round(width / 0.8));
    for (let i = 0; i <= rows; i++) {
      for (let k = 0; k < cols; k++) {
        const u = (k - (cols - 1) / 2) * (width / cols) + (rnd() - 0.5) * 0.12;
        const t = i * 0.85 + (rnd() - 0.5) * 0.12;
        const x = x1 + dx * t - dz * u, z = z1 + dz * t + dx * u;
        if (blocked(A, x, z, 0.35) || insideRune(A, x, z)) continue;
        stone(x, z, (width / cols) * (0.82 + rnd() * 0.1), 0.7 + rnd() * 0.12, Math.atan2(dx, dz) + (rnd() - 0.5) * 0.2);
      }
    }
  };
  path(0, 5.6, 0, 15.2, 2.4);
  path(-5.6, 0, -16.2, 0, 2.2);
  path(5.6, 0, 16.2, 0, 2.2);
  // Ring walk round the centre circle.
  const n = 46;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU, r = 5.55 + (rnd() - 0.5) * 0.1;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (blocked(A, x, z, 0.2)) continue;
    stone(x, z, 0.78, 0.62, Math.PI / 2 - a + (rnd() - 0.5) * 0.1);
  }
  // Apron at the foot of the stairs.
  for (let i = 0; i < 5; i++) for (let k = 0; k < 6; k++) {
    const x = (k - 2.5) * 0.9 + (rnd() - 0.5) * 0.1, z = -6.0 + i * 0.62;
    if (blocked(A, x, z, 0.1) || insideRune(A, x, z)) continue;
    stone(x, z, 0.8, 0.56, (rnd() - 0.5) * 0.1);
  }
}

function insideRune(A, x, z) {
  for (const r of A.runeCircles) { const dx = x - r.x, dz = z - r.z; if (dx * dx + dz * dz < (r.r * 0.98) ** 2) return true; }
  return false;
}

/** Lantern geometry: pivot at the top of the chain, cage hanging below (cage centre at y = -1.2). */
function lanternGeos() {
  const iron = [], gold = [];
  const links = 4;
  for (let i = 0; i < links; i++) {
    const g = tube(Array.from({ length: 9 }, (_, k) => {
      const a = (k / 8) * TAU;
      return new THREE.Vector3(Math.cos(a) * 0.028 * (i % 2 ? 1 : 0.4) , -0.1 - i * 0.2 + Math.sin(a) * 0.1, Math.cos(a) * 0.028 * (i % 2 ? 0.4 : 1));
    }), 0.011, 4, 14, false);
    iron.push(g);
  }
  const roof = taper(0.24, 0.03, 0.17, 6, 1);
  xf(roof, { y: -1.02 });
  gold.push(roof);
  gold.push(xf(sphere(0.045, 6, 5), { y: -0.82 }));
  const plate = taper(0.2, 0.2, 0.025, 6, 1);
  xf(plate, { y: -1.04 });
  gold.push(plate);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU + Math.PI / 6;
    const bar = taper(0.016, 0.016, 0.4, 5, 1);
    xf(bar, { x: Math.cos(a) * 0.185, y: -1.44, z: Math.sin(a) * 0.185 });
    iron.push(bar);
  }
  const base = taper(0.05, 0.2, 0.09, 6, 1);
  xf(base, { y: -1.52 });
  gold.push(base);
  gold.push(xf(sphere(0.04, 6, 5), { y: -1.54 }));
  const ringTop = tube(Array.from({ length: 9 }, (_, k) => new THREE.Vector3(Math.cos((k / 8) * TAU) * 0.04, -0.82 + Math.sin((k / 8) * TAU) * 0.04, 0)), 0.01, 4, 12, false);
  gold.push(ringTop);
  for (const g of iron) metalPaint(g, { y0: -1.6 });
  for (const g of gold) { vcol(g, C(P.gold)); bakeLight(g, 0.3, 0.8, 0.5, 0.35); }
  const core = blob(0.125, 4, { detail: 1, squash: 1.25, amp: 0.1 });
  xf(core, { y: -1.24 });
  paint(core, (x, y, z, nx, ny, nz, o) => { o.setRGB(2.6, 0.95 + 0.3 * ny, 0.28); });
  return { cage: [...iron, ...gold], core };
}

/** Static lantern supports (crook posts / arch chains). Returns placed lantern descriptors for the instanced meshes. */
function lanterns(A, B, archInfo) {
  const out = [];
  const lamp = lanternGeos();
  for (let i = 0; i < A.lanterns.length; i++) {
    const L = A.lanterns[i];
    let lx = L.x, lz = L.z;
    const arch = archInfo.find((a) => Math.hypot(a.cx - L.x, a.cz - L.z) < 0.6);
    const pivotY = L.y + 1.2;
    if (arch) {
      const ch = tube([new THREE.Vector3(arch.cx, pivotY + 0.02, arch.cz), new THREE.Vector3(arch.cx, (pivotY + arch.soffit) / 2, arch.cz),
        new THREE.Vector3(arch.cx, arch.soffit + 0.03, arch.cz)], 0.012, 4, 6, false);
      metalPaint(ch, { y0: 0 });
      B.stone.push(ch);
      const hook = sphere(0.05, 6, 5);
      xf(hook, { x: arch.cx, y: arch.soffit + 0.02, z: arch.cz });
      vcol(hook, C(P.gold));
      B.stone.push(hook);
      out.push({ x: lx, y: L.y, z: lz, pivot: pivotY, phase: i * 1.7 });
      continue;
    }
    // Free-standing wrought-iron crook post; push the lantern clear of any column.
    const len = Math.hypot(lx, lz) || 1, ox = lx / len, oz = lz / len;
    for (let k = 0; k < 6 && blocked({ ...A, water: [], lava: [], dais: { x: 0, z: 0, r: 0 }, stairs: { x: 0, zTop: 0, zBottom: 0, halfWidth: 0 } }, lx, lz, 0.9); k++) { lx += ox * 0.3; lz += oz * 0.3; }
    const px = lx + ox * 1.0, pz = lz + oz * 1.0;
    const H = pivotY - 0.06;
    const post = tube([new THREE.Vector3(px, 0, pz), new THREE.Vector3(px, H * 0.5, pz), new THREE.Vector3(px, H, pz)], (t) => 0.085 - 0.04 * t, 8, 8, true);
    metalPaint(post, { y0: 0 });
    B.stone.push(post);
    const base = taper(0.3, 0.14, 0.22, 8, 1);
    xf(base, { x: px, z: pz });
    addStone(B, base, { seed: 600 + i, y0: 0, moss: 0.6 });
    const arm = tube([new THREE.Vector3(px, H - 0.02, pz), new THREE.Vector3(px, H + 0.32, pz),
      new THREE.Vector3(px - ox * 0.35, H + 0.42, pz - oz * 0.35), new THREE.Vector3(px - ox * 0.8, H + 0.3, pz - oz * 0.8),
      new THREE.Vector3(lx, pivotY + 0.01, lz)], (t) => 0.04 - 0.022 * t, 6, 22, true);
    metalPaint(arm, { y0: 0 });
    B.stone.push(arm);
    for (const yy of [0.5, H * 0.55, H - 0.1]) {
      const band = lathe([[0.075, 0], [0.1, 0.02], [0.1, 0.06], [0.075, 0.08]], 10);
      xf(band, { x: px, y: yy, z: pz });
      vcol(band, C(P.gold));
      B.stone.push(band);
    }
    const fin = sphere(0.07, 8, 6);
    xf(fin, { x: px, y: H + 0.07, z: pz });
    vcol(fin, C(P.gold));
    B.stone.push(fin);
    out.push({ x: lx, y: L.y, z: lz, pivot: pivotY, phase: i * 1.7 });
  }
  return { list: out, lamp };
}

/** Floating gold armillary sphere above the dais. */
function armillary(A) {
  const rings = [], glow = [];
  const R = [1.0, 0.82, 0.64];
  const tilts = [[0, 0], [Math.PI / 2, 0], [0.9, 0.7]];
  for (let i = 0; i < 3; i++) {
    const t = new THREE.TorusGeometry(R[i], 0.04, 6, 40);
    t.rotateX(tilts[i][0]);
    t.rotateZ(tilts[i][1]);
    paint(t, (x, y, z, nx, ny, nz, o) => {
      o.copy(C(P.gold));
      const tick = Math.sin(Math.atan2(z, x) * 36 + i);
      if (tick > 0.8) o.copy(C('#8a5a3c'));
    });
    rings.push(t);
  }
  const axis = taper(0.025, 0.025, 2.3, 6, 1);
  xf(axis, { y: -1.15, rz: 0.4 });
  vcol(axis, C(P.gold));
  rings.push(axis);
  const core = crystal(0.2, 0.5, 6, 3);
  xf(core, { y: -0.3 });
  vcol(core, C('#bff6ff'));
  bakeLight(core, 0.3, 0.9, 0.3, 0.45);
  paint(core, (x, y, z, nx, ny, nz, o) => { o.multiplyScalar(2.6); });
  glow.push(core);
  const rnd = rng(8);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU, sh = crystal(0.05, 0.14, 4, i);
    xf(sh, { x: Math.cos(a) * 1.25, y: (rnd() - 0.5) * 0.5, z: Math.sin(a) * 1.25, ry: rnd() * 3 });
    vcol(sh, C(i % 2 ? '#ffcf5c' : '#ff8ae2'));
    paint(sh, (x, y, z, nx, ny, nz, o) => { o.multiplyScalar(2.2); });
    glow.push(sh);
  }
  return { rings, glow, pos: { x: A.dais.x, y: A.dais.h + 3.55, z: A.dais.z } };
}

export function buildTemple(A, B, archInfo) {
  dais(A, B);
  stairs(A, B);
  pool(A, B);
  lava(A, B);
  pavers(A, B);
  const lamps = lanterns(A, B, archInfo);
  return { lamps, armillary: armillary(A) };
}
