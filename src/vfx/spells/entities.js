// Per-entity, view-driven visuals: Mending Light spirals + leaves, burning, poison and slow statuses.
// One pass over view.entities per frame (Map.forEach with a prebound callback: no allocation).
import { PR } from '../presets.js';

export function createEntityFx(ctx, shields) {
  const { P, stamps, bus } = ctx;
  const states = new Map();
  let frame = 0, dtNow = 0;
  const camPos = { x: 0, y: 0, z: 0 };
  const smoke = { r: 0.12, g: 0.1, b: 0.12 };
  const ground = { x: 0, y: 0, z: 0 };

  function stateOf(id) {
    let st = states.get(id);
    if (!st) {
      st = { seen: 0, burn: { v: 0 }, burnE: { v: 0 }, burnS: { v: 0 }, poison: { v: 0 }, poisonD: { v: 0 }, slow: { v: 0 }, heal: { v: 0 }, healL: { v: 0 }, glow: { v: 0 }, lastHealBurst: -9 };
      states.set(id, st);
    }
    return st;
  }

  function healFx(e, st, local, dt) {
    const s = ctx.style('heal');
    const T = ctx.T;
    const rate = local ? 12 : 44;
    const n = P.rate(st.heal, rate, dt);
    const cx = local ? camPos.x : e.pos.x, cz = local ? camPos.z : e.pos.z;
    const base = local ? e.pos.y : e.pos.y;
    for (let i = 0; i < n; i++) {
      const k = (i + Math.random()) % 3 | 0;
      const rise = ((T * 0.8 + Math.random() * 0.1 + k * 0.33) % 1);
      const h = rise * (local ? 1.3 : 2.1);
      const r = (local ? 1.6 : 0.72) * (1 - rise * 0.2);
      const a = T * 3.4 + k * 2.094 + rise * 5;
      P.emit(PR.glow, cx + Math.cos(a) * r, base + 0.1 + h, cz + Math.sin(a) * r, 0, 0.8, 0, 0.1, 1, s.a, s.c, local ? 0.16 : 0.75, 1);
      if (Math.random() < 0.5) P.emit(PR.sparkle, cx + Math.cos(a) * r, base + 0.1 + h, cz + Math.sin(a) * r, 0, 0.6, 0, 0.2, 1, s.b, s.a, local ? 0.5 : 0.9, 1);
    }
    const ln = P.rate(st.healL, local ? 7 : 9, dt);
    for (let i = 0; i < ln; i++) {
      const a = Math.random() * 6.283, r = (local ? 0.9 : 0.5) + Math.random() * (local ? 0.7 : 0.5);
      P.emit(PR.leaf, cx + Math.cos(a) * r, base + 0.1, cz + Math.sin(a) * r, 0, 1, 0, 0.5, 1, s.a, s.c, 1, 1.4);
    }
    const g = P.rate(st.glow, 3.5, dt);
    if (g && !local) P.emit(PR.glow, e.pos.x, e.pos.y + 1.0, e.pos.z, 0, 0, 0, 0, g, s.a, s.c, 1.6, 1);
  }

  function burnFx(e, st, local, dt) {
    const s = ctx.style('fireball');
    if (local) {
      const n = P.rate(st.burnE, 14, dt);
      for (let i = 0; i < n; i++) {
        const a = Math.random() * 6.283, r = 0.9 + Math.random() * 0.5;
        P.emit(PR.ember, camPos.x + Math.cos(a) * r, e.pos.y + 0.6 + Math.random() * 0.7, camPos.z + Math.sin(a) * r, 0, 1, 0, 0.6, 1, s.b, s.a, 1.4, 1);
      }
      return;
    }
    const n = P.rate(st.burn, 60, dt);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283, r = 0.35 + Math.random() * 0.4;
      P.emit(PR.flame, e.pos.x + Math.cos(a) * r, e.pos.y + 0.25 + Math.random() * 1.3, e.pos.z + Math.sin(a) * r, 0, 1, 0, 0.3, 1, s.a, s.c, 1.7, 1);
    }
    const m = P.rate(st.burnE, 14, dt);
    if (m) P.emit(PR.ember, e.pos.x, e.pos.y + 1.0, e.pos.z, 0, 1, 0, 1.2, m, s.b, s.a, 1, 1.2);
    const sm = P.rate(st.burnS, 5, dt);
    if (sm) P.emit(PR.smoke, e.pos.x, e.pos.y + 1.7, e.pos.z, 0, 1, 0, 0.4, sm, smoke, smoke, 0.8, 1);
  }

  function poisonFx(e, st, local, dt) {
    const s = ctx.style('poisonnova');
    const cx = local ? camPos.x : e.pos.x, cz = local ? camPos.z : e.pos.z;
    const n = P.rate(st.poison, local ? 6 : 12, dt);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283, r = local ? 0.9 + Math.random() * 0.6 : 0.4 + Math.random() * 0.4;
      P.emit(PR.bubble, cx + Math.cos(a) * r, e.pos.y + 0.3 + Math.random() * (local ? 0.9 : 1.4), cz + Math.sin(a) * r, 0, 1, 0, 0.4, 1, s.a, s.b, 1.7, 1);
    }
    if (!local) {
      const d = P.rate(st.poisonD, 5, dt);
      if (d) P.emit(PR.drop, e.pos.x + (Math.random() - 0.5) * 0.5, e.pos.y + 1.0, e.pos.z + (Math.random() - 0.5) * 0.5, 0, -0.2, 0, 0.3, d, s.a, s.b, 1, 0.6);
    }
  }

  function slowFx(e, st, local, dt) {
    const s = ctx.style('icewall');
    const cx = local ? camPos.x : e.pos.x, cz = local ? camPos.z : e.pos.z;
    const n = P.rate(st.slow, local ? 5 : 9, dt);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283, r = local ? 0.9 + Math.random() * 0.5 : 0.45 + Math.random() * 0.4;
      P.emit(PR.frostMote, cx + Math.cos(a) * r, e.pos.y + 0.2 + Math.random() * 1.4, cz + Math.sin(a) * r, 0, -0.3, 0, 0.6, 1, s.b, s.a, 1.7, 1);
    }
    if (!local && Math.random() < dt * 3) P.emit(PR.frostMist, e.pos.x, e.pos.y + 0.1, e.pos.z, 0, 0.2, 0, 0.6, 1, s.b, s.a, 0.8, 1);
  }

  function each(e, id) {
    const st = stateOf(id);
    st.seen = frame;
    if (e.alive === false) return;
    const local = id === ctx.localId();
    const dt = dtNow;
    if (e.healTime > 0) healFx(e, st, local, dt);
    if (e.burnTime > 0) burnFx(e, st, local, dt);
    if (e.poisonTime > 0) poisonFx(e, st, local, dt);
    if (e.slowTime > 0) slowFx(e, st, local, dt);
    shields.entity(e);
  }

  const offHeal = bus.on('w:heal', (e) => {
    const st = stateOf(e.targetId);
    if (ctx.T - st.lastHealBurst < 0.45) return;
    st.lastHealBurst = ctx.T;
    if (!ctx.entityPos(e.targetId, ground)) return;
    const s = ctx.style('heal');
    const local = e.targetId === ctx.localId();
    P.emit(PR.sparkle, ground.x, ground.y + 1.1, ground.z, 0, 0.6, 0, 1, local ? 5 : 8, s.b, s.a, 1, 1.4);
    P.emit(PR.leaf, ground.x, ground.y + 0.5, ground.z, 0, 1, 0, 0.7, local ? 3 : 5, s.a, s.c, 1, 1.2);
  });

  const offStatus = bus.on('w:status', (e) => {
    if (!e.on || !ctx.entityPos(e.targetId, ground)) return;
    const k = e.status;
    const local = e.targetId === ctx.localId();
    if (k === 'burn') {
      const s = ctx.style('fireball');
      P.emit(PR.flameBig, ground.x, ground.y + 0.8, ground.z, 0, 0.6, 0, 1, local ? 2 : 6, s.a, s.c, 1, 1);
      P.emit(PR.ember, ground.x, ground.y + 1, ground.z, 0, 1, 0, 1.2, 12, s.b, s.a, 1, 1.5);
    } else if (k === 'poison') {
      const s = ctx.style('poisonnova');
      P.emit(PR.bubble, ground.x, ground.y + 1, ground.z, 0, 1, 0, 1, 10, s.a, s.b, 1, 1.2);
    } else if (k === 'slow') {
      const s = ctx.style('icewall');
      P.emit(PR.frostMote, ground.x, ground.y + 1, ground.z, 0, 0.2, 0, 1.2, 10, s.b, s.a, 1, 1.4);
      P.emit(PR.iceChip, ground.x, ground.y + 0.2, ground.z, 0, 1, 0, 1, 4, s.a, s.c, 0.7, 0.8);
    }
  });

  const offCast = bus.on('w:cast', (e) => {
    const sp = ctx.spells[e.spellId];
    if (!sp || sp.type !== 'heal') return;
    const s = ctx.style(e.spellId);
    if (!ctx.entityPos(e.casterId, ground)) return;
    const local = e.casterId === ctx.localId();
    P.emit(PR.flash, ground.x, ground.y + 1, ground.z, 0, 0, 0, 0, 1, s.b, s.a, local ? 0.12 : 1.3, 1);
    if (!local) {
      stamps.sigil(ground.x, ground.y, ground.z, 1.7, 1.9, s.a, s.b, e.casterId);
      stamps.ring(ground.x, ground.y, ground.z, 2.2, 0.7, s.b, s.a, 0.3, 0);
      stamps.pillar(ground.x, ground.y, ground.z, 0.85, 2.8, 1.7, s.a, s.b, 1.6, 0.9);
    } else {
      stamps.sigil(camPos.x, ground.y, camPos.z, 1.5, 1.6, s.a, s.b, e.casterId);
      P.emit(PR.leaf, camPos.x, ground.y + 0.2, camPos.z, 0, 1, 0, 0.8, 10, s.a, s.c, 1, 1.4);
    }
    P.ring(PR.sparkle, ground.x, ground.y + 0.1, ground.z, 0.8, 16, 1.4, 1.6, s.b, s.a, 1);
    ctx.light(s.a, local ? 0.9 : 6, 7, ground.x, ground.y + 1.2, ground.z, 0.6);
  });

  return {
    update(dt) {
      frame++;
      dtNow = dt;
      const c = ctx.camera;
      camPos.x = c.position.x; camPos.y = c.position.y; camPos.z = c.position.z;
      const view = ctx.view();
      if (view) view.entities.forEach(each);
      if ((frame & 127) === 0) {
        for (const [id, st] of states) if (st.seen !== frame) states.delete(id);
      }
    },
    clear() { states.clear(); },
    dispose() { offHeal(); offStatus(); offCast(); states.clear(); },
  };
}
