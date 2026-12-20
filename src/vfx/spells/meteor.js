// Meteor: pulsing warning circle with a shrinking timer ring, a lava-cracked flaming rock that lands exactly at `delay`,
// and a massive impact (blast, pillar, shockwaves, debris, embers, scorch).
import { PR } from '../presets.js';
import { createPool } from '../pool.js';

export function createMeteors(ctx) {
  const { THREE, scene, mats, P, trails, stamps, bus } = ctx;
  const smokeCol = { r: 0.09, g: 0.07, b: 0.1 };
  const hotA = { r: 1, g: 1, b: 1 };
  const hotB = { r: 1, g: 1, b: 1 };

  const pool = createPool(() => {
    const rockMat = mats.orb(true);
    const rock = new THREE.Mesh(mats.geos.rock, rockMat);
    rock.visible = false; rock.frustumCulled = false; rock.renderOrder = 5;
    const haloMat = mats.orb(false);
    const halo = new THREE.Mesh(mats.geos.orbLow, haloMat);
    halo.scale.setScalar(1.45); halo.renderOrder = 17;
    rock.add(halo);
    scene.add(rock);
    return {
      rock, rockMat, halo, haloMat, id: "", unseen: 0, landedT: 0, fromView: false, x: 0, y: 0, z: 0, ox: 0, oy: 0, oz: 0, delay: 1.4, age: 0, seen: 0, radius: 4.8,
      warn: null, trail: null, light: null, landed: false,
      flameAcc: { v: 0 }, smokeAcc: { v: 0 }, emberAcc: { v: 0 },
      hide() {
        this.rock.visible = false;
        if (this.warn) { stamps.releaseWarning(this.warn); this.warn = null; }
        if (this.trail) { trails.release(this.trail); this.trail = null; }
        if (this.light) { ctx.releaseLight(this.light); this.light = null; }
        if (byId.get(this.id) === this) byId.delete(this.id);
      },
      tick() { return true; },
    };
  }, 4);

  const byId = new Map();
  let frame = 0;

  function start(id, x, y, z, delay, radius, age) {
    const key = String(id);
    if (byId.has(key)) return byId.get(key);
    const s = ctx.style('meteor');
    const it = pool.acquire();
    it.id = key; it.x = x; it.y = y; it.z = z; it.delay = Math.max(0.2, delay || 1.4); it.age = age || 0; it.unseen = 0;
    it.radius = radius || 4.8; it.landed = false; it.landedT = 0; it.fromView = false;
    let h = 7;
    for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) % 9973;
    const a = (h / 9973) * 6.283;
    it.ox = Math.cos(a) * 36; it.oy = 80; it.oz = Math.sin(a) * 36;
    it.warn = stamps.warning(x, y, z, it.radius, it.delay, s.a, s.b);
    it.rockMat.uniforms.uCore.value.setRGB(s.b.r * 2, s.b.g * 2, s.b.b * 2);
    it.rockMat.uniforms.uMid.value.setRGB(s.a.r * 1.4, s.a.g * 1.4, s.a.b * 1.4);
    it.rockMat.uniforms.uEdge.value.setRGB(0.16, 0.08, 0.07);
    it.rockMat.uniforms.uDisp.value = 0.55; it.rockMat.uniforms.uSpeed.value = 0.3;
    it.haloMat.uniforms.uCore.value.setRGB(s.b.r * 2, s.b.g * 2, s.b.b * 2);
    it.haloMat.uniforms.uMid.value.setRGB(s.a.r * 1.6, s.a.g * 1.6, s.a.b * 1.6);
    it.haloMat.uniforms.uEdge.value.setRGB(s.c.r * 2.5, s.c.g * 2.5, s.c.b * 2.5);
    it.haloMat.uniforms.uGain.value = 1.8; it.haloMat.uniforms.uAlpha.value = 0.75; it.haloMat.uniforms.uDisp.value = 0.8;
    it.trail = trails.acquire(false);
    if (it.trail) {
      hotA.r = s.b.r * 4; hotA.g = s.b.g * 4; hotA.b = s.b.b * 4;
      hotB.r = s.a.r * 1.6; hotB.g = s.a.g * 1.6; hotB.b = s.a.b * 1.6;
      trails.style(it.trail, hotA, hotB, 1.4, 1.1, 0, 1, 2.5);
      it.trail.minStep = 0.6; it.trail.maxPts = 32;
    }
    it.light = ctx.light(s.a, 20, 30, x, y + 40, z, 0);
    byId.set(key, it);
    P.emit(PR.sparkle, x, y + 0.3, z, 0, 1, 0, 0.8, 14, s.b, s.a, 1.2, 2);
    return it;
  }

  function impact(it) {
    const s = ctx.style('meteor');
    const x = it.x, y = it.y, z = it.z, R = it.radius;
    P.emit(PR.flash, x, y + 1, z, 0, 0, 0, 0, 1, s.b, s.a, R * 1.6, 1);
    P.emit(PR.flash, x, y + 1.5, z, 0, 0, 0, 0, 1, s.a, s.c, R * 2.8, 1);
    stamps.blast(x, y + 1.2, z, R * 0.85, 0.85, s.b, s.a, s.c, 2.8);
    stamps.ring(x, y, z, R * 2.0, 0.75, s.b, s.a, 0.3, 0);
    stamps.ring(x, y, z, R * 3.0, 1.0, s.a, s.c, 0.25, 0.1);
    stamps.pillar(x, y, z, R * 0.42, 22, 1.3, s.a, s.b, 3.2, 1.6);
    stamps.scorch(x, y, z, R * 1.15, s.a, s.c, 14);
    mixHot(s);
    P.emit(PR.debrisHot, x, y + 0.3, z, 0, 1, 0, 1.4, 44, hotA, s.c, 1.4, 1.3);
    P.emit(PR.debrisDark, x, y + 0.3, z, 0, 1, 0, 1.4, 26, smokeCol, smokeCol, 1.4, 1.2);
    P.emit(PR.spark, x, y + 0.3, z, 0, 1, 0, 1.6, 60, s.b, s.a, 1.2, 1.7);
    P.emit(PR.flameBig, x, y + 0.4, z, 0, 0.6, 0, 1.3, 26, s.a, s.c, 2.2, 1.5);
    P.emit(PR.smokeBig, x, y + 0.6, z, 0, 0.8, 0, 1.2, 18, smokeCol, smokeCol, 2.2, 1.4);
    P.ring(PR.dust, x, y + 0.2, z, R * 0.5, 22, 7, 1.2, smokeCol, smokeCol, 2);
    P.ring(PR.ember, x, y + 0.2, z, R * 0.6, 36, 5, 5, s.b, s.a, 1.4);
    ctx.light(s.a, 48, R * 9, x, y + 1.5, z, 0.9);
    ctx.fx.impact('meteor', x, y, z, 1.7);
    it.landed = true;
    it.rock.visible = false;
    if (it.warn) { stamps.releaseWarning(it.warn); it.warn = null; }
    if (it.trail) { trails.release(it.trail); it.trail = null; }
  }
  function mixHot(s) { hotA.r = s.a.r * 0.6 + s.b.r * 0.4; hotA.g = s.a.g * 0.6 + s.b.g * 0.4; hotA.b = s.a.b * 0.6 + s.b.b * 0.4; }

  const offSpawn = bus.on('w:zoneSpawn', (e) => {
    if (e.kind !== 'meteor') return;
    const spell = ctx.spells[e.spellId] || ctx.spells.meteor;
    start(e.id, e.pos.x, e.pos.y, e.pos.z, e.delay, e.radius || (spell && spell.aoe), 0);
  });
  const offEnd = bus.on('w:zoneEnd', (e) => {
    if (e.kind !== 'meteor') return;
    const it = byId.get(String(e.id));
    if (!it) { if (e.reason === 'impact') { const f = start(e.id, e.pos.x, e.pos.y, e.pos.z, 0.2, 4.8, 0); impact(f); pool.release(f); } return; }
    if (e.reason === 'impact' && !it.landed) impact(it);
    if (e.reason !== 'impact') pool.release(it);
  });

  function sync(z, id) {
    if (z.kind !== 'meteor') return;
    let it = byId.get(String(id));
    if (!it) it = start(id, z.pos.x, z.pos.y, z.pos.z, z.delay, z.radius, z.age);
    it.unseen = 0;
    if (typeof z.age === 'number') { it.age = z.age; it.fromView = true; }
  }

  return {
    update(dt) {
      frame++;
      const view = ctx.view();
      if (view) view.zones.forEach(sync);
      const act = pool.active;
      for (let i = act.length - 1; i >= 0; i--) {
        const it = act[i];
        it.unseen += dt;
        if (it.landed) { it.landedT += dt; if (it.unseen > 0.1 || it.landedT > 3) pool.release(it); continue; }
        if (it.unseen > 0.4) { pool.release(it); continue; }
        if (!it.fromView) it.age += dt;
        it.fromView = false;
        const rem = Math.max(0, it.delay - it.age);
        const p = rem / it.delay;
        const k = Math.pow(p, 1.5);
        const x = it.x + it.ox * k, y = it.y + 1.2 + it.oy * k, z = it.z + it.oz * k;
        it.rock.visible = true;
        it.rock.position.set(x, y, z);
        it.rock.scale.setScalar(1.25);
        it.rock.rotation.x += dt * 1.6; it.rock.rotation.y += dt * 1.1;
        if (it.trail) trails.push(it.trail, x, y, z);
        if (it.light) { ctx.moveLight(it.light, x, y, z); it.light.intensity = 22 + 6 * Math.sin(ctx.T * 30); }
        const s = ctx.style('meteor');
        const bx = it.ox, by = it.oy, bz = it.oz, bl = Math.sqrt(bx * bx + by * by + bz * bz) || 1;
        P.emit(PR.flameBig, x, y, z, bx / bl, by / bl, bz / bl, 0.9, P.rate(it.flameAcc, 90, dt), s.a, s.c, 2.2, 4);
        P.emit(PR.smoke, x, y, z, bx / bl, by / bl, bz / bl, 0.9, P.rate(it.smokeAcc, 36, dt), smokeCol, smokeCol, 3, 3);
        P.emit(PR.ember, x, y, z, bx / bl, by / bl, bz / bl, 1.2, P.rate(it.emberAcc, 60, dt), s.b, s.a, 1.6, 3);
        P.emit(PR.glow, x, y, z, 0, 0, 0, 0, 1, s.a, s.c, 4.2, 1);
        if (rem <= 0 && it.rock.visible) it.rock.visible = false;
      }
    },
    clear() { pool.clear(); byId.clear(); },
    prewarm() { const it = pool.items[0]; it.rock.visible = true; it.rock.position.set(0, -1000, 0); it.rock.scale.setScalar(0.001); },
    endPrewarm() { const it = pool.items[0]; if (pool.active.indexOf(it) < 0) it.hide(); },
    dispose() { offSpawn(); offEnd(); pool.clear(); for (const it of pool.items) { scene.remove(it.rock); it.rockMat.dispose(); it.haloMat.dispose(); } },
  };
}
