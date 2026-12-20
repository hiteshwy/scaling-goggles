// Blink: violet implosion at the origin, a stretched streak between the points, arrival ring burst.
import { PR } from '../presets.js';
import { createPool } from '../pool.js';

const PTS = 10;

export function createBlink(ctx) {
  const { trails, P, stamps, bus } = ctx;
  const bright = { r: 1, g: 1, b: 1 };
  const bright2 = { r: 1, g: 1, b: 1 };

  const pool = createPool(() => ({
    age: 0, trail: null, glow: null,
    hide() { if (this.trail) { trails.release(this.trail); this.trail = null; } if (this.glow) { trails.release(this.glow); this.glow = null; } },
    tick(dt) {
      this.age += dt;
      const f = 1 - this.age / 0.4;
      if (f <= 0) return false;
      if (this.trail) this.trail.alpha = f * f;
      if (this.glow) this.glow.alpha = f * f * 0.8;
      return true;
    },
  }), 4);

  const offBlink = bus.on('w:blink', (e) => {
    const s = ctx.style('blink');
    const f = e.from, t = e.to;
    const cy = 1.0;
    // implosion at origin: motes spawned on a sphere flying inward
    const n = P.count(34);
    for (let i = 0; i < n; i++) {
      const u = Math.random() * 2 - 1, a = Math.random() * 6.283, sr = Math.sqrt(1 - u * u);
      const ux = sr * Math.cos(a), uy = u, uz = sr * Math.sin(a), r = 1.2 + Math.random() * 0.8;
      const sp = 5 + Math.random() * 3;
      P.spawn(PR.moteIn, f.x + ux * r, f.y + cy + uy * r, f.z + uz * r, -ux * sp, -uy * sp, -uz * sp, s.b, s.a, 1.2, 0);
    }
    P.emit(PR.flash, f.x, f.y + cy, f.z, 0, 0, 0, 0, 1, s.b, s.a, 1.6, 1);
    stamps.ring(f.x, f.y, f.z, 1.8, 0.4, s.b, s.a, 0.3, 0);
    // streak
    const it = pool.acquire();
    it.age = 0;
    bright.r = s.b.r * 4; bright.g = s.b.g * 4; bright.b = s.b.b * 4;
    bright2.r = s.a.r * 2.5; bright2.g = s.a.g * 2.5; bright2.b = s.a.b * 2.5;
    it.trail = trails.acquire(true);
    it.glow = trails.acquire(true);
    const dx = t.x - f.x, dy = t.y - f.y, dz = t.z - f.z;
    for (let k = 0; k < 2; k++) {
      const tr = k === 0 ? it.trail : it.glow;
      if (!tr) continue;
      trails.style(tr, k === 0 ? bright : bright2, bright2, k === 0 ? 0.16 : 0.5, 1, 2, k === 0 ? 0.2 : 0.7, 6);
      for (let i = 0; i < PTS; i++) {
        const u = i / (PTS - 1);
        trails.setPoint(tr, i, f.x + dx * u, f.y + cy + dy * u, f.z + dz * u);
      }
      trails.setCount(tr, PTS);
    }
    const g = P.count(8);
    for (let i = 0; i < g; i++) {
      const u = (i + Math.random()) / g;
      P.emit(PR.glow, f.x + dx * u, f.y + cy + dy * u, f.z + dz * u, 0, 0, 0, 0, 1, s.b, s.a, 2.2, 1);
    }
    P.emit(PR.sparkle, f.x + dx * 0.5, f.y + cy + dy * 0.5, f.z + dz * 0.5, 0, 0, 0, 0, 14, s.b, s.a, 1, 2);
    // arrival
    P.emit(PR.flash, t.x, t.y + cy, t.z, 0, 0, 0, 0, 1, s.b, s.a, 2.4, 1);
    P.emit(PR.star, t.x, t.y + cy, t.z, 0, 0, 0, 0, 14, s.b, s.a, 1, 1);
    P.emit(PR.spark, t.x, t.y + 0.2, t.z, 0, 1, 0, 1.2, 22, s.b, s.a, 1, 1);
    P.ring(PR.sparkle, t.x, t.y + 0.1, t.z, 0.8, 18, 3, 0.6, s.b, s.a, 1);
    stamps.ring(t.x, t.y, t.z, 3, 0.5, s.b, s.a, 0.3, 0);
    stamps.ring(t.x, t.y, t.z, 2, 0.4, s.a, s.c, 0.3, 0.08);
    stamps.pillar(t.x, t.y, t.z, 0.7, 3.4, 0.5, s.a, s.b, 2.2, 2.4);
    ctx.light(s.a, 12, 9, t.x, t.y + 1, t.z, 0.35);
    if (e.id === ctx.localId()) {
      const spell = ctx.spells.blink;
      ctx.fx.fov(spell && spell.cam ? spell.cam.fov : 12);
      ctx.fx.flash(s.hex.a, 0.35);
      ctx.fx.chroma(0.5);
    } else ctx.fx.impact('blink', t.x, t.y, t.z, 0.4);
  });

  return {
    update(dt) { pool.update(dt); },
    clear() { pool.clear(); },
    prewarm() {},
    endPrewarm() {},
    dispose() { offBlink(); pool.clear(); },
  };
}
