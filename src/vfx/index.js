// VFX module (contract section 8): owns every spell visual. See docs/CONTRACT.md.
// Spell visuals are driven by SPELLS colours; spells of an existing `type` get a sensible default effect, and
// per-id overrides live in the STYLES tables of the individual effect modules (e.g. spells/projectile.js).
import * as THREE from 'three';
import { SPELLS } from '../shared/spells.js';
import { EYE_HEIGHT, STAFF_OFFSET } from '../shared/constants.js';
import { QUALITY_TIERS, BUDGETS } from '../core/quality.js';
import { createAtlas } from './atlas.js';
import { createParticles } from './particles.js';
import { createTrails } from './trails.js';
import { createMaterials } from './materials.js';
import { createStamps } from './stamps.js';
import { createProjectiles } from './spells/projectile.js';
import { createShields } from './spells/shield.js';
import { createIceWalls } from './spells/icewall.js';
import { createLightning } from './spells/lightning.js';
import { createBlink } from './spells/blink.js';
import { createMeteors } from './spells/meteor.js';
import { createDrain } from './spells/drain.js';
import { createNova } from './spells/nova.js';
import { createWind } from './spells/wind.js';
import { createEntityFx } from './spells/entities.js';
import { createGeneric } from './spells/generic.js';
import { createAmbient } from './ambient.js';

const FALLBACK = { color: '#c9b6ff', color2: '#ffffff', color3: '#4a2aa8' };

