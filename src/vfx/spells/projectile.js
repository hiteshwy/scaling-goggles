// Projectile visuals (Fireball identity + generic orbs for any other projectile spell) and their impacts.
import { PR } from '../presets.js';
import { createPool } from '../pool.js';

// Per-spell overrides; spells of type 'projectile' without an entry get the generic style from SPELLS colours.
const STYLES = {
  fireball: { flames: 46, smoke: 20, embers: 34, debris: 1, scorch: 1, light: 14, trailWidth: 0.26, orb: 0.34 },
};
const DEFAULT_STYLE = { flames: 0, smoke: 0, embers: 22, debris: 0.35, scorch: 0, light: 8, trailWidth: 0.16, orb: 0.28 };

export function createProjectiles(ctx) {
  const { THREE, scene, mats, P, trails, stamps, bus } = ctx;
  const smokeCol = { r: 0.1, g: 0.075, b: 0.11 };
  const WHITE = { r: 1, g: 1, b: 1 };
  const hot = { r: 1, g: 1, b: 1 };
  const mid = { r: 1, g: 1, b: 1 };

  const pool = createPool(() => {
    const mat = mats.orb(false);
    const mesh = new THREE.Mesh(mats.geos.orb, mat);
    mesh.visible = false; mesh.frustumCulled = false; mesh.renderOrder = 16;
    const inner = new THREE.Mesh(mats.geos.orbLow, mats.orb(false));
    inner.scale.setScalar(0.55); inner.renderOrder = 17;
    mesh.add(inner);
    scene.add(mesh);
    return {
      mesh, mat, inner, innerMat: inner.material, id: 0, spellId: '', seen: 0, trail: null, light: null, st: DEFAULT_STYLE,
      flameAcc: { v: 0 }, smokeAcc: { v: 0 }, emberAcc: { v: 0 }, glowAcc: { v: 0 },
      hide() { mesh.visible = false; },
      tick() { return true; },
    };
  }, 20);

  const byId = new Map();
  let frame = 0;

  function mix(out, a, b, t) { out.r = a.r + (b.r - a.r) * t; out.g = a.g + (b.g - a.g) * t; out.b = a.b + (b.b - a.b) * t; return out; }

  function create(id, spellId) {
    const it = pool.acquire();
    const s = ctx.style(spellId);
    const st = STYLES[spellId] || DEFAULT_STYLE;
    it.id = id; it.spellId = spellId; it.st = st; it.seen = frame;
    it.mat.uniforms.uCore.value.setRGB(s.b.r * 2.4, s.b.g * 2.4, s.b.b * 2.4);
    it.mat.uniforms.uMid.value.setRGB(s.a.r * 1.6, s.a.g * 1.6, s.a.b * 1.6);
    it.mat.uniforms.uEdge.value.setRGB(s.c.r * 2, s.c.g * 2, s.c.b * 2);
    it.mat.uniforms.uGain.value = 2.2; it.mat.uniforms.uDisp.value = 0.45; it.mat.uniforms.uSpeed.value = 2.6;
    it.innerMat.uniforms.uCore.value.setRGB(5, 5, 4.5);
    it.innerMat.uniforms.uMid.value.setRGB(s.b.r * 4, s.b.g * 4, s.b.b * 4);
    it.innerMat.uniforms.uEdge.value.setRGB(s.a.r * 3, s.a.g * 3, s.a.b * 3);
    it.innerMat.uniforms.uGain.value = 1.6; it.innerMat.uniforms.uDisp.value = 0.25;
    it.mesh.visible = true;
    it.trail = trails.acquire(false);
    if (it.trail) {
      trails.style(it.trail, mix(hot, s.b, WHITE, 0.4), mix(mid, s.a, s.b, 0.2), st.trailWidth, 0.42, 0, 1, 3.5);
      it.trail.r0 *= 3.2; it.trail.g0 *= 3.2; it.trail.b0 *= 3.2;
      it.trail.r1 *= 1.6; it.trail.g1 *= 1.6; it.trail.b1 *= 1.6;
    }
    it.light = ctx.light(s.a, st.light, 12, 0, -100, 0, 0);
    byId.set(id, it);
    return it;
  }

  function drop(it) {
    byId.delete(it.id);
    if (it.trail) { trails.release(it.trail); it.trail = null; }
    if (it.light) { ctx.releaseLight(it.light); it.light = null; }
    pool.release(it);
  }

  function sync(pr, id) {
    let it = byId.get(id);
    if (!it) it = create(id, pr.spellId);
    it.seen = frame;
    const p = pr.pos, v = pr.vel, dt = ctx.dt;
    const r = Math.max(pr.radius || 0.3, 0.2) * 1.15;
    it.mesh.position.set(p.x, p.y, p.z);
    it.mesh.scale.setScalar(r * 1.1);
    it.mesh.rotation.y += dt * 3;
    if (it.trail) trails.push(it.trail, p.x, p.y, p.z);
    if (it.light) { ctx.moveLight(it.light, p.x, p.y, p.z); it.light.intensity = it.st.light * (0.85 + 0.15 * Math.sin(ctx.T * 40 + id)); }
    const s = ctx.style(it.spellId), st = it.st;
    const sp = Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z) || 1;
    const bx = -v.x / sp, by = -v.y / sp, bz = -v.z / sp;
    P.emit(PR.trailGlow, p.x, p.y, p.z, 0, 0, 0, 0, 1, s.a, s.b, r * 2.6, 1);
    if (st.flames) P.emit(PR.flame, p.x, p.y, p.z, bx, by + 0.4, bz, 0.9, P.rate(it.flameAcc, st.flames, dt), s.a, s.c, r * 1.6, 0.6);
    if (st.smoke) P.emit(PR.smoke, p.x, p.y, p.z, bx, by + 0.3, bz, 0.8, P.rate(it.smokeAcc, st.smoke, dt), smokeCol, smokeCol, r * 1.5, 0.7);
    if (st.embers) P.emit(PR.ember, p.x, p.y, p.z, bx, by, bz, 1.2, P.rate(it.emberAcc, st.embers, dt), s.b, s.a, r * 1.2, 1.6);
  }

  function explode(spellId, x, y, z, nx, ny, nz, kind) {
    const spell = ctx.spells[spellId];
    const s = ctx.style(spellId);
    const st = STYLES[spellId] || DEFAULT_STYLE;
    const aoe = (spell && spell.aoe) || 1.5;
    const R = aoe, k = Math.min(2.2, Math.max(0.5, aoe / 2.6));
    P.emit(PR.flash, x, y, z, 0, 0, 0, 0, 1, s.b, s.a, R * 1.0, 1);
    stamps.blast(x, y, z, R * 0.62, 0.55, mix(hot, s.b, WHITE, 0.3), s.a, s.c, 2.6);
    if (kind === 'world' && ny > 0.5) stamps.ring(x, y, z, R * 1.5, 0.55, s.b, s.a, 0.3, 0, nx, ny, nz);
    else stamps.ring(x, Math.min(y, 0.3), z, R * 1.5, 0.55, s.b, s.a, 0.3, 0);
    P.emit(PR.spark, x, y, z, nx, ny + 0.2, nz, 1.3, 26 * k, s.b, s.a, 1, 1);
    P.emit(PR.ember, x, y, z, nx, ny + 0.5, nz, 1.1, 18 * k, s.b, s.a, 1.2, 1.4);
    if (st.debris) {
      mix(mid, s.a, s.b, 0.3);
      P.emit(PR.debrisHot, x, y, z, nx * 0.4, ny + 0.6, nz * 0.4, 1.2, 16 * k * st.debris, mid, s.c, 1, 1);
      P.emit(PR.debrisDark, x, y, z, nx * 0.4, ny + 0.6, nz * 0.4, 1.2, 10 * k * st.debris, smokeCol, smokeCol, 1, 1);
      P.emit(PR.smokeBig, x, y, z, nx * 0.3, ny + 0.4, nz * 0.3, 1, 7 * k, smokeCol, smokeCol, 1.1 * k, 1);
      P.emit(PR.flameBig, x, y, z, nx * 0.2, ny + 0.5, nz * 0.2, 0.9, 10 * k, s.a, s.c, 1.2 * k, 1);
    }
    if (st.scorch && ny > 0.5) stamps.scorch(x, y, z, R * 0.9, s.a, s.c, 9);
    ctx.light(s.a, 18 * k, R * 6, x, y + 0.6, z, 0.38);
    ctx.fx.impact(spellId, x, y, z, 1);
  }

  const offHit = bus.on('w:projHit', (e) => {
    const p = e.pos, n = e.normal || ctx.UPN;
    const nx = n.x, ny = n.y, nz = n.z;
    const s = ctx.style(e.spellId);
    if (e.kind === 'shield') {
      P.emit(PR.spark, p.x, p.y, p.z, nx, ny, nz, 1.2, 14, s.b, s.a, 1, 1);
      P.emit(PR.flash, p.x, p.y, p.z, 0, 0, 0, 0, 1, s.b, s.a, 0.7, 1);
    } else if (e.kind === 'reflect') {
      P.emit(PR.flash, p.x, p.y, p.z, 0, 0, 0, 0, 1, s.b, s.a, 1.2, 1);
      P.emit(PR.star, p.x, p.y, p.z, nx, ny, nz, 1.4, 10, s.b, s.a, 1, 1);
    } else if (e.kind === 'expire') {
      P.emit(PR.glow, p.x, p.y, p.z, 0, 0, 0, 0, 2, s.a, s.c, 1.4, 1);
      P.emit(PR.ember, p.x, p.y, p.z, 0, 1, 0, 1.2, 8, s.b, s.a, 1, 1);
    } else {
      explode(e.spellId, p.x, p.y, p.z, nx, ny, nz, e.kind);
    }
  });

  return {
    update(dt) {
      frame++;
      const view = ctx.view();
      if (view) view.projectiles.forEach(sync);
      const act = pool.active;
      for (let i = act.length - 1; i >= 0; i--) if (act[i].seen !== frame) drop(act[i]);
    },
    clear() {
      const act = pool.active;
      for (let i = act.length - 1; i >= 0; i--) drop(act[i]);
      byId.clear();
    },
    prewarm() {
      const it = pool.items[0];
      it.mesh.visible = true; it.mesh.position.set(0, -1000, 0); it.mesh.scale.setScalar(0.001);
    },
    endPrewarm() { const it = pool.items[0]; if (pool.active.indexOf(it) < 0) it.hide(); },
    explode,
    dispose() { offHit(); for (const it of pool.items) { scene.remove(it.mesh); it.mat.dispose(); it.innerMat.dispose(); } },
  };
}
