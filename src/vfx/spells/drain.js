// Life Drain: a crimson double-helix tether from the target's chest to the caster's staff, rebuilt every frame from
// entity positions, with blood motes streaming toward the caster.
import { PR } from '../presets.js';
import { createPool } from '../pool.js';

const PTS = 28;

export function createDrain(ctx) {
  const { trails, P, stamps, bus } = ctx;
  const cA = { r: 1, g: 1, b: 1 };
  const cB = { r: 1, g: 1, b: 1 };
  const cCore = { r: 1, g: 1, b: 1 };
  const from = { x: 0, y: 0, z: 0 };
  const to = { x: 0, y: 0, z: 0 };

  const pool = createPool(() => ({
    id: '', spellId: 'drain', casterId: 0, targetId: 0, unseen: 0, age: 0, t: [null, null, null], moteAcc: { v: 0 }, sparkAcc: { v: 0 },
    hide() { for (let i = 0; i < 3; i++) { trails.release(this.t[i]); this.t[i] = null; } if (byId.get(this.id) === this) byId.delete(this.id); },
    tick() { return true; },
  }), 4);
  const byId = new Map();

  function start(id, spellId, casterId, targetId) {
    const key = String(id);
    let it = byId.get(key);
    if (it) return it;
    const s = ctx.style(spellId);
    it = pool.acquire();
    it.id = key; it.spellId = spellId; it.casterId = casterId; it.targetId = targetId; it.unseen = 0; it.age = 0;
    cA.r = s.a.r * 3.4; cA.g = s.a.g * 3.4; cA.b = s.a.b * 3.4;
    cB.r = s.c.r * 5; cB.g = s.c.g * 5; cB.b = s.c.b * 5;
    cCore.r = s.b.r * 4; cCore.g = s.b.g * 4; cCore.b = s.b.b * 4;
    for (let i = 0; i < 3; i++) {
      const t = trails.acquire(true);
      if (t) trails.style(t, i === 2 ? cCore : cA, i === 2 ? cA : cB, i === 2 ? 0.07 : 0.12, 1, 2, i === 2 ? 0.2 : 0.55, -5);
      it.t[i] = t;
    }
    byId.set(key, it);
    if (ctx.entityPos(targetId, to)) {
      P.emit(PR.flash, to.x, to.y + 1.1, to.z, 0, 0, 0, 0, 1, s.b, s.a, 1.6, 1);
      P.emit(PR.star, to.x, to.y + 1.1, to.z, 0, 0, 0, 0, 8, s.b, s.a, 1, 1);
      stamps.ring(to.x, to.y, to.z, 1.6, 0.5, s.a, s.c, 0.3, 0);
    }
    if (ctx.staffPos(casterId, from)) P.emit(PR.flash, from.x, from.y, from.z, 0, 0, 0, 0, 1, s.b, s.a, 1.0, 1);
    return it;
  }

  function stop(it, burst) {
    if (burst) {
      const s = ctx.style(it.spellId);
      if (ctx.staffPos(it.casterId, from)) { P.emit(PR.flash, from.x, from.y, from.z, 0, 0, 0, 0, 1, s.b, s.a, 1.4, 1); P.emit(PR.sparkle, from.x, from.y, from.z, 0, 0, 0, 0, 10, s.b, s.a, 1, 2); }
      if (ctx.chestPos(it.targetId, to)) { P.emit(PR.wisp, to.x, to.y, to.z, 0, 1, 0, 1, 8, s.a, s.c, 1, 1); stamps.ring(to.x, to.y - 1, to.z, 1.4, 0.4, s.a, s.c, 0.3, 0); }
    }
    pool.release(it);
  }

  const offStart = bus.on('w:beamStart', (e) => {
    const sp = ctx.spells[e.spellId];
    if (sp && sp.type !== 'beam') return;
    start(e.id, e.spellId, e.casterId, e.targetId);
  });
  const offEnd = bus.on('w:beamEnd', (e) => {
    const it = byId.get(String(e.id));
    if (it) stop(it, true);
  });

  function sync(b, id) {
    const sp = ctx.spells[b.spellId];
    if (sp && sp.type !== 'beam') return;
    const it = byId.get(String(id)) || start(id, b.spellId, b.casterId, b.targetId);
    it.unseen = 0;
    it.targetId = b.targetId;
  }

  return {
    update(dt) {
      const view = ctx.view();
      if (view) view.beams.forEach(sync);
      const act = pool.active;
      for (let i = act.length - 1; i >= 0; i--) {
        const it = act[i];
        it.unseen += dt; it.age += dt;
        if (it.unseen > 0.4) { stop(it, true); continue; }
        if (!ctx.staffPos(it.casterId, from) || !ctx.chestPos(it.targetId, to)) continue;
        const s = ctx.style(it.spellId);
        const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z;
        const len = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
        const nx = dx / len, ny = dy / len, nz = dz / len;
        // perpendicular basis
        let ux = ny * 0 - nz * 1, uy = nz * 0 - nx * 0, uz = nx * 1 - ny * 0;
        if (Math.abs(ny) > 0.95) { ux = 1; uy = 0; uz = 0; }
        const ul = Math.sqrt(ux * ux + uy * uy + uz * uz) || 1; ux /= ul; uy /= ul; uz /= ul;
        const wx = ny * uz - nz * uy, wy = nz * ux - nx * uz, wz = nx * uy - ny * ux;
        const T = ctx.T;
        const fadeIn = Math.min(1, it.age * 6);
        for (let k = 0; k < 3; k++) {
          const tr = it.t[k];
          if (!tr) continue;
          tr.alpha = fadeIn;
          for (let p = 0; p < PTS; p++) {
            const u = p / (PTS - 1);
            // u = 0 at caster, 1 at target; phase advances toward the caster
            const env = Math.sin(u * Math.PI);
            const rad = k === 2 ? 0.03 * env * Math.sin(T * 14 + u * 20) : (0.16 + 0.1 * Math.sin(T * 3 + u * 6)) * env;
            const ph = u * 11 + T * 9 + (k === 1 ? Math.PI : 0);
            const cx = Math.cos(ph) * rad, cy = Math.sin(ph) * rad;
            const sx = from.x + dx * u, sy = from.y + dy * u, sz = from.z + dz * u;
            trails.setPoint(tr, p, sx + ux * cx + wx * cy, sy + uy * cx + wy * cy, sz + uz * cx + wz * cy);
          }
          trails.setCount(tr, PTS);
        }
        // motes flowing toward the caster
        const n = P.rate(it.moteAcc, 46, dt);
        for (let m = 0; m < n; m++) {
          const u = 0.25 + Math.random() * 0.75;
          P.emit(PR.moteIn, from.x + dx * u, from.y + dy * u, from.z + dz * u, -nx, -ny, -nz, 0.35, 1, s.a, s.b, 1.2, 1.1);
        }
        const sp = P.rate(it.sparkAcc, 8, dt);
        if (sp) P.emit(PR.glow, to.x, to.y, to.z, 0, 0, 0, 0, sp, s.a, s.c, 2.2, 1);
        if (Math.random() < dt * 12) P.emit(PR.sparkle, from.x, from.y, from.z, 0, 0, 0, 0, 1, s.b, s.a, 1, 2);
      }
    },
    clear() { pool.clear(); byId.clear(); },
    prewarm() {},
    endPrewarm() {},
    dispose() { offStart(); offEnd(); pool.clear(); },
  };
}
