// Procedural geometry toolkit for the MODEL agent.
// Every builder returns an indexed or non-indexed BufferGeometry; `finish()` normalises to
// non-indexed position/normal/color so everything can be merged with mergeGeometries.
// Vertex colours are LINEAR (THREE.Color already converts hex from sRGB).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const TAU = Math.PI * 2;
const _colors = new Map();

/** Shared read-only Color for a hex string/number. Never mutate the result. */
export function C(hex) {
  let c = _colors.get(hex);
  if (!c) { c = new THREE.Color(hex); _colors.set(hex, c); }
  return c;
}

export function rng(seed) {
  let a = (seed * 2654435761 + 1013904223) >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash3(x, y, z) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function smooth(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

export const lerp = (a, b, t) => a + (b - a) * t;
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/** Smooth value noise in [0,1]. */
export function noise3(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  const l = (a, b, t) => a + (b - a) * t;
  return l(
    l(l(hash3(xi, yi, zi), hash3(xi + 1, yi, zi), u), l(hash3(xi, yi + 1, zi), hash3(xi + 1, yi + 1, zi), u), v),
    l(l(hash3(xi, yi, zi + 1), hash3(xi + 1, yi, zi + 1), u), l(hash3(xi, yi + 1, zi + 1), hash3(xi + 1, yi + 1, zi + 1), u), v),
    w);
}

export function fbm(x, y, z, oct = 3) {
  let s = 0, a = 0.5, f = 1, n = 0;
  for (let i = 0; i < oct; i++) { s += a * noise3(x * f, y * f, z * f); n += a; a *= 0.5; f *= 2.03; }
  return s / n;
}

/** Normalises a geometry for merging: non-indexed, position+normal+color only. */
export function finish(geo, o = {}) {
  if (!geo.attributes.normal) geo.computeVertexNormals();
  let g = geo.index ? geo.toNonIndexed() : geo;
  if (g !== geo) geo.dispose();
  if (!o.uv) { g.deleteAttribute('uv'); g.deleteAttribute('uv1'); }
  if (o.flat) g.computeVertexNormals();
  if (!g.attributes.color) {
    const n = g.attributes.position.count;
    const a = new Float32Array(n * 3).fill(1);
    g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  }
  return g;
}

/** Merge a list of geometries into one (all finished first). Inputs are disposed. */
export function merge(list, o = {}) {
  const parts = list.map((g) => (g.attributes.color && !g.index && !g.attributes.uv ? g : finish(g, o)));
  if (o.skinned) {
    for (const p of parts) {
      if (!p.attributes.skinIndex) bind(p, 0);
    }
  }
  const out = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  out.computeBoundingSphere();
  out.computeBoundingBox();
  return out;
}

/** Visits every vertex; fn(x,y,z,nx,ny,nz,outColor,i) may mutate outColor (starts at the existing colour). */
export function paint(geo, fn) {
  if (!geo.attributes.color) {
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 3).fill(1), 3));
  }
  const p = geo.attributes.position, n = geo.attributes.normal, c = geo.attributes.color;
  const out = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    out.setRGB(c.getX(i), c.getY(i), c.getZ(i));
    fn(p.getX(i), p.getY(i), p.getZ(i), n ? n.getX(i) : 0, n ? n.getY(i) : 1, n ? n.getZ(i) : 0, out, i);
    c.setXYZ(i, out.r, out.g, out.b);
  }
  return geo;
}

/** Uniform colour (or multiply existing colours with `mul`). */
export function vcol(geo, color, mul = false) {
  const col = color.isColor ? color : C(color);
  return paint(geo, (x, y, z, nx, ny, nz, o) => { if (mul) o.multiply(col); else o.copy(col); });
}

/** Vertical gradient between two colours across [y0,y1]. */
export function gradient(geo, bottom, top, y0, y1, mul = false) {
  const a = bottom.isColor ? bottom : C(bottom), b = top.isColor ? top : C(top);
  const t = new THREE.Color();
  return paint(geo, (x, y, z, nx, ny, nz, o) => {
    t.copy(a).lerp(b, smooth(y0, y1, y));
    if (mul) o.multiply(t); else o.copy(t);
  });
}

/** Multiplies colours by fn(x,y,z,nx,ny,nz). */
export function shade(geo, fn) {
  return paint(geo, (x, y, z, nx, ny, nz, o) => { o.multiplyScalar(fn(x, y, z, nx, ny, nz)); });
}

/** Baked-looking ambient occlusion: dark near the ground and under overhangs, lighter on top. */
export function bakeAO(geo, { y0 = 0, range = 0.8, strength = 0.5, under = 0.3, top = 0.12 } = {}) {
  return shade(geo, (x, y, z, nx, ny) => {
    const ground = 1 - strength * (1 - smooth(y0, y0 + range, y));
    return ground * (1 - under * Math.max(0, -ny)) * (1 + top * Math.max(0, ny));
  });
}

