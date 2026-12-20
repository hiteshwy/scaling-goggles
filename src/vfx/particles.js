// GPU particle system: fixed ring buffers of instanced quads whose motion, size, colour and rotation are all
// evaluated in the vertex shader from spawn-time attributes. The CPU only writes new particles (partial upload).
import { SPRITE } from './atlas.js';

const STRIDE = 28;            // floats per particle: p0 v s c0 c1 m w (7 x vec4)
const TAU = Math.PI * 2;
const GAIN = 0.55; // overall HDR gain: bloom is strong, keep colour readable

const VERT = /* glsl */`
uniform float uTime;
uniform float uNear;
attribute vec2 corner;
attribute vec4 aP0;
attribute vec4 aV;
attribute vec4 aS;
attribute vec4 aC0;
attribute vec4 aC1;
attribute vec4 aM;
attribute vec4 aW;
varying vec2 vUv;
varying vec4 vCol;
void main() {
  float t = uTime - aP0.w;
  float life = aV.w;
  vCol = vec4(0.);
  vUv = vec2(0.);
  if (t < 0. || t > life) { gl_Position = vec4(2., 2., 2., 1.); return; }
  float u = t / life;
  float drag = aM.z;
  float k = drag > 0.001 ? (1. - exp(-drag * t)) / drag : t;
  vec3 pos = aP0.xyz + aV.xyz * k;
  pos.y -= aM.y * .5 * t * t;
  float ph = aP0.w * 7.3 + aP0.x * 1.7 + aP0.z * 2.3;
  if (aW.x > 0.) {
    pos += aW.x * vec3(sin(t * aW.y + ph), sin(t * aW.y * .73 + ph * 1.9) * .6, cos(t * aW.y * .91 + ph * .7));
  }
  vec4 mv = viewMatrix * vec4(pos, 1.);
  float size = mix(aS.x, aS.y, u);
  vec2 c = corner;
  vec2 off;
  if (aM.w > 0.) {
    vec3 vel = aV.xyz * exp(-drag * t) + vec3(0., -aM.y * t, 0.);
    vec3 vv = (viewMatrix * vec4(vel, 0.)).xyz;
    float sp = length(vv.xy);
    vec2 d = sp > 1e-3 ? vv.xy / sp : vec2(1., 0.);
    float len = size * (1. + aM.w * length(vel));
    off = d * c.x * len + vec2(-d.y, d.x) * c.y * size;
  } else {
    float a = aS.z + aS.w * t;
    float ca = cos(a), sa = sin(a);
    off = vec2(ca * c.x - sa * c.y, sa * c.x + ca * c.y) * size;
  }
  mv.xy += off;
  gl_Position = projectionMatrix * mv;
  float fin = smoothstep(0., aW.w > .5 ? .04 : .06, u);
  float fout = aW.w > .5 ? 1. - smoothstep(.9, 1., u) : 1.;
  vec4 col = mix(aC0, aC1, u);
  float tw = aW.z > 0. ? 1. - aW.z * (.5 + .5 * sin(t * (7. + fract(ph) * 9.) + ph)) : 1.;
  col.a *= fin * fout * tw * smoothstep(uNear, uNear * 3., -mv.z);
  vCol = col;
  float s = aM.x;
  vec2 tile = vec2(mod(s, 4.), floor(s / 4.));
  vUv = (tile + (c * .5 + .5) * .94 + .03) * .25;
}`;

const FRAG = /* glsl */`
uniform sampler2D uAtlas;
varying vec2 vUv;
varying vec4 vCol;
void main() {
  if (vCol.a < .002) discard;
  vec4 t = texture2D(uAtlas, vUv);
  float a = vCol.a * t.a * t.r;
  if (a < .002) discard;
  gl_FragColor = vec4(vCol.rgb, a);
  #include <colorspace_fragment>
}`;

const DEFAULTS = {
  sprite: SPRITE.SOFT, life: [0.5, 0.8], size0: [0.2, 0.3], size1: [0.1, 0.2], speed: [1, 2], grav: 0, drag: 0,
  stretch: 0, rotVel: [0, 0], rot: 0, i0: 1, a0: 1, i1: 1, a1: 0, jitter: 0, wobble: [0, 0], twinkle: 0, hold: 0,
  cj: 0, alpha: false, hemi: false, up: 0,
};

/** Fills defaults so emit loops read plain numbers. */
export function definePreset(o) {
  const p = Object.assign({}, DEFAULTS, o);
  p.l0 = p.life[0]; p.l1 = p.life[1];
  p.sa0 = p.size0[0]; p.sa1 = p.size0[1]; p.sb0 = p.size1[0]; p.sb1 = p.size1[1];
  p.v0 = p.speed[0]; p.v1 = p.speed[1];
  p.rv0 = p.rotVel[0]; p.rv1 = p.rotVel[1];
  p.wa = p.wobble[0]; p.wf = p.wobble[1];
  return p;
}

