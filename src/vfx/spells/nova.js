// Poison Nova: expanding toxic ring wave with bubbling droplets, fumes filling the radius and a lingering miasma disc.
import { PR } from '../presets.js';
import { createPool } from '../pool.js';

const LINGER = 2.8;

export function createNova(ctx) {
  const { P, stamps, bus } = ctx;
  const fume = { r: 0.35, g: 0.5, b: 0.1 };
  let lastT = -9, lastX = 0, lastZ = 0;

  const pool = createPool(() => ({
    x: 0, y: 0, z: 0, R: 7, dur: 0.55, age: 0, ringAcc: { v: 0 }, fumeAcc: { v: 0 }, bubAcc: { v: 0 },
    hide() {},
    tick(dt) {
      this.age += dt;
      if (this.age > this.dur + LINGER) return false;
      const s = ctx.style('poisonnova');
      const exp = Math.min(1, this.age / this.dur);
      const rf = this.R * (1 - (1 - exp) * (1 - exp));
      if (this.age < this.dur + 0.05) {
        // particles riding the wave front
        const n = P.count(P.rate(this.ringAcc, 260, dt));
        for (let i = 0; i < n; i++) {
          const a = Math.random() * 6.283;
          const r = rf * (0.92 + Math.random() * 0.1);
          const ca = Math.cos(a), sa = Math.sin(a);
          const bub = Math.random() < 0.55;
          P.spawn(bub ? PR.bubble : PR.drop, this.x + ca * r, this.y + 0.1, this.z + sa * r, ca * 1.2, 1.2 + Math.random() * 2.4, sa * 1.2, s.a, s.b, 1.3, 0);
        }
        const f = P.rate(this.fumeAcc, 80, dt);
        for (let i = 0; i < f; i++) {
          const a = Math.random() * 6.283, r = Math.sqrt(Math.random()) * rf;
          P.emit(PR.miasma, this.x + Math.cos(a) * r, this.y + 0.2, this.z + Math.sin(a) * r, 0, 1, 0, 0.5, 1, s.a, s.c, 1, 1);
        }
      } else {
        const f = P.rate(this.fumeAcc, 26, dt);
        for (let i = 0; i < f; i++) {
          const a = Math.random() * 6.283, r = Math.sqrt(Math.random()) * this.R * 0.9;
          P.emit(PR.miasma, this.x + Math.cos(a) * r, this.y + 0.15, this.z + Math.sin(a) * r, 0, 1, 0, 0.4, 1, s.a, s.c, 1, 0.8);
        }
        const b = P.rate(this.bubAcc, 24, dt);
        for (let i = 0; i < b; i++) {
          const a = Math.random() * 6.283, r = Math.sqrt(Math.random()) * this.R * 0.9;
          P.emit(PR.bubble, this.x + Math.cos(a) * r, this.y + 0.1, this.z + Math.sin(a) * r, 0, 1, 0, 0.4, 1, s.a, s.b, 1.2, 0.8);
        }
      }
      return true;
    },
  }), 3);

  function burst(casterId, spellId, pos, radius, duration) {
    if (ctx.T - lastT < 0.25 && Math.abs(pos.x - lastX) < 0.6 && Math.abs(pos.z - lastZ) < 0.6) return;
    lastT = ctx.T; lastX = pos.x; lastZ = pos.z;
    const s = ctx.style(spellId || 'poisonnova');
    const it = pool.acquire();
    it.x = pos.x; it.y = pos.y; it.z = pos.z; it.R = radius || 7.5; it.dur = Math.max(0.2, duration || 0.55); it.age = 0;
    stamps.ring(pos.x, pos.y, pos.z, it.R, it.dur * 1.2, s.b, s.a, 0.22, 0);
    stamps.ring(pos.x, pos.y, pos.z, it.R * 0.8, it.dur * 1.5, s.a, s.c, 0.35, 0.06);
    stamps.miasma(pos.x, pos.y, pos.z, it.R, it.dur, it.dur + LINGER, s.a, s.c);
    P.emit(PR.flash, pos.x, pos.y + 0.5, pos.z, 0, 0, 0, 0, 1, s.b, s.a, 3, 1);
    P.ring(PR.dust, pos.x, pos.y + 0.1, pos.z, 0.6, 14, 6, 1, fume, fume, 1.4);
    ctx.light(s.a, 12, it.R * 1.6, pos.x, pos.y + 0.8, pos.z, 0.6);
    if (casterId === ctx.localId()) { const sp = ctx.spells[spellId || 'poisonnova']; if (sp && sp.cam) { ctx.fx.fov(sp.cam.fov); ctx.fx.shake(sp.cam.shake * 0.6); } }
    else ctx.fx.impact(spellId || 'poisonnova', pos.x, pos.y, pos.z, 0.7);
  }

  const offNova = bus.on('w:nova', (e) => burst(e.casterId, e.spellId, e.pos, e.radius, e.duration));
  const offZone = bus.on('w:zoneSpawn', (e) => { if (e.kind === 'nova') burst(e.ownerId, e.spellId, e.pos, e.radius, e.delay || 0.55); });

  return {
    update(dt) { pool.update(dt); },
    clear() { pool.clear(); },
    prewarm() {},
    endPrewarm() {},
    dispose() { offNova(); offZone(); pool.clear(); },
  };
}