/** Bakes a soft lambert term into the colours (gives flat-shaded facets a readable form). */
export function bakeLight(geo, lx = 0.4, ly = 0.8, lz = 0.45, amt = 0.4) {
  const len = Math.hypot(lx, ly, lz);
  lx /= len; ly /= len; lz /= len;
  return shade(geo, (x, y, z, nx, ny, nz) => (1 - amt) + amt * Math.max(0, nx * lx + ny * ly + nz * lz) * 1.25);
}

/** Displaces vertices along a position-based noise vector (seam-safe, never cracks). */
export function jitter(geo, amp, freq = 1, seed = 0) {
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const sx = x * freq + seed * 13.1, sy = y * freq + seed * 7.7, sz = z * freq + seed * 3.3;
    p.setXYZ(i, x + (noise3(sx, sy, sz) - 0.5) * 2 * amp, y + (noise3(sx + 31.4, sy + 17.2, sz + 5.1) - 0.5) * 2 * amp,
      z + (noise3(sx + 9.9, sy + 71.3, sz + 43.7) - 0.5) * 2 * amp);
  }
  geo.computeVertexNormals();
  return geo;
}

/** Pushes vertices in/out radially from the origin by noise (rocks, blobs). */
export function radial(geo, amp, freq = 1, seed = 0) {
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const k = 1 + (fbm(x * freq + seed * 17.3, y * freq + seed * 3.1, z * freq + seed * 9.7, 3) - 0.5) * 2 * amp;
    p.setXYZ(i, x * k, y * k, z * k);
  }
  geo.computeVertexNormals();
  return geo;
}

/** Bends a geometry along +Y: vertices above y0 shift sideways by amount*(dy^2). */
export function bend(geo, y0, ax, az) {
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const dy = Math.max(0, p.getY(i) - y0);
    p.setXYZ(i, p.getX(i) + ax * dy * dy, p.getY(i) - 0.15 * (ax * ax + az * az) * dy * dy * dy, p.getZ(i) + az * dy * dy);
  }
  geo.computeVertexNormals();
  return geo;
}

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _v = new THREE.Vector3(), _s = new THREE.Vector3();

/** Transform: scale (s or sx,sy,sz) -> rotate (rx,ry,rz) -> translate (x,y,z). Returns the geometry. */
export function xf(geo, o = {}) {
  _e.set(o.rx || 0, o.ry || 0, o.rz || 0, 'YXZ');
  _q.setFromEuler(_e);
  const s = o.s === undefined ? 1 : o.s;
  _s.set(o.sx === undefined ? s : o.sx, o.sy === undefined ? s : o.sy, o.sz === undefined ? s : o.sz);
  _v.set(o.x || 0, o.y || 0, o.z || 0);
  _m.compose(_v, _q, _s);
  geo.applyMatrix4(_m);
  return geo;
}

/** Lathe from [[radius, y], ...]. */
export function lathe(profile, seg = 16) {
  const pts = profile.map((p) => new THREE.Vector2(Math.max(0, p[0]), p[1]));
  const g = new THREE.LatheGeometry(pts, seg);
  g.computeVertexNormals();
  return g;
}

/** Tapered cylinder standing on y=0 (bottom radius r0, top radius r1). */
export function taper(r0, r1, h, seg = 12, rings = 1, cap = true) {
  const g = new THREE.CylinderGeometry(r1, r0, h, seg, rings, !cap);
  g.translate(0, h / 2, 0);
  return g;
}

/** Capsule-like segment: sphere radius r0 at y=0 joined to sphere radius r1 at y=len. */
export function limb(r0, r1, len, seg = 8) {
  const prof = [];
  for (let k = 0; k <= 3; k++) { const a = -Math.PI / 2 + (k * Math.PI) / 6; prof.push([r0 * Math.cos(a), r0 * Math.sin(a)]); }
  for (let k = 0; k <= 3; k++) { const a = (k * Math.PI) / 6; prof.push([r1 * Math.cos(a), len + r1 * Math.sin(a)]); }
  return lathe(prof, seg);
}

export function sphere(r, ws = 12, hs = 8) {
  return new THREE.SphereGeometry(r, ws, hs);
}

/** Chamfer/rounded box centred at the origin (segments per axis fixed at 3). */
export function rbox(w, h, d, b = 0.04) {
  const g = new THREE.BoxGeometry(w, h, d, 3, 3, 3);
  const half = [w / 2, h / 2, d / 2];
  b = Math.min(b, Math.min(...half) * 0.9);
  const p = g.attributes.position;
  const inner = [half[0] - b, half[1] - b, half[2] - b];
  for (let i = 0; i < p.count; i++) {
    const v = [p.getX(i), p.getY(i), p.getZ(i)];
    const q = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      if (Math.abs(v[k]) < half[k] - 1e-6) v[k] = Math.sign(v[k]) * inner[k];
      q[k] = clamp(v[k], -inner[k], inner[k]);
    }
    const dx = v[0] - q[0], dy = v[1] - q[1], dz = v[2] - q[2];
    const l = Math.hypot(dx, dy, dz);
    if (l > 1e-9) p.setXYZ(i, q[0] + (dx / l) * b, q[1] + (dy / l) * b, q[2] + (dz / l) * b);
    else p.setXYZ(i, q[0], q[1], q[2]);
  }
  g.computeVertexNormals();
  return g;
}

