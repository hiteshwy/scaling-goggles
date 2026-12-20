// Effect materials (all ShaderMaterial, fog off, HDR output for bloom) and shared geometries.
import { NOISE } from './glsl.js';

// ---------- fire orb / blast sphere / meteor rock ----------
const ORB_VERT = /* glsl */`
uniform float uTime, uDisp, uSpeed, uSeed;
varying vec3 vN, vLocal, vView;
varying float vD;
${NOISE}
void main() {
  vec3 n = normalize(position);
  float d = fbm3(n * 2.4 + vec3(0., -uTime * uSpeed, uSeed));
  vec3 p = position * (1. + (d - .5) * uDisp);
  vLocal = n; vD = d;
  vec4 wp = modelMatrix * vec4(p, 1.);
  vN = normalize(mat3(modelMatrix) * n);
  vView = cameraPosition - wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
const ORB_FRAG = /* glsl */`
uniform vec3 uCore, uMid, uEdge;
uniform float uTime, uSpeed, uSeed, uDissolve, uAlpha, uGain;
varying vec3 vN, vLocal, vView;
varying float vD;
${NOISE}
void main() {
  vec3 V = normalize(vView);
  float fr = 1. - clamp(dot(normalize(vN), V), 0., 1.);
  float n = fbm3(vLocal * 3.2 + vec3(uSeed, -uTime * uSpeed * 1.7, uTime * uSpeed * .4));
  #ifdef ROCK
    float crack = 1. - smoothstep(0., .075, abs(n - .5));
    float pulse = .75 + .25 * sin(uTime * 6. + vD * 9.);
    vec3 col = uEdge * (.5 + vD * 1.1) + crack * uMid * 3.2 * pulse + fr * fr * uMid * 1.6 + crack * uCore * .6;
    gl_FragColor = vec4(col, 1.);
  #else
    float heat = n + (1. - fr) * .55;
    vec3 col = mix(uEdge, uMid, smoothstep(.25, .65, heat));
    col = mix(col, uCore, smoothstep(.62, 1.05, heat));
    col *= uGain;
    float a = (.5 + .5 * (1. - fr)) * uAlpha;
    if (uDissolve > 0.) a *= smoothstep(uDissolve, uDissolve + .14, n + .12 * (1. - fr));
    gl_FragColor = vec4(col, a);
  #endif
  #include <colorspace_fragment>
}`;

// ---------- flat discs: shockwave / scorch / miasma / warning / sigil ----------
const DISC_VERT = /* glsl */`
varying vec2 vP;
void main() { vP = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`;
const DISC_FRAG = /* glsl */`
uniform vec3 uColA, uColB;
uniform float uMode, uProg, uAlpha, uThick, uTime, uSeed;
varying vec2 vP;
${NOISE}
float sdTri(vec2 p, float r) {
  const float k = 1.7320508;
  p.x = abs(p.x) - r;
  p.y = p.y + r / k;
  if (p.x + k * p.y > 0.) p = vec2(p.x - k * p.y, -k * p.x - p.y) * .5;
  p.x -= clamp(p.x, -2. * r, 0.);
  return -length(p) * sign(p.y);
}
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
void main() {
  float r = length(vP);
  float ang = atan(vP.y, vP.x);
  vec3 col = vec3(0.);
  float a = 0.;
  if (uMode < .5) {
    float rr = uProg, w = uThick;
    float edge = smoothstep(rr - w, rr, r) * (1. - smoothstep(rr, rr + w * .25, r));
    float n = vn2(vec2(ang * 4., r * 10. - uTime * 2. + uSeed));
    a = edge * (.6 + .6 * n) * uAlpha;
    col = mix(uColB, uColA, smoothstep(rr - w, rr, r));
  } else if (uMode < 1.5) {
    float d = r + (fbm2(vP * 3. + uSeed) - .5) * .6;
    a = (1. - smoothstep(.15, .95, d)) * uAlpha;
    float ember = (1. - uProg) * (1. - smoothstep(0., .55, d));
    col = uColB * .2 + uColA * ember * 1.4;
  } else if (uMode < 2.5) {
    float d = r / max(uProg, .05);
    float inside = 1. - smoothstep(.72, 1., d);
    float n = fbm2(vP * 3.2 + vec2(uTime * .25, -uTime * .2) + uSeed);
    vec2 g = vP * 7.;
    vec2 id = floor(g);
    vec2 f = fract(g) - .5;
    float h = h21(id + uSeed), h2 = h21(id + 31.7);
    float ph = fract(uTime * (.25 + .3 * h) + h * 7.);
    float bub = smoothstep(.05, 0., abs(length(f) - (.1 + .22 * ph))) * (1. - ph) * step(.5, h2);
    float edge = smoothstep(.84, .96, d) * (1. - smoothstep(.96, 1., d));
    a = (inside * (n * .8 + .12) * .7 + inside * bub * .9 + edge) * uAlpha;
    col = mix(uColB, uColA, clamp(n + bub, 0., 1.)) * (1. + bub * 2.5 + edge * 2.2);
  } else if (uMode < 3.5) {
    float pulse = .5 + .5 * sin(uTime * (5. + uProg * 14.));
    float ring1 = smoothstep(.02, 0., abs(r - .965));
    float dash = step(.5, fract(ang / 6.2832 * 18. + uTime * .4));
    float ring2 = smoothstep(.022, 0., abs(r - .87)) * dash;
    float rt = mix(.95, .1, uProg);
    float ring3 = smoothstep(.035, 0., abs(r - rt));
    float tri = smoothstep(.02, 0., abs(sdTri(rot(uTime * .35) * vP, .5)));
    float spokes = smoothstep(.03, 0., abs(sin(ang * 3. + uTime * .35) * r)) * step(.36, r) * step(r, .8) * .35;
    float fill = (1. - smoothstep(.0, 1., r)) * (.1 + .22 * uProg + .1 * pulse * uProg);
    float lines = ring1 * 1.1 + ring2 * .9 + ring3 * 1.6 + tri * (.8 + .6 * pulse) + spokes;
    a = clamp(lines + fill, 0., 1.) * uAlpha * (1. - smoothstep(.98, 1.04, r));
    col = uColA * lines * 1.6 / max(lines + fill, .001) + uColB * fill * 1.2 / max(lines + fill, .001);
  } else {
    vec2 p = rot(uTime * .45) * vP;
    float a1 = smoothstep(.02, 0., abs(r - .94));
    float a2 = smoothstep(.018, 0., abs(r - .66));
    float sp = smoothstep(.025, 0., abs(sin(atan(p.y, p.x) * 3.) * r)) * step(.66, r) * step(r, .94);
    vec2 q = abs(vP);
    float plus = step(min(q.x, q.y), .055) * step(max(q.x, q.y), .36) * (.7 + .3 * sin(uTime * 4.));
    float fill = (1. - smoothstep(0., 1., r)) * .22;
    float lines = a1 + a2 * .8 + sp * .6 + plus;
    a = clamp(lines + fill, 0., 1.) * uAlpha * (1. - smoothstep(.97, 1.02, r));
    col = uColA * lines * 1.5 / max(lines + fill, .001) + uColB * fill * 1.2 / max(lines + fill, .001);
  }
  if (a < .003) discard;
  gl_FragColor = vec4(col, a);
  #include <colorspace_fragment>
}`;

// ---------- hex shield dome ----------
const DOME_VERT = /* glsl */`
varying vec3 vLocal, vWorld;
void main() {
  vLocal = normalize(position);
  vec4 wp = modelMatrix * vec4(position, 1.);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
const DOME_FRAG = /* glsl */`
uniform vec3 uColA, uColB, uFwd;
uniform float uTime, uFade, uLocal;
uniform vec4 uRip[4];
varying vec3 vLocal, vWorld;
${NOISE}
vec3 hexCell(vec2 p) {
  const vec2 s = vec2(1.7320508, 1.);
  vec4 hC = floor(vec4(p, p - vec2(1., .5)) / s.xyxy) + .5;
  vec4 h = vec4(p - hC.xy * s, p - (hC.zw + .5) * s);
  bool first = dot(h.xy, h.xy) < dot(h.zw, h.zw);
  vec2 q = abs(first ? h.xy : h.zw);
  vec2 id = first ? hC.xy : hC.zw + .5;
  return vec3(.5 - max(dot(q, s * .5), q.y), h21(id), 0.);
}
void main() {
  vec3 n = normalize(vLocal);
  vec3 V = normalize(cameraPosition - vWorld);
  float fr = pow(clamp(1. - abs(dot(n, V)), 0., 1.), 2.2);
  vec2 uv = vec2(atan(n.z, n.x) * 2.4, n.y * 5.2) * 1.15;
  vec3 hc = hexCell(uv);
  float edge = smoothstep(.07, .0, hc.x);
  float cellFlick = .5 + .5 * sin(uTime * 1.6 + hc.y * 40.);
  float rip = 0.;
  for (int i = 0; i < 4; i++) {
    float age = uTime - uRip[i].w;
    if (age >= 0. && age < 1.3) {
      float d = acos(clamp(dot(n, uRip[i].xyz), -1., 1.));
      float front = age * 3.4;
      float w = (d - front) * 5.;
      rip += exp(-w * w) * (1. - age / 1.3) + exp(-d * d * 6.) * max(0., 1. - age * 3.);
    }
  }
  float scan = smoothstep(.9, 1., sin(n.y * 22. - uTime * 2.6)) * .25;
  float lines = edge * (.55 + .45 * cellFlick + rip * 2.2);
  float cells = (.07 + .08 * cellFlick + rip * .5) * (1. - edge);
  float aT = clamp(lines * .75 + cells + fr * .5 + scan * .5 + rip * .5, 0., 1.);
  vec3 col = uColA * (lines * 1.7 + fr * 0.9 + scan * 0.7 + rip * 1.2) + uColB * cells * 2.;
  float c = dot(n, uFwd);
  float centre = 1. - smoothstep(.5, .9, c);
  aT *= mix(1., centre * .6, uLocal);
  col *= mix(1., centre, uLocal);
  float a = aT * uFade;
  if (a < .003) discard;
  gl_FragColor = vec4(col, a);
  #include <colorspace_fragment>
}`;

// ---------- mirror prism shell ----------
const MIRROR_FRAG = /* glsl */`
uniform vec3 uColA, uColB, uFwd;
uniform float uTime, uFade, uLocal, uFlash;
varying vec3 vLocal, vWorld;
${NOISE}
void main() {
  vec3 N = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
  vec3 V = normalize(cameraPosition - vWorld);
  if (dot(N, V) < 0.) N = -N;
  float ndv = clamp(dot(N, V), 0., 1.);
  float fr = pow(clamp(1. - ndv, 0., 1.), 1.6);
  vec3 L = normalize(vec3(sin(uTime * .9), .8, cos(uTime * .9)));
  float spec = pow(max(dot(reflect(-V, N), L), 0.), 22.);
  float hs = h31(floor(N * 4.) + 3.);
  float glint = pow(max(0., sin(uTime * 2.4 + hs * 25.)), 28.);
  vec3 prism = .5 + .5 * cos(6.2832 * (ndv * 1.1 + vec3(0., .33, .67)) + uTime * .8);
  vec3 col = mix(uColA, prism * uColA * 1.6, .55) * (.45 + fr * 1.3) + uColB * (spec * 5. + glint * 4.5);
  col += uColB * uFlash * 1.1;
  float a = (.2 + fr * .5 + spec * .6 + glint * .6 + uFlash * .25);
  float c = dot(normalize(vLocal), uFwd);
  float centre = 1. - smoothstep(.5, .9, c);
  a *= mix(1., centre * .6, uLocal);
  col *= mix(1., centre, uLocal);
  a = clamp(a, 0., 1.) * uFade;
  if (a < .003) discard;
  gl_FragColor = vec4(col, a);
  #include <colorspace_fragment>
}`;

// ---------- ice shards (instanced) ----------
const ICE_VERT = /* glsl */`
attribute float aVar;
varying vec3 vWorld, vLocal;
varying float vVar;
void main() {
  vVar = aVar;
  vLocal = position;
  vec4 lp = vec4(position, 1.);
  #ifdef USE_INSTANCING
    lp = instanceMatrix * lp;
  #endif
  vec4 wp = modelMatrix * lp;
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
const ICE_FRAG = /* glsl */`
uniform vec3 uColA, uColB, uColC;
uniform float uTime, uHit;
varying vec3 vWorld, vLocal;
varying float vVar;
${NOISE}
void main() {
  vec3 N = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
  vec3 V = normalize(cameraPosition - vWorld);
  if (dot(N, V) < 0.) N = -N;
  float ndv = clamp(dot(N, V), 0., 1.);
  float fr = pow(clamp(1. - ndv, 0., 1.), 2.);
  float diff = .5 + .5 * dot(N, normalize(vec3(.4, .8, .3)));
  float h = clamp(vLocal.y, 0., 1.);
  vec3 base = mix(uColC, uColA, smoothstep(0., .8, h));
  float vein = 1. - smoothstep(0., .05, abs(fbm3(vWorld * 2.6 + vVar * 9.) - .5));
  float refr = .5 + .5 * sin(dot(reflect(-V, N), vec3(1., 2., 1.)) * 5. + vVar * 7.);
  vec3 col = base * (.4 + diff * .7) + uColB * (vein * .38 + pow(h, 3.) * .18) + uColA * fr * .9 + mix(uColC, uColB, refr) * .12;
  col += uColB * pow(max(dot(reflect(-V, N), normalize(vec3(.3, .9, .2))), 0.), 18.) * .9;
  col += uColB * uHit * 1.5;
  gl_FragColor = vec4(col, 1.);
  #include <colorspace_fragment>
}`;

// ---------- scrolling pillar ----------
const PILLAR_VERT = /* glsl */`
varying vec3 vN, vView;
varying vec2 vUv;
void main() {
  vUv = vec2(atan(position.z, position.x), position.y);
  vec4 wp = modelMatrix * vec4(position, 1.);
  vN = normalize(mat3(modelMatrix) * vec3(position.x, 0., position.z));
  vView = cameraPosition - wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
const PILLAR_FRAG = /* glsl */`
uniform vec3 uColA, uColB;
uniform float uTime, uAlpha, uSpeed, uGain;
varying vec3 vN, vView;
varying vec2 vUv;
${NOISE}
void main() {
  float y = vUv.y;
  float n = fbm2(vec2(vUv.x * 2.2, y * 3.5 - uTime * uSpeed));
  float facing = abs(dot(normalize(vN), normalize(vView)));
  float a = smoothstep(0., .08, y) * (1. - smoothstep(.55, 1., y)) * (n * 1.3 + .1) * (pow(clamp(facing, 0., 1.), 1.4) * .85 + .15) * uAlpha;
  if (a < .003) discard;
  vec3 col = mix(uColA, uColB, y) * uGain * (.6 + n);
  gl_FragColor = vec4(col, a);
  #include <colorspace_fragment>
}`;

export function createMaterials(THREE, uTime) {
  const col = (v) => new THREE.Color(v);
  const base = { fog: false, toneMapped: false };
  const add = { ...base, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending };

  const geos = {
    orb: new THREE.IcosahedronGeometry(1, 3),
    orbLow: new THREE.IcosahedronGeometry(1, 2),
    rock: new THREE.IcosahedronGeometry(1, 3),
    disc: new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2),
    dome: new THREE.SphereGeometry(1, 36, 24),
    mirror: new THREE.IcosahedronGeometry(1, 1),
    pillar: new THREE.CylinderGeometry(1, 1, 1, 24, 1, true).translate(0, 0.5, 0),
    shard: makeShard(THREE),
  };

  return {
    geos,
    orb(rock) {
      return new THREE.ShaderMaterial({
        uniforms: {
          uTime, uDisp: { value: 0.35 }, uSpeed: { value: 2.2 }, uSeed: { value: Math.random() * 10 },
          uCore: { value: col('#fff') }, uMid: { value: col('#fff') }, uEdge: { value: col('#fff') },
          uDissolve: { value: 0 }, uAlpha: { value: 1 }, uGain: { value: 1 },
        },
        vertexShader: ORB_VERT, fragmentShader: ORB_FRAG,
        defines: rock ? { ROCK: 1 } : {},
        ...(rock ? { ...base, transparent: false, depthWrite: true } : add),
      });
    },
    disc(mode, blending) {
      return new THREE.ShaderMaterial({
        uniforms: {
          uTime, uColA: { value: col('#fff') }, uColB: { value: col('#fff') }, uMode: { value: mode },
          uProg: { value: 0 }, uAlpha: { value: 1 }, uThick: { value: 0.2 }, uSeed: { value: Math.random() * 20 },
        },
        vertexShader: DISC_VERT, fragmentShader: DISC_FRAG,
        ...base, transparent: true, depthWrite: false, blending: blending === 'normal' ? THREE.NormalBlending : THREE.AdditiveBlending,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, side: THREE.DoubleSide,
      });
    },
    dome() {
      return new THREE.ShaderMaterial({
        uniforms: {
          uTime, uColA: { value: col('#fff') }, uColB: { value: col('#fff') }, uFade: { value: 1 }, uLocal: { value: 0 },
          uFwd: { value: new THREE.Vector3(0, 0, -1) },
          uRip: { value: [new THREE.Vector4(0, 1, 0, -99), new THREE.Vector4(0, 1, 0, -99), new THREE.Vector4(0, 1, 0, -99), new THREE.Vector4(0, 1, 0, -99)] },
        },
        vertexShader: DOME_VERT, fragmentShader: DOME_FRAG, ...add, side: THREE.DoubleSide,
      });
    },
    mirror() {
      return new THREE.ShaderMaterial({
        uniforms: {
          uTime, uColA: { value: col('#fff') }, uColB: { value: col('#fff') }, uFade: { value: 1 }, uLocal: { value: 0 },
          uFlash: { value: 0 }, uFwd: { value: new THREE.Vector3(0, 0, -1) },
        },
        vertexShader: DOME_VERT, fragmentShader: MIRROR_FRAG, ...add, side: THREE.DoubleSide,
      });
    },
    ice() {
      return new THREE.ShaderMaterial({
        uniforms: { uTime, uColA: { value: col('#9fe8ff') }, uColB: { value: col('#fff') }, uColC: { value: col('#2a5a9a') }, uHit: { value: 0 } },
        vertexShader: ICE_VERT, fragmentShader: ICE_FRAG, ...base, side: THREE.DoubleSide,
      });
    },
    pillar() {
      return new THREE.ShaderMaterial({
        uniforms: {
          uTime, uColA: { value: col('#fff') }, uColB: { value: col('#fff') }, uAlpha: { value: 1 }, uSpeed: { value: 1.4 }, uGain: { value: 2.5 },
        },
        vertexShader: PILLAR_VERT, fragmentShader: PILLAR_FRAG, ...add, side: THREE.DoubleSide,
      });
    },
    dispose() { for (const k in geos) geos[k].dispose(); },
  };
}

// Jagged crystal prism: 6-sided, slightly bulging, pointed tip; unit height, ~0.5 base radius.
function makeShard(THREE) {
  const rings = [[0, 0.5], [0.42, 0.46], [0.78, 0.24]];
  const pos = [];
  const side = 6;
  const jit = (i, j) => 0.86 + 0.28 * (((i * 7 + j * 13) * 9301 + 49297) % 233280) / 233280;
  const v = (r, i) => {
    const a = (i / side) * Math.PI * 2 + r * 0.35;
    const [y, rad] = rings[r];
    const k = rad * jit(i, r);
    return [Math.cos(a) * k, y, Math.sin(a) * k];
  };
  for (let r = 0; r < rings.length - 1; r++) {
    for (let i = 0; i < side; i++) {
      const a = v(r, i), b = v(r, (i + 1) % side), c = v(r + 1, i), d = v(r + 1, (i + 1) % side);
      pos.push(...a, ...c, ...b, ...b, ...c, ...d);
    }
  }
  const top = rings.length - 1;
  for (let i = 0; i < side; i++) {
    const a = v(top, i), b = v(top, (i + 1) % side);
    pos.push(...a, 0.06, 1, 0.02, ...b);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeBoundingSphere();
  return geo;
}
