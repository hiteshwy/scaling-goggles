// Scene lighting: warm key (with one tuned soft shadow map), cool hemisphere fill and a FIXED pool of
// point lights. The light count never changes at runtime (that would recompile every material).
import * as THREE from 'three';
import { BUDGETS } from '../core/quality.js';

// Physically-based light units: handle.intensity ~1..4 is a typical spell flash.
const POINT_SCALE = 4.5;
const ARENA_R = 26.5;

export function createLights(scene) {
  const hemi = new THREE.HemisphereLight('#7f8cf5', '#3a2270', 0.95);
  hemi.name = 'hemi';
  scene.add(hemi);

  const key = new THREE.DirectionalLight('#ffbd80', 3.0);
  key.name = 'key';
  key.castShadow = true;
  // Behind-right of the player's start facing: enemy fronts are lit, shadows fall away from the camera.
  const keyDir = new THREE.Vector3(-0.78, 0.5, 0.42).normalize();
  key.position.copy(keyDir).multiplyScalar(70);
  key.target.position.set(0, 0, 0);
  scene.add(key, key.target);
  const sh = key.shadow;
  const ext = ARENA_R + 2;
  sh.camera.left = -ext; sh.camera.right = ext; sh.camera.top = ext; sh.camera.bottom = -ext;
  sh.camera.near = 20; sh.camera.far = 130;
  sh.camera.updateProjectionMatrix();
  sh.bias = -0.0006;
  sh.normalBias = 0.05;
  sh.radius = 2.2;
  sh.mapSize.set(1024, 1024);
  sh.autoUpdate = true;

  // Fixed point-light pool.
  const lights = [];
  const handles = [];
  for (let i = 0; i < BUDGETS.maxPointLights; i++) {
    const l = new THREE.PointLight('#ffffff', 0, 10, 2);
    l.name = 'pool' + i;
    l.position.set(0, -500, 0);
    scene.add(l);
    lights.push(l);
    handles.push({
      light: l, active: false, age: 0, ttl: 0, intensity: 0, order: 0,
      set(x, y, z) { l.position.set(x, y, z); return this; },
    });
  }
  let limit = BUDGETS.maxPointLights;
  let counter = 0;

  function free(h) {
    h.active = false;
    h.intensity = 0;
    h.light.intensity = 0;
    h.light.position.y = -500;
  }

  const pool = {
    acquire(o = {}) {
      if (limit <= 0) return null;
      let h = null;
      let used = 0;
      for (let i = 0; i < handles.length; i++) {
        const c = handles[i];
        if (c.active) used++;
        else if (!h) h = c;
      }
      if (!h || used >= limit) {
        // Newest wins: evict the oldest transient light; persistent (ttl-less) lights are never stolen.
        let oldest = null;
        for (let i = 0; i < handles.length; i++) {
          const c = handles[i];
          if (c.active && c.ttl > 0 && (!oldest || c.order < oldest.order)) oldest = c;
        }
        if (!oldest) return null;
        h = oldest;
      }
      h.active = true;
      h.age = 0;
      h.ttl = o.ttl || 0;
      h.order = ++counter;
      h.intensity = o.intensity === undefined ? 1 : o.intensity;
      const l = h.light;
      l.color.set(o.color === undefined ? '#ffffff' : o.color);
      l.distance = o.distance === undefined ? 10 : o.distance;
      l.decay = o.decay === undefined ? 2 : o.decay;
      l.position.set(o.x || 0, o.y || 0, o.z || 0);
      l.intensity = h.intensity * POINT_SCALE;
      return h;
    },
    release(h) { if (h && h.active) free(h); },
    /** Active lights beyond the tier limit are dropped, oldest transient first. */
    setLimit(n) {
      limit = Math.max(0, Math.min(BUDGETS.maxPointLights, n | 0));
      let used = 0;
      for (let i = 0; i < handles.length; i++) if (handles[i].active) used++;
      while (used > limit) {
        let oldest = null;
        for (let i = 0; i < handles.length; i++) {
          const c = handles[i];
          if (c.active && (!oldest || (c.ttl > 0 && (oldest.ttl <= 0 || c.order < oldest.order)))) oldest = c;
        }
        if (!oldest) break;
        free(oldest);
        used--;
      }
    },
    update(dt) {
      for (let i = 0; i < handles.length; i++) {
        const h = handles[i];
        if (!h.active) continue;
        let fade = 1;
        if (h.ttl > 0) {
          h.age += dt;
          if (h.age >= h.ttl) { free(h); continue; }
          const k = h.age / h.ttl;
          fade = k < 0.6 ? 1 : 1 - (k - 0.6) / 0.4;
          fade *= fade;
        }
        h.light.intensity = h.intensity * fade * POINT_SCALE;
      }
    },
  };

  function setShadowSize(n) {
    if (sh.mapSize.x === n) return;
    sh.mapSize.set(n, n);
    if (sh.map) { sh.map.dispose(); sh.map = null; }
  }

  return { hemi, key, pool, keyDir, setShadowSize };
}
