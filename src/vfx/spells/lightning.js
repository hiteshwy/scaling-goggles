// Lightning Bolt: jagged multi-branch bolts built from manual ribbon trails, regenerated every flicker frame.
import { PR } from '../presets.js';
import { createPool } from '../pool.js';

const MAIN_PTS = 17;
const BRANCH_PTS = 9;
const DUR = 0.34;
const FLICKER = 0.045;
const PATTERN = [1, 0.5, 1, 0.75, 0.4, 0.9, 0.3, 0.6];

export function createLightning(ctx) {
  const { trails, P, stamps, bus } = ctx;
  const core = { r: 2.2, g: 2.2, b: 2.6 };
  const glow = { r: 1, g: 1, b: 1 };
  const glow2 = { r: 1, g: 1, b: 1 };
  const tmp = new Float32Array(MAIN_PTS * 3);
  const mainPts = new Float32Array(MAIN_PTS * 3);

  // midpoint displacement into tmp (n = 2^k + 1 points) between a and b
  function jag(ax, ay, az, bx, by, bz, n, amp) {
    tmp[0] = ax; tmp[1] = ay; tmp[2] = az;
    const last = (n - 1) * 3;
    tmp[last] = bx; tmp[last + 1] = by; tmp[last + 2] = bz;
    let step = n - 1, a = amp;
    while (step > 1) {
      const half = step >> 1;
      for (let i = half; i < n - 1; i += step) {
        const p = (i - half) * 3, q = (i + half) * 3, o = i * 3;
        tmp[o] = (tmp[p] + tmp[q]) * 0.5 + (Math.random() - 0.5) * a;
        tmp[o + 1] = (tmp[p + 1] + tmp[q + 1]) * 0.5 + (Math.random() - 0.5) * a;
        tmp[o + 2] = (tmp[p + 2] + tmp[q + 2]) * 0.5 + (Math.random() - 0.5) * a;
      }
      step = half; a *= 0.68;
    }
  }

  const pool = createPool(() => ({
    age: 0, nextFlick: 0, flick: 0, fx: 0, fy: 0, fz: 0, tx: 0, ty: 0, tz: 0, len: 1,
    main: [null, null], br: [[null, null], [null, null]], bi: [0, 0], bdir: [0, 0, 0, 0, 0, 0], light: null,
    hide() {
      for (let i = 0; i < 2; i++) { trails.release(this.main[i]); this.main[i] = null; for (let j = 0; j < 2; j++) { trails.release(this.br[i][j]); this.br[i][j] = null; } }
      if (this.light) { ctx.releaseLight(this.light); this.light = null; }
    },
    regen() {
      const L = this.len, amp = Math.min(4.6, 0.6 + L * 0.22);
      jag(this.fx, this.fy, this.fz, this.tx, this.ty, this.tz, MAIN_PTS, amp);
      for (let i = 0; i < 2; i++) {
        const t = this.main[i];
        if (!t) continue;
        for (let k = 0; k < MAIN_PTS; k++) trails.setPoint(t, k, tmp[k * 3], tmp[k * 3 + 1], tmp[k * 3 + 2]);
        trails.setCount(t, MAIN_PTS);
      }
      mainPts.set(tmp);
      for (let b = 0; b < 2; b++) {
        if (!this.br[b][0]) continue;
        const at = this.bi[b] * 3;
        const sx = mainPts[at], sy = mainPts[at + 1], sz = mainPts[at + 2];
        const d = b * 3;
        const ex = sx + this.bdir[d] * L * 0.16, ey = sy + this.bdir[d + 1] * L * 0.16, ez = sz + this.bdir[d + 2] * L * 0.16;
        jag(sx, sy, sz, ex, ey, ez, BRANCH_PTS, amp * 0.6);
        for (let i = 0; i < 2; i++) {
          const t = this.br[b][i];
          for (let k = 0; k < BRANCH_PTS; k++) trails.setPoint(t, k, tmp[k * 3], tmp[k * 3 + 1], tmp[k * 3 + 2]);
          trails.setCount(t, BRANCH_PTS);
        }
      }
    },
    tick(dt) {
      this.age += dt;
      if (this.age >= DUR) return false;
      if (this.age >= this.nextFlick) {
        this.nextFlick += FLICKER;
        this.flick++;
        this.regen();
      }
      const f = PATTERN[this.flick & 7] * (1 - this.age / DUR);
      for (let i = 0; i < 2; i++) {
        if (this.main[i]) this.main[i].alpha = (i === 0 ? 1 : 0.8) * Math.min(1, f * 1.4 + 0.15);
        for (let j = 0; j < 2; j++) if (this.br[j][i]) this.br[j][i].alpha = (i === 0 ? 0.9 : 0.6) * f;
      }
      if (this.light) this.light.intensity = 12 * f;
      return true;
    },
  }), 4);

  function strike(sid, fx, fy, fz, tx, ty, tz, casterLocal) {
    if (casterLocal) {
      const l = Math.sqrt((tx - fx) * (tx - fx) + (ty - fy) * (ty - fy) + (tz - fz) * (tz - fz)) || 1;
      const k = Math.min(0.5, 2.2 / l);
      fx += (tx - fx) * k; fy += (ty - fy) * k - 0.25 * k; fz += (tz - fz) * k;
    }
    const s = ctx.style(sid);
    const it = pool.acquire();
    it.age = 0; it.nextFlick = 0; it.flick = 0;
    it.fx = fx; it.fy = fy; it.fz = fz; it.tx = tx; it.ty = ty; it.tz = tz;
    const dx = tx - fx, dy = ty - fy, dz = tz - fz;
    it.len = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
    glow.r = s.a.r * 2.2; glow.g = s.a.g * 2.2; glow.b = s.a.b * 2.2;
    glow2.r = s.c.r * 2.4; glow2.g = s.c.g * 2.4; glow2.b = s.c.b * 2.4;
    for (let i = 0; i < 2; i++) {
      const t = trails.acquire(true);
      if (t) { trails.style(t, i === 0 ? core : glow, i === 0 ? core : glow2, (i === 0 ? 0.07 : 0.32) * (casterLocal ? 0.35 : 1), 1, 1, i === 0 ? 0.15 : 0.7, 0); }
      it.main[i] = t;
    }
    for (let b = 0; b < 2; b++) {
      it.bi[b] = 4 + Math.floor(Math.random() * 8);
      const a = Math.random() * 6.283, sp = 0.5 + Math.random() * 0.6;
      const inv = 1 / it.len;
      it.bdir[b * 3] = dx * inv * 0.6 + Math.cos(a) * sp;
      it.bdir[b * 3 + 1] = dy * inv * 0.6 + (Math.random() - 0.3) * 0.7;
      it.bdir[b * 3 + 2] = dz * inv * 0.6 + Math.sin(a) * sp;
      for (let i = 0; i < 2; i++) {
        const t = trails.acquire(true);
        if (t) { trails.style(t, i === 0 ? core : glow, i === 0 ? core : glow2, i === 0 ? 0.05 : 0.2, 1, 0, i === 0 ? 0.15 : 0.7, 0); }
        it.br[b][i] = t;
      }
    }
    it.light = ctx.light(s.a, 12, 24, (fx + tx) * 0.5, (fy + ty) * 0.5 + 1, (fz + tz) * 0.5, 0);
    it.regen();
    // impact + atmosphere
    P.emit(PR.flash, tx, ty, tz, 0, 0, 0, 0, 1, core, s.a, 1.6 * Math.min(1, 0.3 + it.len / 9), 1);
    P.emit(PR.spark, tx, ty, tz, 0, 0.4, 0, 1.4, 28, core, s.a, 1.1, 1.4);
    P.emit(PR.star, tx, ty, tz, 0, 0.4, 0, 1.4, 6, s.b, s.a, 1, 0.8);
    P.emit(PR.flash, fx, fy, fz, 0, 0, 0, 0, 1, core, s.a, 1.2, 1);
    P.emit(PR.flash, tx, ty + 4, tz, 0, 0, 0, 0, 1, s.a, s.c, 5 * Math.min(1, 0.3 + it.len / 9), 1);
    for (let k = 0; k < 8; k++) {
      const q = Math.floor(Math.random() * MAIN_PTS) * 3;
      P.emit(PR.sparkle, mainPts[q], mainPts[q + 1], mainPts[q + 2], 0, 0, 0, 0, 1, core, s.a, 1.2, 1.5);
    }
    if (ty < 1.2) { stamps.ring(tx, ty, tz, 3.2, 0.4, s.b, s.a, 0.3, 0); stamps.scorch(tx, ty, tz, 0.9, s.a, s.c, 6); }
    if (!casterLocal) ctx.fx.impact(sid, tx, ty, tz, 0.9);
    ctx.fx.flash(s.hex.a, 0.1);
  }

  const offBeam = bus.on('w:beam', (e) => {
    const spell = ctx.spells[e.spellId];
    if (spell && spell.type === 'beam') return;
    strike(e.spellId, e.from.x, e.from.y, e.from.z, e.to.x, e.to.y, e.to.z, e.casterId === ctx.localId());
  });

  return {
    update(dt) { pool.update(dt); },
    clear() { pool.clear(); },
    prewarm() {},
    endPrewarm() {},
    dispose() { offBeam(); pool.clear(); },
  };
}
