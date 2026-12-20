// Post pipeline. The scene ALWAYS renders into one HDR half-float target (on every tier), so scene programs
// are compiled exactly once (renderer state and output target never change => tier switches cost no recompiles).
//   scene -> [UnrealBloom, additive in-place, medium/high] -> grade pass (CA, vignette, tone map, sRGB)
//         -> [FXAA, medium/high] -> screen.
// Low skips bloom and FXAA and the grade pass writes straight to the screen (MSAA scene target instead).
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

const QUAD_VERT = /* glsl */`
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }`;

const GRADE_FRAG = /* glsl */`
precision highp float;
uniform sampler2D tScene;
uniform float uTime;
uniform float uChroma;
uniform float uVignette;
uniform float uLowHp;
uniform float uDraw;
uniform float uFlash;
uniform float uSat;
uniform float uGrade;
varying vec2 vUv;

vec3 aces( vec3 x ) {
  return clamp( ( x * ( 2.51 * x + 0.03 ) ) / ( x * ( 2.43 * x + 0.59 ) + 0.14 ), 0.0, 1.0 );
}
vec3 toSrgb( vec3 c ) {
  return mix( c * 12.92, 1.055 * pow( c, vec3( 1.0 / 2.4 ) ) - 0.055, step( 0.0031308, c ) );
}

void main() {
  vec2 c = vUv - 0.5;
  float r2 = dot( c, c );
  vec3 col;
  if ( uChroma > 0.001 ) {
    vec2 off = c * ( r2 * 0.8 + 0.05 ) * uChroma * 0.05;
    col = vec3( texture2D( tScene, vUv + off ).r, texture2D( tScene, vUv ).g, texture2D( tScene, vUv - off ).b );
  } else {
    col = texture2D( tScene, vUv ).rgb;
  }

  float lum = dot( col, vec3( 0.2126, 0.7152, 0.0722 ) );
  // Draw mode: cool desaturated focus.
  col = mix( col, vec3( lum ) * vec3( 0.82, 0.95, 1.18 ), uDraw * 0.55 );
  col *= 1.0 - uDraw * 0.12;
  col += vec3( 1.0, 0.95, 0.85 ) * uFlash * 1.6;

  col = aces( col * 0.82 );

  vec3 s = toSrgb( col );
  if ( uGrade > 0.5 ) {
    float l = dot( s, vec3( 0.299, 0.587, 0.114 ) );
    s = mix( s, s * s * ( 3.0 - 2.0 * s ), 0.28 );                       // contrast S-curve
    s *= mix( vec3( 0.93, 1.0, 1.08 ), vec3( 1.07, 1.0, 0.9 ), smoothstep( 0.15, 0.85, l ) ); // teal shadows / warm highlights
    l = dot( s, vec3( 0.299, 0.587, 0.114 ) );
    s = mix( vec3( l ), s, uSat * 1.12 );
  } else {
    s = mix( vec3( dot( s, vec3( 0.299, 0.587, 0.114 ) ) ), s, uSat );
  }

  float d = length( c ) * 1.414;
  float vig = smoothstep( 0.45, 1.15, d );
  s = mix( s, s * vec3( 0.55, 0.45, 0.8 ), vig * clamp( 0.32 + uVignette, 0.0, 1.0 ) );
  if ( uLowHp > 0.001 ) {
    float beat = sin( uTime * ( 6.0 + uLowHp * 3.0 ) );
    float pulse = 0.5 + 0.5 * pow( max( beat, 0.0 ), 2.0 ) + 0.18 * pow( max( sin( uTime * ( 6.0 + uLowHp * 3.0 ) - 1.2 ), 0.0 ), 2.0 );
    float red = smoothstep( 0.22, 1.0, d ) * uLowHp * pulse;
    s = mix( s, vec3( 0.78, 0.03, 0.08 ), clamp( red * 0.85, 0.0, 0.9 ) );
    s = mix( s, vec3( dot( s, vec3( 0.333 ) ) ), uLowHp * 0.25 );
  }

  // Interleaved-gradient dither hides banding in the sky gradient.
  float ign = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
  s += ( ign - 0.5 ) / 255.0;
  gl_FragColor = vec4( clamp( s, 0.0, 1.0 ), 1.0 );
}`;

const FXAA_FRAG = /* glsl */`
precision highp float;
uniform sampler2D tLdr;
uniform vec2 uTexel;
varying vec2 vUv;
void main() {
  vec3 rgbNW = texture2D( tLdr, vUv + vec2( -1.0, -1.0 ) * uTexel ).rgb;
  vec3 rgbNE = texture2D( tLdr, vUv + vec2( 1.0, -1.0 ) * uTexel ).rgb;
  vec3 rgbSW = texture2D( tLdr, vUv + vec2( -1.0, 1.0 ) * uTexel ).rgb;
  vec3 rgbSE = texture2D( tLdr, vUv + vec2( 1.0, 1.0 ) * uTexel ).rgb;
  vec3 rgbM = texture2D( tLdr, vUv ).rgb;
  const vec3 L = vec3( 0.299, 0.587, 0.114 );
  float lNW = dot( rgbNW, L ), lNE = dot( rgbNE, L ), lSW = dot( rgbSW, L ), lSE = dot( rgbSE, L ), lM = dot( rgbM, L );
  float lMin = min( lM, min( min( lNW, lNE ), min( lSW, lSE ) ) );
  float lMax = max( lM, max( max( lNW, lNE ), max( lSW, lSE ) ) );
  if ( lMax - lMin < max( 0.03, lMax * 0.1 ) ) { gl_FragColor = vec4( rgbM, 1.0 ); return; }
  vec2 dir = vec2( -( ( lNW + lNE ) - ( lSW + lSE ) ), ( ( lNW + lSW ) - ( lNE + lSE ) ) );
  float reduce = max( ( lNW + lNE + lSW + lSE ) * 0.25 * 0.125, 1.0 / 128.0 );
  float rcp = 1.0 / ( min( abs( dir.x ), abs( dir.y ) ) + reduce );
  dir = clamp( dir * rcp, vec2( -8.0 ), vec2( 8.0 ) ) * uTexel;
  vec3 a = 0.5 * ( texture2D( tLdr, vUv + dir * ( 1.0 / 3.0 - 0.5 ) ).rgb + texture2D( tLdr, vUv + dir * ( 2.0 / 3.0 - 0.5 ) ).rgb );
  vec3 b = a * 0.5 + 0.25 * ( texture2D( tLdr, vUv + dir * -0.5 ).rgb + texture2D( tLdr, vUv + dir * 0.5 ).rgb );
  float lB = dot( b, L );
  gl_FragColor = vec4( ( lB < lMin || lB > lMax ) ? a : b, 1.0 );
}`;

