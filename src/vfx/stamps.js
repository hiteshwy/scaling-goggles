// Pooled ground/air "stamps" shared by many spells: shockwave rings, blast spheres, scorch decals,
// light pillars, miasma discs, meteor warning circles and heal sigils.
import { createPool } from './pool.js';

export function createStamps(ctx) {
  const { THREE, scene, mats } = ctx;
  const UP = new THREE.Vector3(0, 1, 0);
  const nrm = new THREE.Vector3();

  function discItem(mode, blending, hot) {
    const mat = mats.disc(mode, blending);
    const mesh = new THREE.Mesh(mats.geos.disc, mat);
    mesh.visible = false; mesh.frustumCulled = false; mesh.renderOrder = blending === 'normal' ? 4 : 12;
    scene.add(mesh);
    return {
      mesh, mat, u: mat.uniforms, age: 0, dur: 1, delay: 0, p: 0, follow: null, aux: 0, hot,
      hide() { mesh.visible = false; this.follow = null; },
    };
  }
  const ease = (p) => 1 - (1 - p) * (1 - p) * (1 - p);

  const rings = createPool(() => {
    const it = discItem(0, 'add');
    it.mx = 0; it.my = 0; it.mz = 0;
    it.tick = function (dt) {
      this.age += dt;
      if (this.age < this.delay) { this.mesh.visible = false; return true; }
      if (this.mx !== 0 || this.my !== 0 || this.mz !== 0) this.mesh.position.set(this.mesh.position.x + this.mx * dt, this.mesh.position.y + this.my * dt, this.mesh.position.z + this.mz * dt);
      const p = (this.age - this.delay) / this.dur;
      if (p >= 1) return false;
      this.mesh.visible = true;
      this.u.uProg.value = 0.04 + 0.96 * ease(p);
      this.u.uAlpha.value = (1 - p) * (1 - p);
      return true;
    };
    return it;
  }, 22);

  const scorches = createPool(() => {
    const it = discItem(1, 'normal');
    it.tick = function (dt) {
      this.age += dt;
      const p = this.age / this.dur;
      if (p >= 1) return false;
      this.u.uProg.value = Math.min(1, this.age / 2.2);
      this.u.uAlpha.value = 0.85 * (1 - Math.max(0, (p - 0.55) / 0.45));
      return true;
    };
    return it;
  }, 14);

  const miasmas = createPool(() => {
    const it = discItem(2, 'add');
    it.tick = function (dt) {
      this.age += dt;
      const p = this.age / this.dur;
      if (p >= 1) return false;
      this.u.uProg.value = Math.min(1, this.age / this.aux);
      this.u.uAlpha.value = Math.min(1, this.age * 4) * (1 - Math.max(0, (p - 0.5) / 0.5));
      return true;
    };
    return it;
  }, 5);

  const warnings = createPool(() => {
    const it = discItem(3, 'add');
    it.tick = function (dt) {
      this.age += dt;
      this.u.uProg.value = Math.min(1, this.age / this.dur);
      this.u.uAlpha.value = Math.min(1, this.age * 5);
      return true;
    };
    return it;
  }, 5);

  const sigils = createPool(() => {
    const it = discItem(4, 'add');
    it.tick = function (dt) {
      this.age += dt;
      const p = this.age / this.dur;
      if (p >= 1) return false;
      if (this.follow !== null && ctx.entityPos(this.follow, ctx.v1)) this.mesh.position.set(ctx.v1.x, ctx.v1.y + 0.04, ctx.v1.z);
      this.u.uAlpha.value = Math.min(1, this.age * 6) * (1 - Math.max(0, (p - 0.6) / 0.4));
      return true;
    };
    return it;
  }, 6);

  const blasts = createPool(() => {
    const mat = mats.orb(false);
    const mesh = new THREE.Mesh(mats.geos.orbLow, mat);
    mesh.visible = false; mesh.frustumCulled = false; mesh.renderOrder = 14;
    scene.add(mesh);
    return {
      mesh, mat, u: mat.uniforms, age: 0, dur: 0.6, r: 3,
      hide() { mesh.visible = false; },
      tick(dt) {
        this.age += dt;
        const p = this.age / this.dur;
        if (p >= 1) return false;
        mesh.scale.setScalar(this.r * (0.3 + 0.7 * ease(p)));
        this.u.uDissolve.value = p * 0.95;
        this.u.uAlpha.value = 1 - p * 0.6;
        this.u.uGain.value = this.gain * (1 - p * 0.5);
        return true;
      },
    };
  }, 6);

  const pillars = createPool(() => {
    const mat = mats.pillar();
    const mesh = new THREE.Mesh(mats.geos.pillar, mat);
    mesh.visible = false; mesh.frustumCulled = false; mesh.renderOrder = 13;
    scene.add(mesh);
    return {
      mesh, mat, u: mat.uniforms, age: 0, dur: 1, r: 1, h: 10,
      hide() { mesh.visible = false; },
      tick(dt) {
        this.age += dt;
        const p = this.age / this.dur;
        if (p >= 1) return false;
        const grow = Math.min(1, this.age / 0.18);
        mesh.scale.set(this.r * (1 + p * 0.25), this.h * (0.2 + 0.8 * grow), this.r * (1 + p * 0.25));
        this.u.uAlpha.value = Math.min(1, this.age * 10) * (1 - p) * (1 - p);
        return true;
      },
    };
  }, 6);

  function place(it, x, y, z, radius, nx, ny, nz) {
    it.mesh.position.set(x, y, z);
    it.mesh.scale.set(radius, radius, radius);
    if (nx === undefined || ny === 1 && nx === 0 && nz === 0) it.mesh.quaternion.identity();
    else { nrm.set(nx, ny, nz).normalize(); it.mesh.quaternion.setFromUnitVectors(UP, nrm); }
    it.mesh.visible = true;
  }

  const api = {
    ring(x, y, z, radius, dur, cA, cB, thick, delay, nx, ny, nz) {
      const it = rings.acquire();
      place(it, x, y + 0.05, z, radius, nx, ny, nz);
      it.age = 0; it.dur = dur; it.delay = delay || 0; it.mx = 0; it.my = 0; it.mz = 0;
      it.u.uColA.value.setRGB(cA.r * 3.4, cA.g * 3.4, cA.b * 3.4);
      it.u.uColB.value.setRGB(cB.r * 1.3, cB.g * 1.3, cB.b * 1.3);
      it.u.uThick.value = thick || 0.25;
      it.u.uProg.value = 0.04; it.u.uAlpha.value = 1;
      if (it.delay > 0) it.mesh.visible = false;
      return it;
    },
    blast(x, y, z, radius, dur, core, mid, edge, gain) {
      const it = blasts.acquire();
      it.mesh.position.set(x, y, z);
      it.mesh.scale.setScalar(radius * 0.3);
      it.mesh.visible = true;
      it.age = 0; it.dur = dur; it.r = radius; it.gain = gain || 2.4;
      it.u.uCore.value.setRGB(core.r, core.g, core.b);
      it.u.uMid.value.setRGB(mid.r, mid.g, mid.b);
      it.u.uEdge.value.setRGB(edge.r, edge.g, edge.b);
      it.u.uDisp.value = 0.7; it.u.uSpeed.value = 1.4; it.u.uSeed.value = Math.random() * 10;
      return it;
    },
    scorch(x, y, z, radius, hot, dark, dur) {
      const it = scorches.acquire();
      place(it, x, y + 0.03, z, radius);
      it.age = 0; it.dur = dur || 9;
      it.u.uColA.value.setRGB(hot.r * 2, hot.g * 2, hot.b * 2);
      it.u.uColB.value.setRGB(dark.r, dark.g, dark.b);
      it.u.uSeed.value = Math.random() * 40;
      it.u.uAlpha.value = 0.85; it.u.uProg.value = 0;
      return it;
    },
    pillar(x, y, z, radius, height, dur, cA, cB, gain, speed) {
      const it = pillars.acquire();
      it.mesh.position.set(x, y, z);
      it.mesh.visible = true;
      it.age = 0; it.dur = dur; it.r = radius; it.h = height;
      it.u.uColA.value.setRGB(cA.r, cA.g, cA.b);
      it.u.uColB.value.setRGB(cB.r, cB.g, cB.b);
      it.u.uGain.value = gain || 2.5; it.u.uSpeed.value = speed || 1.4;
      it.mesh.scale.set(radius, 0.01, radius);
      return it;
    },
    miasma(x, y, z, radius, expandDur, totalDur, cA, cB) {
      const it = miasmas.acquire();
      place(it, x, y + 0.06, z, radius);
      it.age = 0; it.dur = totalDur; it.aux = expandDur;
      it.u.uColA.value.setRGB(cA.r * 2, cA.g * 2, cA.b * 2);
      it.u.uColB.value.setRGB(cB.r * 0.9, cB.g * 0.9, cB.b * 0.9);
      it.u.uSeed.value = Math.random() * 20;
      return it;
    },
    /** Meteor warning circle; the caller releases it with releaseWarning(). */
    warning(x, y, z, radius, delay, cA, cB) {
      const it = warnings.acquire();
      place(it, x, y + 0.07, z, radius);
      it.age = 0; it.dur = Math.max(0.1, delay);
      it.u.uColA.value.setRGB(cA.r * 2.2, cA.g * 2.2, cA.b * 2.2);
      it.u.uColB.value.setRGB(cB.r, cB.g, cB.b);
      return it;
    },
    releaseWarning(it) { warnings.release(it); },
    sigil(x, y, z, radius, dur, cA, cB, followId) {
      const it = sigils.acquire();
      place(it, x, y + 0.05, z, radius);
      it.age = 0; it.dur = dur; it.follow = followId === undefined ? null : followId;
      it.u.uColA.value.setRGB(cA.r * 1.8, cA.g * 1.8, cA.b * 1.8);
      it.u.uColB.value.setRGB(cB.r, cB.g, cB.b);
      return it;
    },
    update(dt) {
      rings.update(dt); scorches.update(dt); miasmas.update(dt); warnings.update(dt);
      sigils.update(dt); blasts.update(dt); pillars.update(dt);
    },
    clear() {
      rings.clear(); scorches.clear(); miasmas.clear(); warnings.clear(); sigils.clear(); blasts.clear(); pillars.clear();
    },
    prewarm() {
      const all = [rings, scorches, miasmas, warnings, sigils, blasts, pillars];
      for (let k = 0; k < all.length; k++) {
        const it = all[k].items[0];
        it.mesh.visible = true; it.mesh.position.set(0, -1000, 0); it.mesh.scale.setScalar(0.001);
      }
    },
    endPrewarm() {
      const all = [rings, scorches, miasmas, warnings, sigils, blasts, pillars];
      for (let k = 0; k < all.length; k++) {
        const it = all[k].items[0];
        if (all[k].active.indexOf(it) < 0) it.hide();
      }
    },
    dispose() {
      const all = [rings, scorches, miasmas, warnings, sigils, blasts, pillars];
      for (let k = 0; k < all.length; k++) {
        for (const it of all[k].items) { scene.remove(it.mesh); it.mat.dispose(); }
      }
    },
  };
  return api;
}
