// Stylised twilight sky dome: gradient, twinkling stars, a giant cratered moon with halo and
// moon-lit fbm clouds. One draw call; clouds are toggled with a uniform (never a define).
import * as THREE from 'three';
import { NOISE_GLSL } from './noise.js';

const vert = /* glsl */`
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;
}`;

const frag = /* glsl */`
precision highp float;
uniform float uTime;
uniform float uClouds;
uniform vec3 uMoonDir;
uniform vec3 uZenith;
uniform vec3 uMid;
uniform vec3 uHorizon;
uniform vec3 uVoid;
uniform vec3 uMoonColor;
uniform sampler2D uNoise;
varying vec3 vDir;
${NOISE_GLSL}

float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}

float starLayer(vec3 d, float scale, float density, float size) {
  vec3 p = d * scale;
  vec3 cell = floor(p);
  vec3 f = fract(p) - 0.5;
  float h = hash13(cell);
  if (h < density) return 0.0;
  vec3 off = vec3(hash13(cell + 7.1), hash13(cell + 13.7), hash13(cell + 29.3)) - 0.5;
  float dist = length(f - off * 0.6);
  float tw = 0.65 + 0.35 * sin(uTime * (1.2 + h * 3.0) + h * 60.0);
  float bright = 0.4 + 2.2 * pow(fract(h * 91.7), 4.0);
  return smoothstep(size, 0.0, dist) * bright * tw;
}

void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 md = normalize(uMoonDir);
  float moonAz = dot(normalize(d.xz + 1e-4), normalize(md.xz));

  // Base gradient: void-violet below, warm glow at the horizon, deep night at the zenith.
  float up = max(h, 0.0);
  vec3 col = mix(uMid, uZenith, pow(smoothstep(0.0, 0.85, up), 0.65));
  float glow = exp(-up * 6.5) * (0.45 + 0.55 * (moonAz * 0.5 + 0.5));
  col += uHorizon * glow * 0.42;
  col += uHorizon * exp(-up * 22.0) * 0.35;
  if (h < 0.0) {
    float t = smoothstep(0.0, -0.6, h);
    vec3 horizonCol = uMid + uHorizon * 0.42 * (0.45 + 0.55 * (moonAz * 0.5 + 0.5)) + uHorizon * 0.35;
    col = mix(horizonCol, uVoid, t);
  }

  // Stars (fade towards the horizon glow).
  float starFade = smoothstep(0.02, 0.35, h);
  vec3 stars = vec3(0.0);
  if (starFade > 0.0) {
    float s = starLayer(d, 46.0, 0.80, 0.11) + starLayer(d, 90.0, 0.72, 0.16) * 0.7;
    stars = vec3(0.85, 0.9, 1.2) * s * starFade;
  }

  // Moon: shaded disc with maria + crater rings, limb darkening and a soft halo.
  float cosA = dot(d, md);
  float ang = acos(clamp(cosA, -1.0, 1.0));
  const float R = 0.125;
  vec3 moon = vec3(0.0);
  float halo = exp(-ang * 7.0) * 0.55 + exp(-ang * 2.2) * 0.14;
  if (ang < R * 1.02 && cosA > 0.0) {
    vec3 u = normalize(cross(vec3(0.0, 1.0, 0.0), md));
    vec3 v = cross(md, u);
    vec2 q = vec2(dot(d, u), dot(d, v)) / R;
    float r2 = dot(q, q);
    float z = sqrt(max(1.0 - r2, 0.0));
    vec3 n = vec3(q, z);
    float shade = 0.62 + 0.38 * dot(n, normalize(vec3(-0.45, 0.35, 0.82)));
    float limb = mix(0.65, 1.0, pow(z, 0.45));
    float mare = smoothstep(0.46, 0.66, fbm3(q * 1.7 + 3.0));
    float crater = smoothstep(0.78, 0.96, vnoise(q * 7.0 + 11.0)) * 0.25;
    float rim = smoothstep(0.9, 1.0, vnoise(q * 11.0 + 31.0)) * 0.18;
    vec3 surf = mix(uMoonColor, uMoonColor * vec3(0.62, 0.64, 0.80), mare * 0.8);
    surf *= 1.0 - crater + rim;
    float edge = 1.0 - smoothstep(R * 0.985, R * 1.01, ang);
    moon = surf * shade * limb * 1.55 * edge;
    stars = vec3(0.0);
  }
  vec3 haloCol = mix(uMoonColor, vec3(0.62, 0.55, 1.0), 0.45) * halo * 0.55;

  vec3 sky = col + stars + haloCol + moon;

  // Clouds: two fbm layers projected on a plane, lit on their moon-facing edges.
  if (uClouds > 0.5 && h > -0.02) {
    float hh = max(h, 0.0);
    vec2 uv = d.xz / (hh + 0.28) * 1.15;
    vec2 drift = vec2(uTime * 0.006, uTime * 0.0022);
    float n = fbm4(uv + drift);
    float cov = smoothstep(0.44, 0.82, n) * smoothstep(0.0, 0.16, hh);
    float n2 = fbm3(uv + drift + md.xz * 0.12);
    float edge = clamp((n - n2) * 5.5, 0.0, 1.0);
    float lit = clamp(0.35 + 0.65 * (moonAz * 0.5 + 0.5), 0.0, 1.0);
    vec3 cdark = mix(uZenith * 1.8 + vec3(0.02, 0.015, 0.06), uMid * 1.25, smoothstep(0.1, 0.6, n));
    vec3 clit = mix(uHorizon * 0.9, uMoonColor * 0.85, smoothstep(0.0, 0.5, hh));
    vec3 ccol = cdark + clit * edge * (0.35 + 0.8 * lit) * cov;
    ccol += uHorizon * exp(-hh * 9.0) * 0.28;
    sky = mix(sky, ccol, cov * 0.88);
    float wisp = smoothstep(0.5, 0.9, fbm3(uv * vec2(0.5, 1.7) + drift * 1.6 + 5.0)) * smoothstep(0.05, 0.4, hh) * 0.28;
    sky = mix(sky, sky + uMoonColor * 0.16 + vec3(0.04, 0.03, 0.1), wisp);
  }

  gl_FragColor = vec4(sky, 1.0);
}`;

export function createSky(uniforms, noiseTex) {
  const moonDirection = new THREE.Vector3(0.34, 0.42, -0.84).normalize();
  const mat = new THREE.ShaderMaterial({
    vertexShader: vert,
    fragmentShader: frag,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
    toneMapped: false,
    uniforms: {
      uTime: uniforms.uTime,
      uClouds: { value: 1 },
      uNoise: { value: noiseTex },
      uMoonDir: { value: moonDirection },
      uZenith: { value: new THREE.Color('#0a0830') },
      uMid: { value: new THREE.Color('#3a2a85') },
      uHorizon: { value: new THREE.Color('#ff9e6b') },
      uVoid: { value: new THREE.Color('#1a1146') },
      uMoonColor: { value: new THREE.Color('#fff1c9') },
    },
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(450, 32, 20), mat);
  mesh.name = 'sky';
  mesh.renderOrder = -1000;
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = true;
  return {
    mesh,
    material: mat,
    moonDirection,
    setClouds(on) { mat.uniforms.uClouds.value = on ? 1 : 0; },
    update(camera) { mesh.position.copy(camera.position); },
    dispose() { mesh.geometry.dispose(); mat.dispose(); },
  };
}
