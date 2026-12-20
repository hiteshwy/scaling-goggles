// "Small Magic" material library. toon()/foliage() extend MeshToonMaterial through onBeforeCompile so
// they keep three's lights, point-light pool, shadows and fog; glow/water/lava/rune are ShaderMaterials.
// Every per-material knob is a uniform (never a define), and each family has a constant
// customProgramCacheKey, so identical option sets (and even different ones) share one compiled program.
import * as THREE from 'three';
import { NOISE_GLSL } from './noise.js';

const SHADOW_SIG = 'float getShadow( sampler2D shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord ) {';
// Dynamic shadow kill-switch: Low tier skips every shadow-map fetch without changing the program.
const SHADOW_PARS = THREE.ShaderChunk.shadowmap_pars_fragment.replace(SHADOW_SIG, SHADOW_SIG + '\n\tif ( uShadowOn < 0.5 ) return 1.0;');

const TOON_GRADIENT = /* glsl */`
uniform float uSteps;
uniform float uShadowOn;
uniform vec3 uRimColor;
uniform float uRimPower;
uniform float uRimStrength;
vec3 getGradientIrradiance( vec3 normal, vec3 lightDirection ) {
  float x = clamp( dot( normal, lightDirection ) * 0.5 + 0.5, 0.0, 1.0 );
  float q = x * uSteps;
  float fl = floor( q );
  float band = ( fl + smoothstep( 0.62, 1.0, fract( q ) ) ) / uSteps;
  return vec3( mix( 0.1, 1.0, min( band, 1.0 ) ) );
}`;

const SWAY_VERT = /* glsl */`
#include <begin_vertex>
{
  float swW = clamp( ( position.y - uSwayFrom ) / ( uSwayTo - uSwayFrom ), 0.0, 1.0 );
  swW *= swW;
  mat4 swM = modelMatrix;
  #ifdef USE_INSTANCING
    swM = modelMatrix * instanceMatrix;
  #endif
  vec2 swPh = swM[3].xz + position.xz * 1.3;
  float swT = uTime * 1.6;
  vec3 swOff = vec3(
    sin( swT + swPh.x * 0.9 + swPh.y * 0.6 ) + 0.35 * sin( swT * 2.7 + position.y * 5.0 + swPh.y ),
    0.0,
    cos( swT * 0.83 + swPh.y * 0.8 - swPh.x * 0.5 ) );
  transformed += swOff * ( uSway * swW * uSwayOn );
  transformed.y -= abs( swOff.x ) * uSway * swW * uSwayOn * 0.15;
}`;

const FOLIAGE_VERT = /* glsl */`
#include <begin_vertex>
vFoliageT = clamp( position.y / uHeight, 0.0, 1.0 );
{
  mat4 swM = modelMatrix;
  #ifdef USE_INSTANCING
    swM = modelMatrix * instanceMatrix;
  #endif
  vec2 swPh = swM[3].xz;
  float swT = uTime * 1.7;
  float gust = sin( swT * 0.5 + swPh.x * 0.12 + swPh.y * 0.09 ) * 0.5 + 0.5;
  vec3 swOff = vec3(
    sin( swT + swPh.x * 0.8 + swPh.y * 0.5 ) * ( 0.6 + gust * 0.8 ) + 0.25 * sin( swT * 3.1 + swPh.y * 2.0 ),
    0.0,
    cos( swT * 0.9 + swPh.y * 0.7 - swPh.x * 0.4 ) * 0.6 );
  float w = vFoliageT * vFoliageT * uSway * uSwayOn;
  transformed += swOff * w;
  transformed.y -= abs( swOff.x ) * w * 0.2;
}`;

const NOISE_FRAG_HEAD = /* glsl */`
precision highp float;
uniform float uTime;
uniform sampler2D uNoise;
${NOISE_GLSL}`;

const FOG_UNIFORMS = () => THREE.UniformsUtils.clone(THREE.UniformsLib.fog);

