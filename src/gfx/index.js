// GFX agent entry point: createGfx({ canvas, settings }) -> gfx (see docs/CONTRACT.md section 6).
//
// Tier-switch strategy (no shader recompiles, no hitches): renderer state NEVER changes at runtime
// (toneMapping = none, outputColorSpace = sRGB, shadowMap.enabled = true, PCFSoft) and the scene is
// always rendered into an HDR half-float target, so every scene program is compiled once. Tone mapping /
// sRGB encoding happen in the final grade pass on every tier. A tier only toggles uniforms (shadow
// kill-switch, clouds, cloth sway), light.shadow.autoUpdate, pass execution, resolution and map sizes.
import * as THREE from 'three';
import { QUALITY_TIERS, defaultTierName } from '../core/quality.js';
import { createNoiseTexture } from './noise.js';
import { createMaterials } from './materials.js';
import { createSky } from './sky.js';
import { createLights } from './lights.js';
import { createPost } from './post.js';

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

export function createGfx({ canvas, settings = {} }) {
  const renderer = new THREE.WebGLRenderer({
    canvas, antialias: false, alpha: false, depth: false, stencil: false,
    powerPreference: 'high-performance', preserveDrawingBuffer: false,
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setClearColor('#1a1146', 1);
  renderer.info.autoReset = false;

  const uniforms = { uTime: { value: 0 }, uShadowOn: { value: 1 }, uSwayOn: { value: 1 } };
  const fx = { chroma: 0, vignette: 0, lowHp: 0, drawMode: 0, flash: 0, saturation: 1 };

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2('#3a2f7a', 0.0105);
  const camera = new THREE.PerspectiveCamera(settings.fov || 80, 1, 0.05, 900);
  camera.name = 'mainCamera';

  const noiseTex = createNoiseTexture();
  const mats = createMaterials({ uniforms, noiseTex });
  const sky = createSky(uniforms, noiseTex);
  scene.add(sky.mesh);
  const lighting = createLights(scene);
  const post = createPost(renderer, uniforms, fx);

  const gfx = {
    renderer, scene, camera, uniforms, mats, sky, fx,
    lights: { key: lighting.key, hemi: lighting.hemi },
    lightPool: lighting.pool,
    quality: null,
  };

  let resScale = 1;
  let needsResize = true;
  let disposed = false;
  let lastScene = { calls: 0, tris: 0 };
  let postCalls = 0;
  let timeAcc = 0;
  const camPos = new THREE.Vector3();
  const sizeVec = new THREE.Vector2();
  const timers = [];

  function applyResize() {
    needsResize = false;
    const cssW = canvas.clientWidth || window.innerWidth || 1;
    const cssH = canvas.clientHeight || window.innerHeight || 1;
    const dpr = Math.max(0.5, Math.min(window.devicePixelRatio || 1, gfx.quality.dprCap) * resScale);
    renderer.setPixelRatio(dpr);
    renderer.setSize(cssW, cssH, false);
    renderer.getDrawingBufferSize(sizeVec);
    post.resize(sizeVec.x, sizeVec.y);
    camera.aspect = cssW / cssH;
    camera.updateProjectionMatrix();
  }

  function setQuality(name) {
    const tier = QUALITY_TIERS[name] || QUALITY_TIERS[defaultTierName()] || QUALITY_TIERS.medium;
    gfx.quality = tier;
    resScale = Math.min(1, Math.max(tier.minResScale, resScale));
    uniforms.uShadowOn.value = tier.shadows ? 1 : 0;
    uniforms.uSwayOn.value = tier.clothSway ? 1 : 0;
    sky.setClouds(tier.skyClouds);
    const sh = lighting.key.shadow;
    if (tier.shadows) {
      lighting.setShadowSize(tier.shadowMapSize);
      sh.autoUpdate = true;
    } else {
      sh.autoUpdate = false;
      sh.needsUpdate = false;
    }
    lighting.pool.setLimit(tier.pointLights);
    post.setTier(tier);
    needsResize = true;
  }

  function onResize() { needsResize = true; }
  function onOrientation() {
    needsResize = true;
    // Mobile browsers report the new viewport a moment after the event.
    timers.push(setTimeout(onResize, 120), setTimeout(onResize, 450));
  }
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', onOrientation);
  document.addEventListener('fullscreenchange', onOrientation);
  if (window.visualViewport) window.visualViewport.addEventListener('resize', onResize);

  gfx.setQuality = setQuality;
  gfx.setResolutionScale = (s) => {
    const next = Math.round(Math.min(1, Math.max(gfx.quality.minResScale, s)) * 20) / 20;
    if (next === resScale) return;
    resScale = next;
    needsResize = true;
  };
  gfx.getResolutionScale = () => resScale;
  gfx.resize = () => { applyResize(); };
  gfx.setFov = (deg) => {
    camera.fov = Math.min(120, Math.max(40, deg));
    camera.updateProjectionMatrix();
  };

  function scenePass(dt, time) {
    if (needsResize) applyResize();
    if (typeof time === 'number' && isFinite(time)) timeAcc = time; else timeAcc += dt;
    uniforms.uTime.value = timeAcc;
    camera.updateWorldMatrix(true, false);
    camPos.setFromMatrixPosition(camera.matrixWorld);
    sky.mesh.position.copy(camPos);
    lighting.pool.update(dt);
    renderer.info.reset();
    renderer.setRenderTarget(post.sceneTarget);
    renderer.render(scene, camera);
    lastScene.calls = renderer.info.render.calls;
    lastScene.tris = renderer.info.render.triangles;
  }

  gfx.render = (dt, time) => {
    if (disposed) return;
    scenePass(dt, time);
    post.render(gfx.quality, dt, false);
    postCalls = renderer.info.render.calls - lastScene.calls;
  };

  gfx.warmUp = async (onProgress) => {
    const report = (v) => { if (onProgress) onProgress(v); };
    report(0);
    applyResize();
    post.prepare();
    renderer.setRenderTarget(post.sceneTarget);
    // Programs are keyed on the output target, so compile against the same HDR target used at runtime.
    await renderer.compileAsync(scene, camera);
    report(0.45);
    await nextFrame();
    // Render every pass and the shadow map once, whatever the current tier, so tier switches never compile.
    const sh = lighting.key.shadow;
    const prevAuto = sh.autoUpdate;
    const prevOn = uniforms.uShadowOn.value;
    const prevSize = sh.mapSize.x;
    if (!gfx.quality.shadows) lighting.setShadowSize(1024);
    sh.autoUpdate = true;
    uniforms.uShadowOn.value = 1;
    for (let i = 0; i < 2; i++) {
      scenePass(0.016, undefined);
      post.render(gfx.quality, 0.016, true);
      report(0.6 + i * 0.2);
      await nextFrame();
    }
    sh.autoUpdate = prevAuto;
    uniforms.uShadowOn.value = prevOn;
    if (!gfx.quality.shadows) { sh.needsUpdate = false; if (prevSize !== sh.mapSize.x) lighting.setShadowSize(prevSize); }
    renderer.setRenderTarget(null);
    report(1);
  };

  gfx.info = () => ({
    drawCalls: lastScene.calls,
    triangles: lastScene.tris,
    geometries: renderer.info.memory.geometries,
    textures: renderer.info.memory.textures,
    postCalls,
    programs: renderer.info.programs ? renderer.info.programs.length : 0,
  });

  gfx.dispose = () => {
    if (disposed) return;
    disposed = true;
    window.removeEventListener('resize', onResize);
    window.removeEventListener('orientationchange', onOrientation);
    document.removeEventListener('fullscreenchange', onOrientation);
    if (window.visualViewport) window.visualViewport.removeEventListener('resize', onResize);
    timers.forEach(clearTimeout);
    post.dispose();
    sky.dispose();
    noiseTex.dispose();
    renderer.dispose();
  };

  const startName = settings.quality && QUALITY_TIERS[settings.quality] ? settings.quality : defaultTierName();
  setQuality(startName);
  applyResize();
  return gfx;
}