/** Bevelled extrusion of a 2D outline (x,z points) up from y=0 to y=h. */
export function prism(pts, h, bevel = 0.03) {
  const shape = new THREE.Shape(pts.map((q) => new THREE.Vector2(q[0], q[1])));
  const b = Math.min(bevel, h * 0.4);
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.001, h - 2 * b), bevelEnabled: b > 0, bevelThickness: b, bevelSize: b, bevelSegments: 1, steps: 1,
  });
  g.rotateX(-Math.PI / 2);
  g.translate(0, b, 0);
  g.computeVertexNormals();
  return g;
}

/** Tapered tube along a Catmull-Rom path. radius is a number or (t)=>r. */
export function tube(points, radius, radial = 8, seg = 24, caps = true) {
  const curve = new THREE.CatmullRomCurve3(points);
  const fr = curve.computeFrenetFrames(seg, false);
  const pos = [], idx = [];
  const rf = typeof radius === 'function' ? radius : () => radius;
  for (let i = 0; i <= seg; i++) {
    const t = i / seg;
    const P = curve.getPointAt(t), N = fr.normals[i], B = fr.binormals[i], r = rf(t);
    for (let j = 0; j < radial; j++) {
      const a = (j / radial) * TAU, ca = Math.cos(a) * r, sa = Math.sin(a) * r;
      pos.push(P.x + N.x * ca + B.x * sa, P.y + N.y * ca + B.y * sa, P.z + N.z * ca + B.z * sa);
    }
  }
  for (let i = 0; i < seg; i++) {
    for (let j = 0; j < radial; j++) {
      const a = i * radial + j, b = i * radial + ((j + 1) % radial), c = a + radial, d = b + radial;
      idx.push(a, c, b, b, c, d);
    }
  }
  if (caps) {
    for (const end of [0, seg]) {
      const P = curve.getPointAt(end / seg);
      const ci = pos.length / 3;
      pos.push(P.x, P.y, P.z);
      for (let j = 0; j < radial; j++) {
        const a = end * radial + j, b = end * radial + ((j + 1) % radial);
        if (end === 0) idx.push(ci, b, a); else idx.push(ci, a, b);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Noise-displaced icosphere rock/blob, flat shaded. */
export function blob(r, seed = 1, { detail = 1, squash = 1, amp = 0.3, freq = 1.3 } = {}) {
  const g = new THREE.IcosahedronGeometry(1, detail);
  g.deleteAttribute('uv');
  radial(g, amp, freq, seed);
  xf(g, { sx: r, sy: r * squash, sz: r });
  return g;
}

/** Faceted gem/crystal prism: pointed top, short pointed foot. */
export function crystal(r, h, sides = 6, seed = 0) {
  const g = lathe([[0, -h * 0.12], [r * 0.92, 0], [r, h * 0.1], [r, h * 0.66], [r * 0.55, h * 0.88], [0, h]], sides);
  const rnd = rng(seed + 11);
  const p = g.attributes.position;
  const jx = (rnd() - 0.5) * r * 0.3, jz = (rnd() - 0.5) * r * 0.3;
  for (let i = 0; i < p.count; i++) {
    const t = smooth(h * 0.5, h, p.getY(i));
    p.setX(i, p.getX(i) + jx * t);
    p.setZ(i, p.getZ(i) + jz * t);
  }
  g.computeVertexNormals();
  return g;
}

/** Adds skinIndex/skinWeight binding every vertex 100% to one bone. */
export function bind(geo, bone) {
  const n = geo.attributes.position.count;
  const si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) { si[i * 4] = bone; sw[i * 4] = 1; }
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
  return geo;
}

/** Per-face colour (flat) from the triangle centroid; geometry must be non-indexed. */
export function paintFaces(geo, fn) {
  const p = geo.attributes.position, c = geo.attributes.color;
  const out = new THREE.Color();
  for (let i = 0; i < p.count; i += 3) {
    const cx = (p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3, cy = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3,
      cz = (p.getZ(i) + p.getZ(i + 1) + p.getZ(i + 2)) / 3;
    out.setRGB(c.getX(i), c.getY(i), c.getZ(i));
    fn(cx, cy, cz, out, i / 3);
    for (let k = 0; k < 3; k++) c.setXYZ(i + k, out.r, out.g, out.b);
  }
  return geo;
}

/** Brightness multiplier to push a colour into HDR (bloom) range. */
export function hdr(geo, k) {
  return shade(geo, () => k);
}

export function countTriangles(geo) {
  return (geo.index ? geo.index.count : geo.attributes.position.count) / 3;
}

/** Bevelled extrusion of an XY outline along Z, centred on z=0 (arch voussoirs, wedges). */
export function slab(pts, depth, bevel = 0.03) {
  const shape = new THREE.Shape(pts.map((q) => new THREE.Vector2(q[0], q[1])));
  const b = Math.min(bevel, depth * 0.4);
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.001, depth - 2 * b), bevelEnabled: b > 0, bevelThickness: b, bevelSize: b, bevelSegments: 1, steps: 1,
  });
  g.translate(0, 0, -(depth / 2 - b));
  g.computeVertexNormals();
  return g;
}
