// Ribbon trails: every trail lives in ONE dynamic geometry (one draw call). Camera-facing strips are built on the
// CPU into preallocated buffers. Auto trails record a moving head; manual trails are rewritten point by point.
import { NOISE } from './glsl.js';

const PTS = 32;
const MAX_TRAILS = 64;

const VERT = /* glsl */`
attribute vec2 aUV;
attribute vec4 aColor;
attribute vec3 aInfo;
varying vec2 vUv;
varying vec4 vCol;
varying vec3 vInfo;
void main() {
  vUv = aUV; vCol = aColor; vInfo = aInfo;
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.);
}`;

const FRAG = /* glsl */`
uniform float uTime;
varying vec2 vUv;
varying vec4 vCol;
varying vec3 vInfo;
${NOISE}
void main() {
  if (vCol.a < .003) discard;
  float across = 1. - abs(vUv.y);
  float core = pow(clamp(across, 0., 1.), 1.3);
  float n = fbm2(vec2(vUv.x * 1.6 - uTime * vInfo.z, vUv.y * 1.8 + vInfo.x * 13.));
  float body = mix(1., smoothstep(.15, .85, n + .25 * across), vInfo.y);
  float hot = pow(clamp(across, 0., 1.), 3.2);
  vec3 col = vCol.rgb * (body * .85 + hot * .9) * .6;
  float a = vCol.a * core * body;
  if (a < .003) discard;
  gl_FragColor = vec4(col, a);
  #include <colorspace_fragment>
}`;