class System {
  constructor(THREE, cap, atlas, blending, uTime) {
    this.cap = cap;
    this.head = 0;
    this.high = 0;
    this.data = new Float32Array(cap * STRIDE);
    for (let i = 0; i < cap; i++) this.data[i * STRIDE + 3] = -1e6;
    this.dirtyMin = cap; this.dirtyMax = -1; this.wrapped = false;
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('corner', new THREE.BufferAttribute(new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]), 2));
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    this.buffer = new THREE.InstancedInterleavedBuffer(this.data, STRIDE, 1);
    this.buffer.setUsage(THREE.DynamicDrawUsage);
    const names = ['aP0', 'aV', 'aS', 'aC0', 'aC1', 'aM', 'aW'];
    for (let i = 0; i < 7; i++) geo.setAttribute(names[i], new THREE.InterleavedBufferAttribute(this.buffer, 4, i * 4));
    geo.instanceCount = 0;
    this.geo = geo;
    this.material = new THREE.ShaderMaterial({
      uniforms: { uTime: uTime, uAtlas: { value: atlas.texture }, uNear: { value: 0.45 } },
      vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, depthTest: true, fog: false,
      blending, toneMapped: false,
    });
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = blending === THREE.AdditiveBlending ? 20 : 15;
    this.mesh.matrixAutoUpdate = false;
  }

  next() {
    const i = this.head;
    this.head = i + 1 === this.cap ? 0 : i + 1;
    if (i + 1 > this.high) this.high = i + 1;
    if (i < this.dirtyMin) this.dirtyMin = i;
    if (i > this.dirtyMax) this.dirtyMax = i;
    if (this.head === 0) this.wrapped = true;
    return i * STRIDE;
  }

  flush() {
    if (this.dirtyMax < 0) return;
    const buf = this.buffer;
    // ranges still pending means no render consumed the previous flush: upload everything
    const pending = buf.updateRanges.length > 0;
    buf.clearUpdateRanges();
    if (pending || (this.wrapped && this.dirtyMax - this.dirtyMin >= this.cap - 1)) buf.addUpdateRange(0, this.cap * STRIDE);
    else buf.addUpdateRange(this.dirtyMin * STRIDE, (this.dirtyMax - this.dirtyMin + 1) * STRIDE);
    buf.needsUpdate = true;
    this.geo.instanceCount = this.high;
    this.dirtyMin = this.cap; this.dirtyMax = -1; this.wrapped = false;
  }

  clear() {
    const d = this.data;
    for (let i = 0; i < this.cap; i++) d[i * STRIDE + 3] = -1e6;
    this.dirtyMin = 0; this.dirtyMax = this.cap - 1;
  }

  dispose() { this.geo.dispose(); this.material.dispose(); }
}

