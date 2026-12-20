// Aegis hex dome and Mirror prism shell. Domes are view-driven (entity.shieldTime / mirrorTime) and
// ripple/shatter on w:shieldHit. For the local wizard the shell is drawn around the camera, faded out at screen centre.
import { PR } from '../presets.js';
import { createPool } from '../pool.js';

export function createShields(ctx) {
  const { THREE, scene, mats, P, stamps, bus } = ctx;
  const fwd = new THREE.Vector3();

  function makeKind(kind) {
    const mirror = kind === 'mirror';
    const byId = new Map();
    const pool = createPool(() => {
      const mat = mirror ? mats.mirror() : mats.dome();
      const mesh = new THREE.Mesh(mirror ? mats.geos.mirror : mats.geos.dome, mat);
      mesh.visible = false; mesh.frustumCulled = false; mesh.renderOrder = 22;
      scene.add(mesh);
      return {
        mesh, mat, u: mat.uniforms, id: 0, fade: 0, age: 0, local: false, off: false, rip: 0, flash: 0, spin: Math.random() * 6,
        hide() { mesh.visible = false; if (byId.get(this.id) === this) byId.delete(this.id); },
        tick(dt) {
          const e = ctx.entity(this.id);
          const timeLeft = e ? (mirror ? e.mirrorTime : e.shieldTime) : 0;
          const on = !this.off && e && e.alive !== false && (timeLeft > 0 || this.age < 0.12);
          this.age += dt;
          this.fade += ((on ? 1 : 0) - this.fade) * Math.min(1, dt * (on ? 12 : 8));
          if (!on && this.fade < 0.02) return false;
          const local = this.id === ctx.localId();
          const m = this.mesh;
          if (local) {
            const c = ctx.camera;
            m.position.copy(c.position);
            m.scale.setScalar(mirror ? 1.9 : 1.75);
            c.getWorldDirection(fwd);
            this.u.uFwd.value.copy(fwd);
          } else if (e) {
            m.position.set(e.pos.x, e.pos.y + 1.0, e.pos.z);
            m.scale.set(1.35, 1.5, 1.35);
          }
          if (mirror) { m.rotation.y += dt * 0.6; this.flash = Math.max(0, this.flash - dt * 3); this.u.uFlash.value = this.flash; }
          const low = on && timeLeft > 0 && timeLeft < 0.6 && !mirror ? 0.6 + 0.4 * Math.sin(ctx.T * 40) : 1;
          this.u.uFade.value = this.fade * low * (local ? 0.9 : 1);
          this.u.uLocal.value = local ? 1 : 0;
          return true;
        },
      };
    }, mirror ? 5 : 8);

    return {
      kind, byId, pool,
      ensure(id) {
        let it = byId.get(id);
        if (it) return it;
        const s = ctx.style(mirror ? 'mirror' : 'shield');
        it = pool.acquire();
        it.id = id; it.fade = 0; it.age = 0; it.off = false; it.rip = 0; it.flash = 0;
        it.u.uColA.value.setRGB(s.a.r, s.a.g, s.a.b);
        it.u.uColB.value.setRGB(s.b.r, s.b.g, s.b.b);
        if (!mirror) for (let i = 0; i < 4; i++) it.u.uRip.value[i].w = -99;
        it.mesh.visible = true;
        byId.set(id, it);
        it.tick(0);
        return it;
      },
    };
  }

  const dome = makeKind('shield');
  const mirror = makeKind('mirror');

  const offShield = bus.on('w:shield', (e) => {
    const k = e.kind === 'mirror' ? mirror : dome;
    if (e.on) {
      k.ensure(e.targetId);
      const p = ctx.v2;
      if (ctx.entityPos(e.targetId, p)) {
        const s = ctx.style(e.kind === 'mirror' ? 'mirror' : 'shield');
        stamps.ring(p.x, p.y, p.z, 1.6, 0.6, s.b, s.a, 0.3, 0);
        P.emit(PR.sparkle, p.x, p.y + 1, p.z, 0, 0, 0, 0, 12, s.b, s.a, 1, 1.5);
      }
    } else {
      const it = k.byId.get(e.targetId);
      if (it) it.off = true;
    }
  });

  const offHit = bus.on('w:shieldHit', (e) => {
    const isMirror = e.kind === 'mirror';
    const k = isMirror ? mirror : dome;
    const it = k.ensure(e.targetId);
    const s = ctx.style(isMirror ? 'mirror' : 'shield');
    const c = it.mesh.position, p = e.pos;
    let dx = p.x - c.x, dy = p.y - c.y, dz = p.z - c.z;
    const l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1; dx /= l; dy /= l; dz /= l;
    if (isMirror) {
      it.flash = 1;
      stamps.ring(p.x, p.y, p.z, 1.5, 0.45, s.b, s.a, 0.3, 0, dx, dy, dz);
      P.emit(PR.flash, p.x, p.y, p.z, 0, 0, 0, 0, 1, s.b, s.a, 1.3, 1);
      P.emit(PR.star, p.x, p.y, p.z, dx, dy, dz, 1.3, 9, s.b, s.a, 1, 1);
      P.emit(PR.sparkle, p.x, p.y, p.z, dx, dy, dz, 1.6, 12, s.b, s.a, 1, 1);
    } else {
      const r = it.u.uRip.value[it.rip];
      r.set(dx, dy, dz, ctx.T);
      it.rip = (it.rip + 1) & 3;
      P.emit(PR.hexShard, p.x, p.y, p.z, dx, dy, dz, 1.2, e.broken ? 4 : 5, s.b, s.a, 1, 0.8);
      P.emit(PR.spark, p.x, p.y, p.z, dx, dy, dz, 1.1, 10, s.b, s.a, 1, 1);
      P.emit(PR.flash, p.x, p.y, p.z, 0, 0, 0, 0, 1, s.b, s.a, 0.8, 1);
    }
    if (e.broken && !isMirror) {
      P.emit(PR.hexShard, c.x, c.y, c.z, 0, 0, 0, 0, 34, s.b, s.a, 1.2, 2.2);
      P.emit(PR.glow, c.x, c.y, c.z, 0, 0, 0, 0, 3, s.b, s.a, 5, 1);
      stamps.ring(c.x, c.y - 0.9, c.z, 2.6, 0.5, s.b, s.a, 0.3, 0);
      it.off = true;
      it.fade = Math.min(it.fade, 0.4);
    }
    if (e.targetId === ctx.localId()) ctx.fx.shake(e.broken ? 0.3 : 0.1);
  });

  return {
    /** Per-entity hook: ensure shells exist while the status is up. */
    entity(e) {
      if (e.alive === false) return;
      if (e.shieldTime > 0 && e.shieldHp > 0) dome.ensure(e.id);
      if (e.mirrorTime > 0) mirror.ensure(e.id);
    },
    update(dt) { dome.pool.update(dt); mirror.pool.update(dt); },
    clear() { dome.pool.clear(); mirror.pool.clear(); dome.byId.clear(); mirror.byId.clear(); },
    prewarm() {
      for (const k of [dome, mirror]) { const it = k.pool.items[0]; it.mesh.visible = true; it.mesh.position.set(0, -1000, 0); it.mesh.scale.setScalar(0.001); }
    },
    endPrewarm() { for (const k of [dome, mirror]) { const it = k.pool.items[0]; if (k.pool.active.indexOf(it) < 0) it.hide(); } },
    dispose() {
      offShield(); offHit();
      for (const k of [dome, mirror]) for (const it of k.pool.items) { scene.remove(it.mesh); it.mat.dispose(); }
    },
  };
}