export function createMaterials({ uniforms, noiseTex }) {
  const toonRamps = { steps: 3 };

  function patchToon(shader, u, foliage) {
    Object.assign(shader.uniforms, u);
    shader.uniforms.uTime = uniforms.uTime;
    shader.uniforms.uShadowOn = uniforms.uShadowOn;
    shader.uniforms.uSwayOn = uniforms.uSwayOn;
    let v = shader.vertexShader;
    v = 'uniform float uTime;\nuniform float uSway;\nuniform float uSwayOn;\n' +
      (foliage ? 'uniform float uHeight;\nvarying float vFoliageT;\n' : 'uniform float uSwayFrom;\nuniform float uSwayTo;\n') + v;
    v = v.replace('#include <begin_vertex>', foliage ? FOLIAGE_VERT : SWAY_VERT);
    shader.vertexShader = v;

    let f = shader.fragmentShader;
    f = f.replace('#include <gradientmap_pars_fragment>', TOON_GRADIENT +
      (foliage ? '\nuniform vec3 uTip;\nuniform float uBaseDark;\nvarying float vFoliageT;' : ''));
    f = f.replace('#include <shadowmap_pars_fragment>', SHADOW_PARS);
    if (foliage) {
      f = f.replace('#include <color_fragment>',
        'diffuseColor.rgb = mix( diffuse * uBaseDark, uTip, smoothstep( 0.0, 1.0, vFoliageT ) );\n#include <color_fragment>');
    }
    f = f.replace('#include <opaque_fragment>', /* glsl */`
{
  float rimF = pow( 1.0 - clamp( dot( normalize( vViewPosition ), normal ), 0.0, 1.0 ), uRimPower );
  rimF = smoothstep( 0.18, 0.75, rimF );
  outgoingLight += uRimColor * ( rimF * uRimStrength );
}
#include <opaque_fragment>`);
    shader.fragmentShader = f;
  }

  function toonUniforms(o) {
    return {
      uSteps: { value: o.steps === undefined ? toonRamps.steps : o.steps },
      uRimColor: { value: new THREE.Color(o.rimColor === undefined ? '#9fb2ff' : o.rimColor) },
      uRimPower: { value: o.rimPower === undefined ? 2.6 : o.rimPower },
      uRimStrength: { value: o.rimStrength === undefined ? 0.55 : o.rimStrength },
      uSway: { value: o.sway || 0 },
      uSwayFrom: { value: o.swayFrom === undefined ? 0 : o.swayFrom },
      uSwayTo: { value: o.swayTo === undefined ? 1 : o.swayTo },
    };
  }

  /**
   * toon({ color, vertexColors=true, rimColor='#9fb2ff', rimPower=2.6, rimStrength=0.55, emissive, emissiveIntensity,
   *        steps=3, sway=0, swayFrom=0, swayTo=1, side, transparent, opacity })
   * sway displaces vertices more as local position.y goes from swayFrom (none) to swayTo (full): a robe hem
   * uses swayFrom=top, swayTo=0. Geometry without a `color` attribute must pass vertexColors:false.
   */
  function toon(o = {}) {
    const m = new THREE.MeshToonMaterial({
      color: o.color === undefined ? '#b8aee0' : o.color,
      vertexColors: o.vertexColors !== false,
      emissive: o.emissive === undefined ? '#000000' : o.emissive,
      emissiveIntensity: o.emissiveIntensity === undefined ? 1 : o.emissiveIntensity,
      side: o.side === undefined ? THREE.FrontSide : o.side,
      transparent: !!o.transparent,
      opacity: o.opacity === undefined ? 1 : o.opacity,
    });
    const u = toonUniforms(o);
    m.userData.toon = u;
    m.onBeforeCompile = (shader) => patchToon(shader, u, false);
    m.customProgramCacheKey = () => 'rd-toon-1';
    return m;
  }

  /** foliage({ color (base), color2 (tip), height=0.6 (local blade height), wind=0.12, vertexColors=false, side=DoubleSide }) */
  function foliage(o = {}) {
    const m = new THREE.MeshToonMaterial({
      color: o.color === undefined ? '#2f8a55' : o.color,
      vertexColors: !!o.vertexColors,
      side: o.side === undefined ? THREE.DoubleSide : o.side,
    });
    const u = toonUniforms({ rimColor: '#c8ffb0', rimStrength: 0.25, rimPower: 2.2, steps: 2, sway: o.wind === undefined ? 0.12 : o.wind });
    u.uHeight = { value: o.height === undefined ? 0.6 : o.height };
    u.uTip = { value: new THREE.Color(o.color2 === undefined ? '#9fe07a' : o.color2) };
    u.uBaseDark = { value: 0.55 };
    m.userData.toon = u;
    m.onBeforeCompile = (shader) => patchToon(shader, u, true);
    m.customProgramCacheKey = () => 'rd-foliage-1';
    return m;
  }

  const GLOW_VERT = /* glsl */`
varying vec2 vUv;
varying vec3 vN;
varying vec3 vV;
#include <color_pars_vertex>
void main() {
  vUv = uv;
  #include <color_vertex>
  #include <beginnormal_vertex>
  #include <defaultnormal_vertex>
  #include <begin_vertex>
  #include <project_vertex>
  vN = normalize( transformedNormal );
  vV = normalize( -mvPosition.xyz );
}`;

  const GLOW_FRAG = /* glsl */`
#include <common>
#include <color_pars_fragment>
uniform vec3 uColor;
uniform float uIntensity;
uniform float uFlow;
uniform float uFresnel;
uniform float uOpacity;
varying vec2 vUv;
varying vec3 vN;
varying vec3 vV;
${NOISE_FRAG_HEAD}
void main() {
  vec4 diffuseColor = vec4( uColor, 1.0 );
  #include <color_fragment>
  float k = 1.0;
  if ( uFlow > 0.0 ) {
    vec2 p = vUv * 3.0 + vN.xy * 0.7;
    float n = fbm3( p * 1.6 + vec2( uTime * uFlow * 0.35, -uTime * uFlow ) );
    float n2 = vnoise( p * 3.1 - vec2( uTime * uFlow * 0.6, 0.0 ) );
    k = 0.45 + 1.1 * n + 0.35 * n2;
  }
  float edge = 1.0;
  if ( uFresnel > 0.0 ) {
    edge = pow( 1.0 - clamp( abs( dot( normalize( vN ), normalize( vV ) ) ), 0.0, 1.0 ), uFresnel );
    k *= 0.3 + 1.5 * edge;
  }
  float a = uOpacity * ( uFresnel > 0.0 ? 0.35 + 0.65 * edge : 1.0 );
  gl_FragColor = vec4( diffuseColor.rgb * ( uIntensity * k ), a * diffuseColor.a );
}`;

  /** glow({ color, intensity=2, flow=0, fresnel=0, additive=true, opacity=1, vertexColors=false, side, depthTest=true, depthWrite=false })
   *  Unlit HDR emissive; instancing and instanceColor are supported. Not fogged on purpose (magic stays bright). */
  function glow(o = {}) {
    const additive = o.additive !== false;
    const opacity = o.opacity === undefined ? 1 : o.opacity;
    return new THREE.ShaderMaterial({
      vertexShader: GLOW_VERT,
      fragmentShader: GLOW_FRAG,
      uniforms: {
        uTime: uniforms.uTime,
        uNoise: { value: noiseTex },
        uColor: { value: new THREE.Color(o.color === undefined ? '#ffffff' : o.color) },
        uIntensity: { value: o.intensity === undefined ? 2 : o.intensity },
        uFlow: { value: o.flow || 0 },
        uFresnel: { value: o.fresnel || 0 },
        uOpacity: { value: opacity },
      },
      vertexColors: !!o.vertexColors,
      transparent: additive || opacity < 1 || !!o.transparent,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      depthWrite: o.depthWrite === undefined ? !additive && opacity >= 1 : o.depthWrite,
      depthTest: o.depthTest !== false,
      side: o.side === undefined ? THREE.FrontSide : o.side,
      fog: false,
    });
  }

  const WORLD_VERT = /* glsl */`
varying vec3 vWorld;
varying vec3 vView;
#include <fog_pars_vertex>
void main() {
  #include <begin_vertex>
  #include <project_vertex>
  vec4 wp = modelMatrix * vec4( transformed, 1.0 );
  #ifdef USE_INSTANCING
    wp = modelMatrix * instanceMatrix * vec4( transformed, 1.0 );
  #endif
  vWorld = wp.xyz;
  vView = cameraPosition - wp.xyz;
  #include <fog_vertex>
}`;

  const WATER_FRAG = /* glsl */`
#include <common>
#include <fog_pars_fragment>
uniform vec3 uColor;
uniform vec3 uColor2;
varying vec3 vWorld;
varying vec3 vView;
${NOISE_FRAG_HEAD}
void main() {
  vec2 p = vWorld.xz * 0.32;
  float t = uTime;
  float n1 = fbm3( p + vec2( t * 0.035, t * 0.02 ) );
  float n2 = fbm3( p * 1.7 - vec2( t * 0.03, -t * 0.05 ) + n1 * 1.6 );
  float caust = pow( 1.0 - abs( n2 * 2.0 - 1.0 ), 7.0 );
  float foam = smoothstep( 0.66, 0.74, n1 * 0.55 + n2 * 0.45 );
  vec3 V = normalize( vView );
  float fres = pow( 1.0 - clamp( V.y, 0.0, 1.0 ), 3.0 );
  vec3 col = mix( uColor2, uColor, smoothstep( 0.25, 0.75, n1 ) );
  col = mix( col, vec3( 0.55, 0.42, 0.95 ), fres * 0.65 );
  col += caust * mix( uColor, vec3( 1.0 ), 0.5 ) * 0.55;
  col += foam * 0.28;
  float sp = smoothstep( 0.9, 0.99, vnoise( p * 16.0 + vec2( t * 0.35, t * 0.22 ) ) ) * smoothstep( 0.45, 0.8, n2 );
  col += vec3( 1.0, 0.92, 0.8 ) * sp * 2.2;
  gl_FragColor = vec4( col, 1.0 );
  #include <fog_fragment>
}`;

  /** water({ color='#3fc6d8' (shallow), color2='#1d2a78' (deep) }) world-space xz pattern; flat surfaces. */
  function water(o = {}) {
    return new THREE.ShaderMaterial({
      vertexShader: WORLD_VERT,
      fragmentShader: WATER_FRAG,
      uniforms: Object.assign(FOG_UNIFORMS(), {
        uTime: uniforms.uTime,
        uNoise: { value: noiseTex },
        uColor: { value: new THREE.Color(o.color === undefined ? '#3fc6d8' : o.color) },
        uColor2: { value: new THREE.Color(o.color2 === undefined ? '#1d2a78' : o.color2) },
      }),
      fog: true,
    });
  }

  const LAVA_FRAG = /* glsl */`
#include <common>
#include <fog_pars_fragment>
uniform vec3 uColor;
uniform vec3 uColor2;
varying vec3 vWorld;
varying vec3 vView;
${NOISE_FRAG_HEAD}
void main() {
  vec2 p = vWorld.xz * 0.45;
  float t = uTime;
  vec2 q = p + ( vnoise2( p * 0.7 + vec2( t * 0.04, -t * 0.03 ) ) - 0.5 ) * 2.2;
  float ridge = abs( fbm4( q * 0.7 + vec2( 0.0, t * 0.025 ) ) - 0.5 );
  float crack = 1.0 - smoothstep( 0.0, 0.11, ridge );
  float blob = smoothstep( 0.58, 0.82, fbm3( q * 0.4 - vec2( t * 0.02, t * 0.04 ) ) );
  float hot = clamp( crack + blob * 0.7, 0.0, 1.0 );
  float pulse = 0.85 + 0.15 * sin( t * 1.7 + q.x * 1.3 );
  vec3 crust = uColor2 * ( 0.7 + 0.6 * fbm3( p * 1.8 ) );
  vec3 hotCol = uColor * ( 1.0 + 2.4 * hot * hot ) * pulse;
  vec3 col = mix( crust, hotCol, smoothstep( 0.12, 0.75, hot ) );
  col += vec3( 1.0, 0.75, 0.3 ) * pow( hot, 4.0 ) * 0.8;
  gl_FragColor = vec4( col, 1.0 );
  #include <fog_fragment>
}`;

  /** lava({ color='#ff7a1f' (hot), color2='#2a0f1e' (crust) }) HDR emissive, bloom picks up the cracks. */
  function lava(o = {}) {
    return new THREE.ShaderMaterial({
      vertexShader: WORLD_VERT,
      fragmentShader: LAVA_FRAG,
      uniforms: Object.assign(FOG_UNIFORMS(), {
        uTime: uniforms.uTime,
        uNoise: { value: noiseTex },
        uColor: { value: new THREE.Color(o.color === undefined ? '#ff7a1f' : o.color) },
        uColor2: { value: new THREE.Color(o.color2 === undefined ? '#2a0f1e' : o.color2) },
      }),
      fog: true,
    });
  }

  const RUNE_VERT = /* glsl */`
varying vec2 vUv;
void main() {
  vUv = uv;
  #include <begin_vertex>
  #include <project_vertex>
}`;

  const RUNE_FRAG = /* glsl */`
precision highp float;
uniform float uTime;
uniform vec3 uColor;
uniform float uIntensity;
uniform float uSpeed;
varying vec2 vUv;
const float TAU = 6.28318530718;
float hash11( float n ) { return fract( sin( n * 127.1 ) * 43758.5453 ); }
float line( float d, float w ) { return smoothstep( w, w * 0.25, abs( d ) ); }
void main() {
  vec2 c = ( vUv - 0.5 ) * 2.0;
  float r = length( c );
  if ( r > 1.0 ) discard;
  float ang = atan( c.y, c.x );
  float t = uTime * uSpeed;
  float pulse = 0.78 + 0.22 * sin( t * 1.8 - r * 7.0 );

  float s = line( r - 0.965, 0.018 ) + line( r - 0.9, 0.007 ) * 0.7 + line( r - 0.58, 0.011 ) * 0.85 + line( r - 0.2, 0.01 ) * 0.7;

  // Rotating glyph ticks with per-segment random length.
  float seg = ang / TAU * 28.0 + t * 0.35;
  float id = floor( seg );
  float h = hash11( id );
  float lenR = 0.035 + 0.06 * h;
  float tickBand = smoothstep( lenR, lenR * 0.4, abs( r - ( 0.78 + 0.0 * h ) ) );
  float tick = step( fract( seg ), 0.3 + 0.25 * h ) * tickBand * step( 0.25, h );
  s += tick * 0.9;

  // Counter-rotating hexagram.
  for ( int k = 0; k < 2; k++ ) {
    float rot = ( k == 0 ? 1.0 : -1.0 ) * t * 0.22 + float( k ) * TAU / 6.0;
    float a = mod( ang + rot, TAU / 3.0 ) - TAU / 6.0;
    float d = r * cos( a ) - 0.5;
    s += line( d, 0.012 ) * smoothstep( 0.72, 0.5, r ) * 0.8;
  }

  s += smoothstep( 0.2, 0.0, r ) * 0.35 + exp( -r * r * 3.2 ) * 0.08;
  s = clamp( s, 0.0, 1.4 ) * pulse * smoothstep( 1.0, 0.94, r );
  gl_FragColor = vec4( uColor * ( uIntensity * s ), clamp( s, 0.0, 1.0 ) );
}`;

  /** rune({ color='#7fe7ff', intensity=2.2, speed=1, side }) animated glowing rune disc; use on CircleGeometry/PlaneGeometry uv. */
  function rune(o = {}) {
    return new THREE.ShaderMaterial({
      vertexShader: RUNE_VERT,
      fragmentShader: RUNE_FRAG,
      uniforms: {
        uTime: uniforms.uTime,
        uColor: { value: new THREE.Color(o.color === undefined ? '#7fe7ff' : o.color) },
        uIntensity: { value: o.intensity === undefined ? 2.2 : o.intensity },
        uSpeed: { value: o.speed === undefined ? 1 : o.speed },
      },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: o.side === undefined ? THREE.DoubleSide : o.side,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      fog: false,
    });
  }

  return { toon, glow, water, lava, rune, foliage };
}