export function createPost(renderer, uniforms, fx) {
  const gradeMat = new THREE.ShaderMaterial({
    vertexShader: QUAD_VERT,
    fragmentShader: GRADE_FRAG,
    uniforms: {
      tScene: { value: null },
      uTime: uniforms.uTime,
      uChroma: { value: 0 }, uVignette: { value: 0 }, uLowHp: { value: 0 }, uDraw: { value: 0 },
      uFlash: { value: 0 }, uSat: { value: 1 }, uGrade: { value: 1 },
    },
    depthTest: false, depthWrite: false, toneMapped: false,
  });
  const fxaaMat = new THREE.ShaderMaterial({
    vertexShader: QUAD_VERT,
    fragmentShader: FXAA_FRAG,
    uniforms: { tLdr: { value: null }, uTexel: { value: new THREE.Vector2(1, 1) } },
    depthTest: false, depthWrite: false, toneMapped: false,
  });
  const quad = new FullScreenQuad(gradeMat);

  let sceneRT = null;
  let ldrRT = null;
  let bloom = null;
  let w = 2;
  let h = 2;
  let samples = 0;
  let bloomScale = 0.5;

  function makeScene() {
    if (sceneRT) sceneRT.dispose();
    sceneRT = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: true, samples, colorSpace: THREE.LinearSRGBColorSpace });
    sceneRT.texture.minFilter = sceneRT.texture.magFilter = THREE.LinearFilter;
    sceneRT.texture.generateMipmaps = false;
  }
  function ensureLdr() {
    if (ldrRT) return;
    ldrRT = new THREE.WebGLRenderTarget(w, h, { type: THREE.UnsignedByteType, depthBuffer: false });
    ldrRT.texture.minFilter = ldrRT.texture.magFilter = THREE.LinearFilter;
    ldrRT.texture.generateMipmaps = false;
  }
  function ensureBloom() {
    if (bloom) return;
    bloom = new UnrealBloomPass(new THREE.Vector2(Math.max(2, w * bloomScale), Math.max(2, h * bloomScale)), 0.55, 0.62, 1.0);
    bloom.enabled = true;
  }

  function resize(width, height) {
    w = Math.max(2, width | 0);
    h = Math.max(2, height | 0);
    makeScene();
    if (ldrRT) ldrRT.setSize(w, h);
    if (bloom) bloom.setSize(Math.max(2, w * bloomScale), Math.max(2, h * bloomScale));
    fxaaMat.uniforms.uTexel.value.set(1 / w, 1 / h);
  }

  function setTier(tier) {
    const wantSamples = tier.composer ? 0 : 4;
    bloomScale = tier.name === 'high' ? 0.75 : 0.5;
    if (wantSamples !== samples) { samples = wantSamples; makeScene(); }
    if (bloom) bloom.setSize(Math.max(2, w * bloomScale), Math.max(2, h * bloomScale));
  }

  function renderPost(tier, dt, forceAll) {
    const useBloom = forceAll || tier.bloom;
    const useFxaa = forceAll || tier.fxaa;
    if (useBloom) { ensureBloom(); bloom.render(renderer, null, sceneRT, dt, false); }
    const u = gradeMat.uniforms;
    u.tScene.value = sceneRT.texture;
    u.uChroma.value = (forceAll || tier.chroma) ? fx.chroma : 0;
    u.uVignette.value = tier.vignette ? fx.vignette : 0;
    u.uLowHp.value = fx.lowHp;
    u.uDraw.value = fx.drawMode;
    u.uFlash.value = fx.flash;
    u.uSat.value = fx.saturation;
    u.uGrade.value = tier.colorGrade ? 1 : 0;
    quad.material = gradeMat;
    if (useFxaa) {
      ensureLdr();
      renderer.setRenderTarget(ldrRT);
      quad.render(renderer);
      fxaaMat.uniforms.tLdr.value = ldrRT.texture;
      quad.material = fxaaMat;
    }
    renderer.setRenderTarget(null);
    quad.render(renderer);
    if (forceAll) {
      // Low tier draws the grade pass straight to the canvas: a distinct program variant, warmed here.
      quad.material = gradeMat;
      quad.render(renderer);
    }
  }

  return {
    get sceneTarget() { return sceneRT; },
    resize,
    setTier,
    render: renderPost,
    /** Allocate every pass target and compile every pass program once. */
    prepare() { ensureBloom(); ensureLdr(); },
    dispose() {
      if (sceneRT) sceneRT.dispose();
      if (ldrRT) ldrRT.dispose();
      if (bloom) bloom.dispose();
      gradeMat.dispose();
      fxaaMat.dispose();
      quad.dispose();
    },
  };
}