/** Two systems share one API: additive glow (default) and alpha-blended (smoke, dust). */
export function createParticles(THREE, scene, atlas, uTime, maxParticles) {
  const addCap = Math.floor(maxParticles * 0.72);
  const alphaCap = maxParticles - addCap;
  const add = new System(THREE, addCap, atlas, THREE.AdditiveBlending, uTime);
  const alpha = new System(THREE, alphaCap, atlas, THREE.NormalBlending, uTime);
  scene.add(add.mesh, alpha.mesh);
  const white = { r: 1, g: 1, b: 1 };

  const api = {
    add, alpha, scale: 1, time: uTime,
    rnd: Math.random,
    count(n) {
      const f = n * api.scale;
      const i = Math.floor(f);
      return i + (Math.random() < f - i ? 1 : 0);
    },
    /** Raw spawn of one particle. `age` > 0 starts it already mid-life (ambient warm start). */
    spawn(p, px, py, pz, vx, vy, vz, cA, cB, sizeMul, age) {
      const sys = p.alpha ? alpha : add;
      const o = sys.next();
      const d = sys.data;
      const r = Math.random;
      const life = p.l0 + (p.l1 - p.l0) * r();
      d[o] = px; d[o + 1] = py; d[o + 2] = pz; d[o + 3] = uTime.value - (age || 0);
      d[o + 4] = vx; d[o + 5] = vy + p.up; d[o + 6] = vz; d[o + 7] = life;
      d[o + 8] = (p.sa0 + (p.sa1 - p.sa0) * r()) * sizeMul;
      d[o + 9] = (p.sb0 + (p.sb1 - p.sb0) * r()) * sizeMul;
      d[o + 10] = p.rot ? r() * TAU : 0;
      d[o + 11] = p.rv0 + (p.rv1 - p.rv0) * r();
      const cj = (p.cj ? 1 + (r() - 0.5) * p.cj : 1) * GAIN;
      d[o + 12] = cA.r * p.i0 * cj; d[o + 13] = cA.g * p.i0 * cj; d[o + 14] = cA.b * p.i0 * cj; d[o + 15] = p.a0;
      d[o + 16] = cB.r * p.i1 * cj; d[o + 17] = cB.g * p.i1 * cj; d[o + 18] = cB.b * p.i1 * cj; d[o + 19] = p.a1;
      d[o + 20] = p.sprite; d[o + 21] = p.grav; d[o + 22] = p.drag; d[o + 23] = p.stretch;
      d[o + 24] = p.wa; d[o + 25] = p.wf; d[o + 26] = p.twinkle; d[o + 27] = p.hold;
    },
    /** Burst along direction (dx,dy,dz) with random `spread`; zero direction = full sphere. */
    emit(p, x, y, z, dx, dy, dz, spread, count, cA, cB, sizeMul, speedMul) {
      const n = api.count(count);
      cA = cA || white; cB = cB || cA; sizeMul = sizeMul || 1; speedMul = speedMul || 1;
      const jit = p.jitter;
      for (let i = 0; i < n; i++) {
        const u = Math.random() * 2 - 1, a = Math.random() * TAU, s = Math.sqrt(1 - u * u);
        let vx = dx + s * Math.cos(a) * spread, vy = dy + u * spread, vz = dz + s * Math.sin(a) * spread;
        if (p.hemi && vy < 0) vy = -vy * 0.6;
        const l = Math.sqrt(vx * vx + vy * vy + vz * vz) || 1;
        const sp = (p.v0 + (p.v1 - p.v0) * Math.random()) * speedMul / l;
        const jx = jit ? (Math.random() - 0.5) * 2 * jit : 0, jy = jit ? (Math.random() - 0.5) * 2 * jit : 0, jz = jit ? (Math.random() - 0.5) * 2 * jit : 0;
        api.spawn(p, x + jx, y + jy, z + jz, vx * sp, vy * sp, vz * sp, cA, cB, sizeMul, 0);
      }
    },
    /** Horizontal ring of particles at radius, flung outward. */
    ring(p, cx, cy, cz, radius, count, outSpeed, upSpeed, cA, cB, sizeMul) {
      const n = api.count(count);
      cA = cA || white; cB = cB || cA; sizeMul = sizeMul || 1;
      for (let i = 0; i < n; i++) {
        const a = Math.random() * TAU, ca = Math.cos(a), sa = Math.sin(a);
        const os = outSpeed * (0.75 + Math.random() * 0.5);
        api.spawn(p, cx + ca * radius, cy, cz + sa * radius, ca * os, upSpeed * (0.6 + Math.random() * 0.8), sa * os, cA, cB, sizeMul, 0);
      }
    },
    /** Particles inside a cone around direction (unit) with half-angle `ang`. */
    cone(p, x, y, z, dx, dy, dz, ang, count, cA, cB, sizeMul, speedMul) {
      const n = api.count(count);
      cA = cA || white; cB = cB || cA; sizeMul = sizeMul || 1; speedMul = speedMul || 1;
      // orthonormal basis (ux,uy,uz) x (wx,wy,wz) around d
      let ux, uy, uz;
      if (Math.abs(dy) < 0.9) { ux = dz; uy = 0; uz = -dx; } else { ux = 0; uy = -dz; uz = dy; }
      const ul = Math.sqrt(ux * ux + uy * uy + uz * uz) || 1; ux /= ul; uy /= ul; uz /= ul;
      const wx = dy * uz - dz * uy, wy = dz * ux - dx * uz, wz = dx * uy - dy * ux;
      for (let i = 0; i < n; i++) {
        const t = Math.tan(ang) * Math.sqrt(Math.random()), a = Math.random() * TAU;
        const ca = Math.cos(a) * t, sa = Math.sin(a) * t;
        let vx = dx + ux * ca + wx * sa, vy = dy + uy * ca + wy * sa, vz = dz + uz * ca + wz * sa;
        const l = Math.sqrt(vx * vx + vy * vy + vz * vz) || 1;
        const sp = (p.v0 + (p.v1 - p.v0) * Math.random()) * speedMul / l;
        vx *= sp; vy *= sp; vz *= sp;
        const jx = p.jitter ? (Math.random() - 0.5) * 2 * p.jitter : 0;
        api.spawn(p, x + jx, y + (p.jitter ? (Math.random() - 0.5) * 2 * p.jitter : 0), z + (p.jitter ? (Math.random() - 0.5) * 2 * p.jitter : 0), vx, vy, vz, cA, cB, sizeMul, 0);
      }
    },
    /** Rate helper for streams: acc = {v:0}; returns whole particles to emit this frame (quality scaled later by emit). */
    rate(acc, perSecond, dt) {
      acc.v += perSecond * dt;
      const n = Math.floor(acc.v);
      acc.v -= n;
      return n;
    },
    flush() { add.flush(); alpha.flush(); },
    clear() { add.clear(); alpha.clear(); },
    liveEstimate() { return add.high + alpha.high; },
    dispose() { scene.remove(add.mesh, alpha.mesh); add.dispose(); alpha.dispose(); },
  };
  return api;
}
