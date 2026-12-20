// Wind Push: streaking wind lines, crescent gusts, swirling leaves and dust, travelling ring gusts and spiral ribbons.
import { PR } from '../presets.js';
import { createPool } from '../pool.js';

const ARC_PTS = 14;
const ARCS = 4;

export function createWind(ctx) {
  const { trails, P, stamps, bus } = ctx;
  const tcol = { r: 1, g: 1, b: 1 };
  const tcol2 = { r: 1, g: 1, b: 1 };
  const dustCol = { r: 0.5, g: 0.45, b: 0.38 };
  const o = { x: 0, y: 0, z: 0 };

  const pool = createPool(() => ({
    ox: 0, oy: 0, oz: 0, dx: 0, dy: 0, dz: 1, ux: 0, uy: 1, uz: 0, wx: 1, wy: 0, wz: 0, range: 11, tan: 0.7, age: 0, ph: 0,
    arcs: [null, null, null, null],
    hide() { for (let i = 0; i < ARCS; i++) { trails.release(this.arcs[i]); this.arcs[i] = null; } },
    tick(dt) {
      this.age += dt;
      if (this.age > 0.8) return false;
      const head = this.range * Math.min(1, this.age / 0.4);
      const tail = Math.max(0, head - this.range * 0.55);
      const fade = this.age < 0.4 ? 1 : 1 - (this.age - 0.4) / 0.4;
      for (let k = 0; k < ARCS; k++) {
        const tr = this.arcs[k];
        if (!tr) continue;
        tr.alpha = fade;
        const phase0 = this.ph + k * 1.5708;
        for (let i = 0; i < ARC_PTS; i++) {
          const s = tail + (head - tail) * (i / (ARC_PTS - 1));
          const rad = 0.25 + (s / this.range) * this.range * this.tan * 0.7;
          const a = phase0 + s * 0.55 + ctx.T * 2;
          const cx = Math.cos(a) * rad, cy = Math.sin(a) * rad;
          trails.setPoint(tr, i, this.ox + this.dx * s + this.ux * cx + this.wx * cy, this.oy + this.dy * s + this.uy * cx + this.wy * cy, this.oz + this.dz * s + this.uz * cx + this.wz * cy);
        }
        trails.setCount(tr, ARC_PTS);
      }
      return true;
    },
  }), 3);

  const offCone = bus.on('w:cone', (e) => {
    const s = ctx.style(e.spellId || 'windpush');
    if (!ctx.staffPos(e.casterId, o)) { o.x = e.origin.x; o.y = e.origin.y; o.z = e.origin.z; }
    let dx = e.dir.x, dy = e.dir.y, dz = e.dir.z;
    const dl = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1; dx /= dl; dy /= dl; dz /= dl;
    const ang = e.angle || 0.6, range = e.range || 11;
    P.cone(PR.wind, o.x, o.y, o.z, dx, dy, dz, ang, 70, s.b, s.a, 1, range / 11);
    P.cone(PR.windArc, o.x, o.y, o.z, dx, dy, dz, ang * 0.8, 14, s.b, s.a, 1, range / 11);
    P.cone(PR.leaf, o.x, o.y, o.z, dx, dy, dz, ang, 20, s.a, s.c, 1.1, range / 16);
    P.cone(PR.sparkle, o.x, o.y, o.z, dx, dy, dz, ang, 16, s.b, s.a, 1, range / 12);
    const gl = Math.sqrt(dx * dx + dz * dz) || 1;
    P.cone(PR.dust, o.x, Math.max(0.1, o.y - 1.3), o.z, dx / gl, 0.12, dz / gl, ang, 16, dustCol, dustCol, 1.5, range / 8);
    P.emit(PR.flash, o.x, o.y, o.z, 0, 0, 0, 0, 1, s.b, s.a, 1.2, 1);
    const sp = range / 0.45;
    for (let i = 0; i < 3; i++) {
      const r = stamps.ring(o.x + dx * 0.8, o.y + dy * 0.8, o.z + dz * 0.8, 1.2 + range * ang * 0.3 + i * 0.5, 0.5, s.b, s.a, 0.22, i * 0.07, dx, dy, dz);
      r.mx = dx * sp * (0.8 - i * 0.1); r.my = dy * sp * (0.8 - i * 0.1); r.mz = dz * sp * (0.8 - i * 0.1);
    }
    const it = pool.acquire();
    it.age = 0; it.ph = Math.random() * 6.28; it.range = range; it.tan = Math.tan(ang);
    it.ox = o.x; it.oy = o.y; it.oz = o.z; it.dx = dx; it.dy = dy; it.dz = dz;
    let ux = -dz, uz = dx, uy = 0;
    if (Math.abs(dy) > 0.95) { ux = 1; uz = 0; }
    const ul = Math.sqrt(ux * ux + uy * uy + uz * uz) || 1; ux /= ul; uy /= ul; uz /= ul;
    it.ux = ux; it.uy = uy; it.uz = uz;
    it.wx = dy * uz - dz * uy; it.wy = dz * ux - dx * uz; it.wz = dx * uy - dy * ux;
    tcol.r = s.b.r * 3; tcol.g = s.b.g * 3; tcol.b = s.b.b * 3;
    tcol2.r = s.c.r * 3; tcol2.g = s.c.g * 3; tcol2.b = s.c.b * 3;
    for (let k = 0; k < ARCS; k++) {
      const t = trails.acquire(true);
      if (t) trails.style(t, tcol, tcol2, 0.1, 1, 2, 0.35, 4);
      it.arcs[k] = t;
    }
    if (e.casterId === ctx.localId()) {
      const spell = ctx.spells[e.spellId || 'windpush'];
      if (spell && spell.cam) { ctx.fx.fov(spell.cam.fov); ctx.fx.shake(spell.cam.shake * 0.5); }
    }
  });

  const offKnock = bus.on('w:knockback', (e) => {
    if (!ctx.entityPos(e.targetId, o)) return;
    P.emit(PR.dust, o.x, o.y + 0.15, o.z, 0, 0.4, 0, 1, 8, dustCol, dustCol, 1.2, 1);
    P.emit(PR.streak, o.x, o.y + 1, o.z, 0, 0, 0, 1, 6, ctx.style('windpush').b, ctx.style('windpush').a, 1, 0.5);
  });

  return {
    update(dt) { pool.update(dt); },
    clear() { pool.clear(); },
    prewarm() {},
    endPrewarm() {},
    dispose() { offCone(); offKnock(); pool.clear(); },
  };
}
