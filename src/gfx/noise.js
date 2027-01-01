// Shared procedural noise: one tiny random texture + GLSL helpers, so every animated shader
// (sky clouds, water, lava, runes, glow flow) gets cheap smooth value noise with a single fetch per octave.
import * as THREE from 'three';

const N = 128;

export function createNoiseTexture() {
  const data = new Uint8Array(N * N * 4);
  // Small deterministic LCG so the look is identical on every load.
  let s = 0x9e3779b1;
  for (let i = 0; i < data.length; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    data[i] = s >>> 24;
  }
  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/** GLSL: needs `uniform sampler2D uNoise;` declared by the including shader. */
export const NOISE_GLSL = /* glsl */`
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return texture2D(uNoise, (i + f + 0.5) * ${(1 / N).toFixed(8)}).r;
}
vec2 vnoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return texture2D(uNoise, (i + f + 0.5) * ${(1 / N).toFixed(8)}).gb;
}
float fbm3(vec2 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 3; i++) { s += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; }
  return s * 1.14;
}
float fbm4(vec2 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; }
  return s * 1.07;
}
`;