export function createVfx({ gfx, bus, getView, quality }) {
  const scope = bus && bus.scope ? bus.scope() : { on: () => () => {}, emit() {}, dispose() {} };
  const scene = gfx.scene;
  const uTime = { value: 0 };
  let tier = typeof quality === 'string' ? QUALITY_TIERS[quality] : quality || gfx.quality || QUALITY_TIERS.high;
  if (!tier || tier.particleScale === undefined) tier = QUALITY_TIERS.high;

  const atlas = createAtlas(THREE);
  const P = createParticles(THREE, scene, atlas, uTime, BUDGETS.maxParticles);
  const trails = createTrails(THREE, scene, uTime);
  const mats = createMaterials(THREE, uTime);

  // ---- colour helpers ----
  const hexCache = new Map();
  const styleCache = new Map();
  function colorOf(hex, out) {
    let c = hexCache.get(hex);
    if (!c) { c = new THREE.Color(); c.set(hex); hexCache.set(hex, c); }
    out.r = c.r; out.g = c.g; out.b = c.b;
    return out;
  }
  function style(id) {
    let s = styleCache.get(id);
    if (!s) {
      const sp = SPELLS[id] || FALLBACK;
      s = {
        id, spell: sp,
        a: new THREE.Color(sp.color), b: new THREE.Color(sp.color2 || '#ffffff'), c: new THREE.Color(sp.color3 || sp.color),
        hex: { a: sp.color, b: sp.color2 || '#ffffff', c: sp.color3 || sp.color },
      };
      styleCache.set(id, s);
    }
    return s;
  }

  // ---- entity helpers (feet positions; see contract coordinate system) ----
  const rigV = new THREE.Vector3();
  let rig = null;
  const getEntity = (id) => { const v = getView(); return v ? v.entities.get(id) : undefined; };

  // ---- dynamic lights through gfx.lightPool only; short lights fade out on their own ----
  const timed = [];
  let persistent = 0;
  function acquireLight(color, intensity, distance, x, y, z, ttl) {
    const pool = gfx.lightPool;
    if (!pool) return null;
    if (!ttl && persistent >= Math.max(1, (tier.pointLights | 0) - 2)) return null;
    const col = color && color.isColor ? color : new THREE.Color(color ? color.r : 1, color ? color.g : 1, color ? color.b : 1);
    const h = pool.acquire({ color: col, intensity, distance, x, y, z, decay: 2 });
    if (!h) return null;
    if (ttl) timed.push({ h, t: 0, ttl, i0: intensity });
    else { persistent++; h.persistent = true; }
    return h;
  }
  function releaseLight(h) {
    if (!h) return;
    if (h.persistent) { persistent--; h.persistent = false; }
    if (gfx.lightPool) gfx.lightPool.release(h);
  }

  const camV = new THREE.Vector3();
  const fx = {
    shake(a) { scope.emit('fx:shake', { amount: Math.min(1, a) }); },
    fov(k) { if (k) scope.emit('fx:fov', { kick: k }); },
    flash(color, alpha) { scope.emit('fx:flash', { color, alpha }); },
    chroma(a) { scope.emit('fx:chroma', { amount: Math.min(1, a) }); },
    /** Distance-attenuated camera feedback for an impact of spell `id` at (x,y,z). */
    impact(id, x, y, z, strength) {
      const sp = SPELLS[id];
      const cam = sp && sp.cam;
      if (!cam || !cam.shake) return;
      const c = gfx.camera.position;
      const dx = x - c.x, dy = y - c.y, dz = z - c.z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      const R = 18 + cam.shake * 40;
      const k = Math.max(0, 1 - d / R);
      const f = k * k * Math.sqrt(k);
      const base = cam.shake * strength;
      if (base * f > 0.02) fx.shake(base * f);
      if (f > 0.5 && base > 0.3) fx.chroma(base * f * 0.55);
      if (d < 6 && base > 0.5) fx.flash(sp.color, 0.28 * f);
    },
  };

  const ctx = {
    THREE, scene, gfx, bus: scope, P, trails, mats, stamps: null, atlas,
    T: 0, dt: 0, spells: SPELLS, UPN: { x: 0, y: 1, z: 0 },
    camera: gfx.camera, fx, style, colorOf,
    v1: { x: 0, y: 0, z: 0 }, v2: { x: 0, y: 0, z: 0 },
    view: getView,
    localId: () => { const v = getView(); return v ? v.localId : null; },
    entity: getEntity,
    entityPos(id, out) {
      const e = getEntity(id);
      if (!e) return false;
      out.x = e.pos.x; out.y = e.pos.y; out.z = e.pos.z;
      return true;
    },
    chestPos(id, out) {
      const e = getEntity(id);
      if (!e) return false;
      out.x = e.pos.x; out.y = e.pos.y + 1.1; out.z = e.pos.z;
      return true;
    },
    staffPos(id, out) {
      const v = getView();
      if (rig && rig.crystal && v && id === v.localId && rig.group && rig.group.visible !== false) {
        rig.crystal.getWorldPosition(rigV);
        out.x = rigV.x; out.y = rigV.y; out.z = rigV.z;
        return true;
      }
      const e = getEntity(id);
      if (!e) return false;
      const sy = Math.sin(e.yaw), cy = Math.cos(e.yaw);
      out.x = e.pos.x + cy * STAFF_OFFSET.right - sy * STAFF_OFFSET.forward;
      out.y = e.pos.y + (e.kind === 'dummy' ? 1.3 : EYE_HEIGHT + STAFF_OFFSET.up);
      out.z = e.pos.z - sy * STAFF_OFFSET.right - cy * STAFF_OFFSET.forward;
      return true;
    },
    light: acquireLight, releaseLight,
    moveLight(h, x, y, z) { if (h && h.set) h.set(x, y, z); },
  };
  ctx.stamps = createStamps(ctx);

  const stamps = ctx.stamps;
  const projectiles = createProjectiles(ctx);
  const shields = createShields(ctx);
  const entities = createEntityFx(ctx, shields);
  const iceWalls = createIceWalls(ctx);
  const lightning = createLightning(ctx);
  const blink = createBlink(ctx);
  const meteors = createMeteors(ctx);
  const drain = createDrain(ctx);
  const nova = createNova(ctx);
  const wind = createWind(ctx);
  const generic = createGeneric(ctx);
  const ambient = createAmbient(ctx);
  const modules = [projectiles, shields, iceWalls, lightning, blink, meteors, drain, nova, wind, generic];

  for (const id in SPELLS) style(id);
  let warming = false;

  function setQuality(t) {
    const q = typeof t === 'string' ? QUALITY_TIERS[t] : t;
    if (!q || q.particleScale === undefined) return;
    tier = q;
    P.scale = q.particleScale;
    trails.setQuality(q);
    ambient.setQuality(q);
  }
  setQuality(tier);

  const vfx = {
    particles: P, trails, ctx,
    update(dt, time) {
      if (!(dt > 0)) dt = 0;
      if (dt > 0.1) dt = 0.1;
      if (warming) { warming = false; stamps.endPrewarm(); for (const m of modules) if (m.endPrewarm) m.endPrewarm(); }
      ctx.T += dt;
      ctx.dt = dt;
      uTime.value = ctx.T;
      entities.update(dt);
      projectiles.update(dt);
      shields.update(dt);
      iceWalls.update(dt);
      meteors.update(dt);
      drain.update(dt);
      lightning.update(dt);
      blink.update(dt);
      nova.update(dt);
      wind.update(dt);
      generic.update(dt);
      stamps.update(dt);
      ambient.update(dt);
      for (let i = timed.length - 1; i >= 0; i--) {
        const l = timed[i];
        l.t += dt;
        if (l.t >= l.ttl) { gfx.lightPool.release(l.h); timed.splice(i, 1); continue; }
        const k = 1 - l.t / l.ttl;
        l.h.intensity = l.i0 * k * k;
      }
      trails.update(gfx.camera);
      P.flush();
    },
    /** Make every pooled effect visible once (hidden off-screen) so gfx.warmUp compiles all shaders. */
    prewarm() {
      warming = true;
      stamps.prewarm();
      for (const m of modules) if (m.prewarm) m.prewarm();
      const s = style('fireball');
      for (const k in presetsForWarm) P.emit(presetsForWarm[k], 0, -1000, 0, 0, 1, 0, 1, 1, s.a, s.b, 1, 1);
      P.flush();
    },
    setAmbient(anchors) { ambient.set(anchors); },
    setLocalRig(r) { rig = r || null; },
    setQuality,
    clear() {
      for (const m of modules) m.clear();
      entities.clear(); ambient.clear(); stamps.clear(); P.clear(); trails.clear(); P.flush();
      for (const l of timed) gfx.lightPool.release(l.h);
      timed.length = 0;
    },
    fizzle(pos) { generic.fizzle(pos); },
    discoveryBurst(color) { generic.discoveryBurst(color); },
    /** Diagnostic counters (dev harness / perf overlay). */
    stats() {
      return { particlesHigh: P.liveEstimate(), trails: trails.active, lights: timed.length + persistent };
    },
    dispose() {
      vfx.clear();
      for (const m of modules) if (m.dispose) m.dispose();
      entities.dispose();
      scope.dispose();
      stamps.dispose(); P.dispose(); trails.dispose(); mats.dispose(); atlas.texture.dispose();
    },
  };
  return vfx;
}

import { PR as presetsForWarm } from './presets.js';
