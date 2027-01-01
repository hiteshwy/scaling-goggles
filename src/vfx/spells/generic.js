// Spell-agnostic effects: cast muzzle flash + local camera kicks, fizzle, death, respawn, hit sparks, discovery fireworks.
import { PR } from '../presets.js';

const QUEUE = 24;

export function createGeneric(ctx) {
  const { THREE, P, stamps, bus } = ctx;
  const o = { x: 0, y: 0, z: 0 };
  const fizzleSmoke = { r: 0.2, g: 0.15, b: 0.26 };
  const fizzleDark = { r: 0.08, g: 0.06, b: 0.12 };
  const dud = { r: 0.7, g: 0.55, b: 1.0 };
  const robe = { r: 1, g: 1, b: 1 };
  const robeDark = { r: 1, g: 1, b: 1 };
  const white = { r: 1, g: 1, b: 1 };
  const gold = { r: 1, g: 0.62, b: 0.18 };
  const base = new THREE.Color();
  const pal = [{ r: 1, g: 1, b: 1 }, { r: 1, g: 1, b: 1 }, { r: 1, g: 0.62, b: 0.18 }, { r: 0.4, g: 0.7, b: 1 }];
  const camFwd = new THREE.Vector3();
  const camRight = new THREE.Vector3();

  // timed fireworks
  const qt = new Float32Array(QUEUE);
  const qx = new Float32Array(QUEUE), qy = new Float32Array(QUEUE), qz = new Float32Array(QUEUE);
  const qc = new Uint8Array(QUEUE);
  const qon = new Uint8Array(QUEUE);

  function later(delay, x, y, z, ci) {
    for (let i = 0; i < QUEUE; i++) {
      if (!qon[i]) { qon[i] = 1; qt[i] = ctx.T + delay; qx[i] = x; qy[i] = y; qz[i] = z; qc[i] = ci; return; }
    }
  }

  function firework(x, y, z, ci) {
    const c = pal[ci & 3], d = pal[(ci + 1) & 3];
    P.emit(PR.flash, x, y, z, 0, 0, 0, 0, 1, c, d, 3.2, 1);
    P.emit(PR.firework, x, y, z, 0, 0, 0, 0, 56, c, d, 1.3, 1);
    P.emit(PR.firework, x, y, z, 0, 0, 0, 0, 24, white, c, 1, 0.6);
    P.emit(PR.star, x, y, z, 0, 0, 0, 0, 12, c, white, 1.5, 1.5);
    P.emit(PR.sparkle, x, y, z, 0, 0, 0, 0, 12, white, c, 1.3, 2);
  }

  function fizzleAt(x, y, z, dx, dy, dz) {
    P.emit(PR.smoke, x, y, z, dx, dy + 0.3, dz, 0.7, 7, fizzleSmoke, fizzleDark, 0.9, 0.9);
    P.emit(PR.sparkFine, x, y, z, dx, dy + 0.5, dz, 1.2, 9, dud, dud, 0.8, 0.7);
    P.emit(PR.glow, x, y, z, 0, 0, 0, 0, 1, dud, fizzleSmoke, 1.1, 1);
  }

  const offCast = bus.on('w:cast', (e) => {
    const sp = ctx.spells[e.spellId];
    if (!sp) return;
    const s = ctx.style(e.spellId);
    if (!ctx.staffPos(e.casterId, o)) { o.x = e.origin.x; o.y = e.origin.y; o.z = e.origin.z; }
    const d = e.dir;
    const strong = sp.type === 'projectile' || sp.type === 'hitscan' || sp.type === 'cone' || sp.type === 'beam' || sp.type === 'wall' || sp.type === 'meteor';
    P.emit(PR.flash, o.x, o.y, o.z, 0, 0, 0, 0, 1, s.b, s.a, strong ? 0.9 : 0.55, 1);
    P.emit(PR.sparkle, o.x, o.y, o.z, d.x, d.y, d.z, 0.9, strong ? 8 : 5, s.b, s.a, 1, 1);
    if (strong) P.cone(PR.spark, o.x, o.y, o.z, d.x, d.y, d.z, 0.45, 12, s.b, s.a, 1, 1);
    if (sp.type === 'meteor') { P.emit(PR.ember, o.x, o.y, o.z, 0, 1, 0, 0.6, 14, s.b, s.a, 1.2, 2); }
    if (e.casterId === ctx.localId()) {
      const cam = sp.cam;
      if (cam) {
        if (cam.fov) ctx.fx.fov(cam.fov);
        if (cam.shake) ctx.fx.shake(cam.shake * 0.35);
      }
    }
  });

  const offFizzle = bus.on('w:fizzle', (e) => {
    if (!ctx.staffPos(e.casterId, o)) return;
    fizzleAt(o.x, o.y, o.z, 0, 0, 0);
  });

  const offDeath = bus.on('w:death', (e) => {
    const ent = ctx.entity(e.targetId);
    const p = e.pos;
    const hex = ent && ent.color ? ent.color : '#8a4fd8';
    ctx.colorOf(hex, robe);
    robeDark.r = robe.r * 0.35; robeDark.g = robe.g * 0.35; robeDark.b = robe.b * 0.35;
    const y = p.y + 1.0;
    if (e.ringOut) {
      P.emit(PR.wisp, p.x, p.y + 0.5, p.z, 0, 1, 0, 0.8, 10, white, robe, 1, 1);
      return;
    }
    const local = e.targetId === ctx.localId();
    P.emit(PR.flash, p.x, y, p.z, 0, 0, 0, 0, 1, white, robe, 2.8, 1);
    P.emit(PR.wisp, p.x, y, p.z, 0, 1, 0, 1.2, 18, white, robe, 1.3, 1);
    P.emit(PR.debrisDark, p.x, y, p.z, 0, 0.8, 0, 1.2, 14, robe, robeDark, 1, 0.8);
    P.emit(PR.sparkle, p.x, y, p.z, 0, 0.5, 0, 1.2, 16, white, robe, 1.2, 1.4);
    P.emit(PR.smoke, p.x, y, p.z, 0, 0.5, 0, 0.8, 8, fizzleSmoke, fizzleDark, 1.2, 1);
    stamps.ring(p.x, p.y, p.z, 3, 0.6, white, robe, 0.3, 0);
    ctx.light(robe, 10, 9, p.x, y, p.z, 0.5);
    if (!local) ctx.fx.impact(e.spellId || 'fireball', p.x, p.y, p.z, 0.35);
  });

  const offRespawn = bus.on('w:respawn', (e) => {
    const p = e.pos;
    const ent = ctx.entity(e.id);
    ctx.colorOf(ent && ent.color ? ent.color : '#ffcf5c', robe);
    gold.r = 1; gold.g = 0.82; gold.b = 0.4;
    stamps.ring(p.x, p.y, p.z, 2.6, 0.6, gold, robe, 0.3, 0);
    P.ring(PR.sparkle, p.x, p.y + 0.1, p.z, 0.9, 16, 0.6, 3, gold, white, 1);
    // The camera sits inside the local player's pillar, which would white out the whole view.
    if (e.id === ctx.localId()) return;
    stamps.pillar(p.x, p.y, p.z, 0.8, 9, 0.9, gold, white, 2.6, 1.8);
    P.emit(PR.glow, p.x, p.y + 1, p.z, 0, 0, 0, 0, 2, gold, robe, 3, 1);
    ctx.light(gold, 8, 8, p.x, p.y + 1, p.z, 0.7);
  });

  const offDamage = bus.on('w:damage', (e) => {
    const p = e.pos;
    if (!p) return;
    if (e.kind === 'lava') {
      P.emit(PR.ember, p.x, p.y + 0.2, p.z, 0, 1, 0, 0.8, 10, white, gold, 1.2, 1.6);
      P.emit(PR.smoke, p.x, p.y + 0.4, p.z, 0, 1, 0, 0.5, 3, fizzleSmoke, fizzleDark, 0.8, 1);
      return;
    }
    if (e.kind !== 'direct') return;
    const sp = e.spellId ? ctx.spells[e.spellId] : null;
    if (e.targetId === ctx.localId()) ctx.fx.chroma(Math.min(0.7, 0.15 + e.amount / 60));
    if (sp && (sp.type === 'hitscan' || sp.type === 'beam' || sp.type === 'cone')) {
      const s = ctx.style(e.spellId);
      P.emit(PR.spark, p.x, p.y, p.z, 0, 0.3, 0, 1.4, 8, s.b, s.a, 0.8, 0.8);
    }
  });

  return {
    fizzle(pos) { fizzleAt(pos.x, pos.y, pos.z, 0, 0, 0); },
    fizzleAt,
    discoveryBurst(color) {
      const cam = ctx.camera;
      cam.getWorldDirection(camFwd);
      camRight.set(camFwd.z, 0, -camFwd.x).normalize();
      ctx.colorOf(color || '#ffcf5c', base);
      pal[0].r = base.r; pal[0].g = base.g; pal[0].b = base.b;
      pal[1].r = base.r * 0.4 + 0.6; pal[1].g = base.g * 0.4 + 0.6; pal[1].b = base.b * 0.4 + 0.6;
      const c = cam.position;
      P.emit(PR.confetti, c.x + camFwd.x * 4, c.y + 3.6, c.z + camFwd.z * 4, 0, -0.2, 0, 1.4, 90, pal[0], pal[2], 1.2, 0.8);
      P.emit(PR.flash, c.x + camFwd.x * 2, c.y + camFwd.y * 2, c.z + camFwd.z * 2, 0, 0, 0, 0, 1, pal[0], pal[1], 2.5, 1);
      for (let i = 0; i < 9; i++) {
        const side = (i % 3 - 1) * (3.2 + Math.random() * 2.5);
        const dist = 8 + Math.random() * 5;
        later(i * 0.14 + Math.random() * 0.08, c.x + camFwd.x * dist + camRight.x * side, c.y + 1.5 + Math.random() * 5, c.z + camFwd.z * dist + camRight.z * side, i);
      }
    },
    update() {
      for (let i = 0; i < QUEUE; i++) {
        if (qon[i] && ctx.T >= qt[i]) { qon[i] = 0; firework(qx[i], qy[i], qz[i], qc[i]); }
      }
    },
    clear() { qon.fill(0); },
    dispose() { offCast(); offFizzle(); offDeath(); offRespawn(); offDamage(); qon.fill(0); },
  };
}