export function createTrails(THREE, scene, uTime) {
  const vCount = MAX_TRAILS * PTS * 2;
  const pos = new Float32Array(vCount * 3);
  const uv = new Float32Array(vCount * 2);
  const col = new Float32Array(vCount * 4);
  const info = new Float32Array(vCount * 3);
  const idx = new Uint16Array(MAX_TRAILS * (PTS - 1) * 6);
  let k = 0;
  for (let t = 0; t < MAX_TRAILS; t++) {
    for (let i = 0; i < PTS - 1; i++) {
      const a = (t * PTS + i) * 2;
      idx[k++] = a; idx[k++] = a + 1; idx[k++] = a + 2; idx[k++] = a + 1; idx[k++] = a + 3; idx[k++] = a + 2;
    }
  }
  const geo = new THREE.BufferGeometry();
  const pA = new THREE.BufferAttribute(pos, 3); pA.setUsage(THREE.DynamicDrawUsage);
  const uA = new THREE.BufferAttribute(uv, 2); uA.setUsage(THREE.DynamicDrawUsage);
  const cA = new THREE.BufferAttribute(col, 4); cA.setUsage(THREE.DynamicDrawUsage);
  const iA = new THREE.BufferAttribute(info, 3); iA.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', pA);
  geo.setAttribute('aUV', uA);
  geo.setAttribute('aColor', cA);
  geo.setAttribute('aInfo', iA);
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  const material = new THREE.ShaderMaterial({
    uniforms: { uTime }, vertexShader: VERT, fragmentShader: FRAG,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false, toneMapped: false,
  });
  const mesh = new THREE.Mesh(geo, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 18;
  scene.add(mesh);

  const list = [];
  for (let i = 0; i < MAX_TRAILS; i++) {
    list.push({
      slot: i, active: false, manual: false, closing: false, n: 0, maxPts: PTS, life: 0.5, width: 0.2, alpha: 1,
      r0: 1, g0: 1, b0: 1, r1: 1, g1: 1, b1: 1, shape: 0, seed: 0, noise: 1, scroll: 3, minStep: 0.18,
      x: new Float32Array(PTS), y: new Float32Array(PTS), z: new Float32Array(PTS), t: new Float32Array(PTS),
      dirty: false,
    });
  }
  let cursor = 0;
  let camX = 0, camY = 0, camZ = 0;
  let qualityPts = 20;

  function zeroSlot(tr) {
    const base = tr.slot * PTS * 2;
    pos.fill(0, base * 3, (base + PTS * 2) * 3);
    col.fill(0, base * 4, (base + PTS * 2) * 4);
    tr.dirty = false;
    pA.needsUpdate = true; cA.needsUpdate = true;
  }

  const api = {
    mesh, material, active: 0,
    setQuality(q) { qualityPts = Math.min(PTS, Math.max(6, q.maxTrailSegments | 0)); },
    /** Reserve a trail slot. Recycles the oldest closing trail when full; returns null if none can be freed. */
    acquire(manual) {
      for (let n = 0; n < MAX_TRAILS; n++) {
        const tr = list[(cursor + n) % MAX_TRAILS];
        if (!tr.active) { cursor = (cursor + n + 1) % MAX_TRAILS; return api.init(tr, manual); }
      }
      for (let n = 0; n < MAX_TRAILS; n++) {
        const tr = list[n];
        if (tr.closing) return api.init(tr, manual);
      }
      return null;
    },
    init(tr, manual) {
      tr.active = true; tr.closing = false; tr.manual = !!manual; tr.n = 0; tr.alpha = 1; tr.dirty = true;
      tr.maxPts = manual ? PTS : qualityPts;
      tr.seed = Math.random(); tr.shape = 0; tr.noise = 1; tr.scroll = 3; tr.minStep = 0.18;
      api.active++;
      return tr;
    },
    /** Configure colours (linear HDR) and shape: shape 0 tapered tail, 1 uniform, 2 thin at both ends. */
    style(tr, c0, c1, width, life, shape, noise, scroll) {
      tr.r0 = c0.r; tr.g0 = c0.g; tr.b0 = c0.b; tr.r1 = c1.r; tr.g1 = c1.g; tr.b1 = c1.b;
      tr.width = width; tr.life = life; tr.shape = shape | 0;
      if (noise !== undefined) tr.noise = noise;
      if (scroll !== undefined) tr.scroll = scroll;
    },
    /** Auto trail: move the head. */
    push(tr, x, y, z) {
      const n = tr.n;
      const t = uTime.value;
      if (n > 0) {
        const dx = x - tr.x[n - 1], dy = y - tr.y[n - 1], dz = z - tr.z[n - 1];
        if (dx * dx + dy * dy + dz * dz < tr.minStep * tr.minStep && n > 1) {
          tr.x[n - 1] = x; tr.y[n - 1] = y; tr.z[n - 1] = z;
          return;
        }
      }
      if (n >= tr.maxPts) {
        tr.x.copyWithin(0, 1, n); tr.y.copyWithin(0, 1, n); tr.z.copyWithin(0, 1, n); tr.t.copyWithin(0, 1, n);
        tr.n = n - 1;
      }
      const m = tr.n++;
      tr.x[m] = x; tr.y[m] = y; tr.z[m] = z; tr.t[m] = t;
    },
    setPoint(tr, i, x, y, z) { tr.x[i] = x; tr.y[i] = y; tr.z[i] = z; },
    setCount(tr, n) { tr.n = n > PTS ? PTS : n; },
    /** Auto trails fade out and free themselves; manual trails free immediately. */
    release(tr) {
      if (!tr || !tr.active) return;
      if (tr.manual) { tr.active = false; api.active--; zeroSlot(tr); return; }
      tr.closing = true;
    },
    clear() { for (let i = 0; i < MAX_TRAILS; i++) { const tr = list[i]; if (tr.active) { tr.active = false; zeroSlot(tr); } } api.active = 0; },
    update(camera) {
      if (api.active === 0) return;
      camX = camera.position.x; camY = camera.position.y; camZ = camera.position.z;
      const now = uTime.value;
      let touched = false;
      for (let s = 0; s < MAX_TRAILS; s++) {
        const tr = list[s];
        if (!tr.active) continue;
        if (!tr.manual) {
          // drop expired points from the tail
          let drop = 0;
          while (drop < tr.n && now - tr.t[drop] > tr.life) drop++;
          if (drop > 0) {
            const keep = tr.n - drop;
            if (keep > 0) { tr.x.copyWithin(0, drop, tr.n); tr.y.copyWithin(0, drop, tr.n); tr.z.copyWithin(0, drop, tr.n); tr.t.copyWithin(0, drop, tr.n); }
            tr.n = keep;
          }
          if (tr.closing && tr.n < 2) { tr.active = false; api.active--; zeroSlot(tr); touched = true; continue; }
        }
        const n = tr.n;
        if (n < 2) { if (tr.dirty) { zeroSlot(tr); touched = true; } continue; }
        build(tr, n, now);
        touched = true;
      }
      if (touched) { pA.needsUpdate = true; uA.needsUpdate = true; cA.needsUpdate = true; iA.needsUpdate = true; }
    },
    dispose() { scene.remove(mesh); geo.dispose(); material.dispose(); },
  };

  function build(tr, n, now) {
    const base = tr.slot * PTS * 2;
    const manual = tr.manual;
    let along = 0;
    for (let i = 0; i < PTS; i++) {
      const j = i < n ? i : n - 1;
      const px = tr.x[j], py = tr.y[j], pz = tr.z[j];
      // tangent from neighbours
      const a = j > 0 ? j - 1 : 0, b = j < n - 1 ? j + 1 : n - 1;
      let tx = tr.x[b] - tr.x[a], ty = tr.y[b] - tr.y[a], tz = tr.z[b] - tr.z[a];
      const tl = Math.sqrt(tx * tx + ty * ty + tz * tz) || 1; tx /= tl; ty /= tl; tz /= tl;
      // side = tangent x toCamera
      const cx = camX - px, cy = camY - py, cz = camZ - pz;
      let sx = ty * cz - tz * cy, sy = tz * cx - tx * cz, sz = tx * cy - ty * cx;
      const sl = Math.sqrt(sx * sx + sy * sy + sz * sz) || 1; sx /= sl; sy /= sl; sz /= sl;
      let w, f;
      if (manual) {
        const u = n > 1 ? j / (n - 1) : 0;
        f = tr.shape === 2 ? Math.sin(u * Math.PI) : tr.shape === 1 ? 1 : u;
        w = tr.width * (0.15 + 0.85 * f);
      } else {
        const age = (now - tr.t[j]) / tr.life;
        f = age >= 1 ? 0 : 1 - age;
        w = tr.width * (j === n - 1 ? 1 : Math.pow(f, 0.75)) * (i < n ? 1 : 0);
      }
      if (j > 0 && i < n) {
        const dx = tr.x[j] - tr.x[j - 1], dy = tr.y[j] - tr.y[j - 1], dz = tr.z[j] - tr.z[j - 1];
        along += Math.sqrt(dx * dx + dy * dy + dz * dz);
      }
      const v = (base + i * 2) * 3;
      pos[v] = px + sx * w; pos[v + 1] = py + sy * w; pos[v + 2] = pz + sz * w;
      pos[v + 3] = px - sx * w; pos[v + 4] = py - sy * w; pos[v + 5] = pz - sz * w;
      const c = (base + i * 2) * 4;
      const al = tr.alpha * (i < n ? f : 0);
      const m = 1 - f;
      const r = tr.r0 + (tr.r1 - tr.r0) * m, g = tr.g0 + (tr.g1 - tr.g0) * m, bl = tr.b0 + (tr.b1 - tr.b0) * m;
      col[c] = r; col[c + 1] = g; col[c + 2] = bl; col[c + 3] = al;
      col[c + 4] = r; col[c + 5] = g; col[c + 6] = bl; col[c + 7] = al;
      const q = (base + i * 2) * 2;
      uv[q] = along; uv[q + 1] = -1; uv[q + 2] = along; uv[q + 3] = 1;
      const e = (base + i * 2) * 3;
      info[e] = tr.seed; info[e + 1] = tr.noise; info[e + 2] = tr.scroll;
      info[e + 3] = tr.seed; info[e + 4] = tr.noise; info[e + 5] = tr.scroll;
    }
    tr.dirty = true;
  }

  return api;
}
