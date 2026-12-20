// Ambient life: brazier flames + embers, fireflies, pollen, lantern / crystal glow sprites, rune-circle sparkles.
import { PR } from './presets.js';
import { groundHeight, ARENA } from '../shared/arena.js';

const WARM = { r: 1.0, g: 0.62, b: 0.24 };
const WARM2 = { r: 0.9, g: 0.25, b: 0.06 };
const GREENY = { r: 0.7, g: 1.0, b: 0.35 };
const GOLD = { r: 1.0, g: 0.8, b: 0.3 };
const POLLEN = { r: 1.0, g: 0.92, b: 0.7 };
const SMOKE = { r: 0.12, g: 0.1, b: 0.13 };

export function createAmbient(ctx) {
  const { P } = ctx;
  let items = [];
  let fireflyAcc = { v: 0 };
  let pollenAcc = { v: 0 };
  let scale = 1;
  const col = { r: 1, g: 1, b: 1 };
  const col2 = { r: 1, g: 1, b: 1 };

  function glowStart(it, preset, dy, color) {
    it.gp = preset; it.gy = dy; it.gc = color;
    const age = Math.random() * 7;
    P.spawn(preset, it.x, it.y + dy, it.z, 0, 0, 0, color, color, 1, age);
    it.next = ctx.T + 7.35 - age;
  }
  function glowTick(it, T) {
    if (T < it.next) return;
    P.spawn(it.gp, it.x, it.y + it.gy, it.z, 0, 0, 0, it.gc, it.gc, 1, 0);
    it.next = T + 7.35;
  }

  function island(out) {
    const a = Math.random() * 6.283, r = Math.sqrt(Math.random()) * 23;
    out.x = Math.cos(a) * r; out.z = Math.sin(a) * r;
  }
  const pos = { x: 0, z: 0 };

  return {
    setQuality(q) { scale = q.ambientParticles; },
    set(anchors) {
      items = [];
      fireflyAcc = { v: 0 };
      pollenAcc = { v: 0 };
      if (!anchors) return;
      const T = ctx.T;
      const add = (type, p, color, extra) => {
        const c = { r: 1, g: 1, b: 1 };
        if (color) ctx.colorOf(color, c);
        const y = p.y !== undefined && p.y !== 0 ? p.y : groundHeight(p.x, p.z) > -1e3 ? groundHeight(p.x, p.z) : 0;
        const it = { type, x: p.x, y, z: p.z, c, acc: { v: Math.random() }, acc2: { v: Math.random() }, next: T + Math.random() * 7, r: (p.r || p.radius || 3) };
        if (extra) Object.assign(it, extra);
        items.push(it);
        return it;
      };
      for (const b of anchors.braziers || []) {
        const it = add('brazier', b, null, null);
        it.y = b.y !== undefined ? b.y : it.y;
        glowStart(it, PR.lanternGlow, 1.0, WARM);
      }
      for (const l of anchors.lanterns || []) {
        const it = add('lantern', l, '#ffb347', null);
        it.y = l.y !== undefined ? l.y : it.y;
        glowStart(it, PR.lanternGlow, 0, it.c);
      }
      for (const c of anchors.crystals || []) {
        const it = add('crystal', c, c.color || '#7fe7ff', null);
        it.y = c.y !== undefined ? c.y : it.y;
        glowStart(it, PR.crystalGlow, 0.3, it.c);
      }
      const rc = anchors.runeCircles && anchors.runeCircles.length ? anchors.runeCircles : ARENA.runeCircles;
      for (const r of rc || []) add('rune', r, r.color || '#7fe7ff', null);
      // fireflies and pollen start mid-life so the island is alive immediately
      const nf = Math.round(46 * scale);
      for (let i = 0; i < nf; i++) {
        island(pos);
        P.spawn(PR.firefly, pos.x, 0.7 + Math.random() * 3.2, pos.z, (Math.random() - 0.5) * 0.2, 0, (Math.random() - 0.5) * 0.2, Math.random() < 0.6 ? GOLD : GREENY, Math.random() < 0.6 ? GOLD : GREENY, 1, Math.random() * 9);
      }
      const np = Math.round(70 * scale);
      for (let i = 0; i < np; i++) {
        island(pos);
        P.spawn(PR.pollen, pos.x, 0.5 + Math.random() * 6, pos.z, 0, 0.05, 0, POLLEN, POLLEN, 1, Math.random() * 10);
      }
    },
    update(dt) {
      const T = ctx.T;
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        switch (it.type) {
          case 'brazier': {
            glowTick(it, T);
            let n = P.rate(it.acc, 11 * scale, dt);
            for (let k = 0; k < n; k++) P.spawn(PR.flameStatic, it.x + (Math.random() - 0.5) * 0.5, it.y + 0.95, it.z + (Math.random() - 0.5) * 0.5, 0, 0.5, 0, WARM, WARM2, 1, 0);
            n = P.rate(it.acc2, 7 * scale, dt);
            for (let k = 0; k < n; k++) {
              const a = Math.random() * 6.283;
              P.spawn(PR.ember, it.x, it.y + 1.1, it.z, Math.cos(a) * 0.5, 1.2 + Math.random(), Math.sin(a) * 0.5, GOLD, WARM2, 1, 0);
            }
            if (Math.random() < dt * 1.4 * scale) P.emit(PR.smoke, it.x, it.y + 1.4, it.z, 0, 1, 0, 0.3, 1, SMOKE, SMOKE, 1.2, 0.8);
            break;
          }
          case 'lantern':
            glowTick(it, T);
            if (Math.random() < dt * 0.8 * scale) P.spawn(PR.mote, it.x, it.y - 0.2, it.z, 0, 0.2, 0, WARM, GOLD, 1, 0);
            break;
          case 'crystal':
            glowTick(it, T);
            if (Math.random() < dt * 1.2 * scale) {
              col.r = it.c.r * 1.2; col.g = it.c.g * 1.2; col.b = it.c.b * 1.2;
              P.spawn(PR.sparkle, it.x + (Math.random() - 0.5) * 0.6, it.y + Math.random() * 1.2, it.z + (Math.random() - 0.5) * 0.6, 0, 0.3, 0, col, it.c, 1, 0);
            }
            break;
          case 'rune': {
            const n = P.rate(it.acc, (3 + it.r * 1.6) * scale, dt);
            col.r = it.c.r * 1.3; col.g = it.c.g * 1.3; col.b = it.c.b * 1.3;
            col2.r = it.c.r; col2.g = it.c.g; col2.b = it.c.b;
            for (let k = 0; k < n; k++) {
              const a = Math.random() * 6.283, rr = it.r * (0.6 + Math.random() * 0.4);
              P.spawn(PR.runeSpark, it.x + Math.cos(a) * rr, it.y + 0.1, it.z + Math.sin(a) * rr, 0, 0.35 + Math.random() * 0.4, 0, col, col2, 1, 0);
            }
            break;
          }
          default: break;
        }
      }
      const nf = P.rate(fireflyAcc, 46 * scale / 9.5, dt);
      for (let k = 0; k < nf; k++) {
        island(pos);
        const c = Math.random() < 0.6 ? GOLD : GREENY;
        P.spawn(PR.firefly, pos.x, 0.7 + Math.random() * 3.2, pos.z, (Math.random() - 0.5) * 0.2, 0, (Math.random() - 0.5) * 0.2, c, c, 1, 0);
      }
      const np = P.rate(pollenAcc, 70 * scale / 11, dt);
      for (let k = 0; k < np; k++) {
        island(pos);
        P.spawn(PR.pollen, pos.x, 0.5 + Math.random() * 6, pos.z, 0, 0.05, 0, POLLEN, POLLEN, 1, 0);
      }
    },
    clear() { items = []; },
  };
}
