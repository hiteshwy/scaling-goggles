// Training dummies: straw-and-burlap target dummy on a post, a wheeled variant, a shielded variant and a crystal turret totem.
// Front of every dummy faces +z (toward the default training spawn at z = +11); the painted target is on both sides.
import * as THREE from 'three';
import { PALETTE as P } from '../shared/constants.js';
import {
  C, TAU, rng, fbm, smooth, clamp, lathe, taper, limb, sphere, rbox, tube, blob, crystal, xf, paint, vcol, merge, bend, bakeLight,
  jitter,
} from './geo.js';
import { stonePaint } from './look.js';

const BURLAP = '#c9a56a';
const STRAW = '#ecc968';

function wood(g, dark = 0.35) {
  return paint(g, (x, y, z, nx, ny, nz, o) => {
    const grain = fbm(x * 18, y * 4, z * 18, 2);
    o.copy(C(P.wood)).lerp(C(P.woodDark), dark * (0.4 + grain));
    o.multiplyScalar(0.85 + 0.25 * Math.max(0, ny) + 0.1 * grain);
  });
}

const _Y = new THREE.Vector3(0, 1, 0);
function strawTuft(x, y, z, dir, seed, n = 9, len = 0.17) {
  const rnd = rng(seed);
  const out = [];
  const v = new THREE.Vector3();
  const q = new THREE.Quaternion();
  for (let i = 0; i < n; i++) {
    const c = taper(0.012, 0.002, len * (0.7 + rnd() * 0.6), 4, 1);
    v.set(dir[0] + (rnd() - 0.5) * 1.3, dir[1] + (rnd() - 0.5) * 1.3, dir[2] + (rnd() - 0.5) * 1.3).normalize();
    q.setFromUnitVectors(_Y, v);
    c.applyQuaternion(q);
    xf(c, { x: x + (rnd() - 0.5) * 0.03, y: y + (rnd() - 0.5) * 0.03, z: z + (rnd() - 0.5) * 0.03 });
    paint(c, (px, py, pz, nx, ny, nz, o) => { o.copy(C(STRAW)).multiplyScalar(0.75 + 0.4 * rnd()); });
    out.push(c);
  }
  return out;
}

function target(zSign, y, r = 0.21) {
  const parts = [];
  const rings = [[r, '#f4ead0'], [r * 0.78, '#d8503f'], [r * 0.55, '#f4ead0'], [r * 0.33, '#d8503f'], [r * 0.14, P.gold]];
  const rim = taper(r * 1.12, r * 1.12, 0.03, 20, 1);
  rim.rotateX(Math.PI / 2);
  xf(rim, { y, z: zSign * 0.272 });
  wood(rim, 0.6);
  parts.push(rim);
  rings.forEach(([rr, col], i) => {
    const d = taper(rr, rr, 0.01, 20, 1);
    d.rotateX(Math.PI / 2);
    xf(d, { y, z: zSign * (0.288 + i * 0.004) });
    vcol(d, C(col));
    parts.push(d);
  });
  return parts;
}

function body(kind) {
  const toon = [], glow = [], up = [], upGlow = [];
  const moving = kind === 'moving';
  const baseY = moving ? 0.34 : 0.1;
  const lift = baseY - 0.1;

  // Base: wooden plinth (static), cart (moving), stone totem plinth (turret) and mossy rocks.
  if (kind === 'turret') {
    const plinth = rbox(0.9, 0.34, 0.9, 0.07);
    xf(plinth, { y: 0.17 });
    stonePaint(plinth, { seed: 4, y0: 0, moss: 0.7, warm: 0.4 });
    toon.push(plinth);
  } else if (moving) {
    const deck = rbox(1.0, 0.1, 0.8, 0.03);
    xf(deck, { y: 0.3 });
    wood(deck, 0.5);
    toon.push(deck);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const w = lathe([[0, -0.03], [0.2, -0.03], [0.22, 0], [0.22, 0.02], [0.2, 0.05], [0, 0.05]], 14);
      w.rotateZ(Math.PI / 2);
      xf(w, { x: sx * 0.52, y: 0.2, z: sz * 0.28 });
      wood(w, 0.55);
      toon.push(w);
      const hub = sphere(0.055, 6, 5);
      xf(hub, { x: sx * 0.56, y: 0.2, z: sz * 0.28 });
      vcol(hub, C(P.stoneDark));
      toon.push(hub);
    }
    for (const sz of [-1, 1]) {
      const ax = taper(0.025, 0.025, 1.2, 6, 1);
      ax.rotateZ(Math.PI / 2);
      xf(ax, { x: 0.6, y: 0.2, z: sz * 0.28 });
      vcol(ax, C(P.woodDark));
      toon.push(ax);
    }
    const tow = tube([new THREE.Vector3(0, 0.3, 0.38), new THREE.Vector3(0, 0.28, 0.65), new THREE.Vector3(0, 0.45, 0.85)], 0.025, 5, 8, true);
    wood(tow, 0.4);
    toon.push(tow);
  } else {
    const plank = taper(0.46, 0.4, 0.1, 10, 1);
    wood(plank, 0.5);
    toon.push(plank);
    const mound = blob(0.5, 3, { detail: 1, squash: 0.28, amp: 0.15 });
    xf(mound, { y: 0.06 });
    paint(mound, (x, y, z, nx, ny, nz, o) => { o.copy(C(P.dirt)).lerp(C(P.grass), smooth(0.02, 0.14, y) * 0.8); });
    toon.push(mound);
  }

  if (kind !== 'turret') {
    // Post, crossbar.
    const post = taper(0.075, 0.062, 1.55 + lift - baseY, 8, 3);
    xf(post, { y: baseY });
    jitter(post, 0.005, 6, 1);
    wood(post, 0.45);
    toon.push(post);
    const bar = taper(0.05, 0.05, 1.25, 7, 1);
    bar.rotateZ(Math.PI / 2);
    xf(bar, { x: 0.625, y: 1.26 });
    wood(bar, 0.5);
    up.push(bar);
    // Burlap torso, rope bands, front stitching.
    const torso = lathe([[0.0, 0.74], [0.18, 0.75], [0.26, 0.88], [0.29, 1.08], [0.265, 1.28], [0.17, 1.4], [0.09, 1.44], [0.0, 1.45]], 18);
    const p = torso.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const lump = 1 + 0.06 * (fbm(p.getX(i) * 6, p.getY(i) * 6, p.getZ(i) * 6, 2) - 0.5);
      p.setX(i, p.getX(i) * lump); p.setZ(i, p.getZ(i) * lump);
    }
    torso.computeVertexNormals();
    paint(torso, (x, y, z, nx, ny, nz, o) => {
      const weave = 0.88 + 0.12 * Math.sin(x * 90) * Math.sin(y * 90);
      o.copy(C(BURLAP)).multiplyScalar(weave * (0.7 + 0.4 * smooth(0.75, 1.3, y)));
      if (Math.abs(x) < 0.012 && z > 0 && y > 0.8 && y < 1.35) o.multiplyScalar(0.55); // stitched seam
      if (y > 0.95 && y < 1.2 && x > 0.12 && z < 0.2 && z > -0.2) o.lerp(C('#8a6a96'), 0.7); // patch
    });
    up.push(torso);
    for (const [yy, rr] of [[0.88, 0.275], [1.3, 0.25]]) {
      const rope = lathe([[rr - 0.008, yy], [rr + 0.015, yy + 0.008], [rr + 0.015, yy + 0.04], [rr - 0.008, yy + 0.048]], 16);
      paint(rope, (x, y, z, nx, ny, nz, o) => { o.copy(C('#8a6a3c')).multiplyScalar(0.75 + 0.4 * Math.sin(Math.atan2(z, x) * 26)); });
      up.push(rope);
    }
    // Sleeve arms and straw.
    for (const sx of [-1, 1]) {
      const arm = limb(0.075, 0.062, 0.34, 8);
      arm.rotateZ(-sx * Math.PI / 2);
      xf(arm, { x: sx * 0.2, y: 1.26 });
      paint(arm, (x, y, z, nx, ny, nz, o) => { o.copy(C(BURLAP)).multiplyScalar(0.75 + 0.3 * ny); });
      up.push(arm);
      up.push(...strawTuft(sx * 0.6, 1.26, 0, [sx, 0, 0], 20 + sx));
    }
    up.push(...strawTuft(0, 1.42, 0, [0, 1, 0], 33, 11, 0.12));
    // Pumpkin head with carved glowing face + tiny wizard hat.
    const headY = 1.64 + (moving ? 0 : 0);
    const pump = lathe([[0, -0.15], [0.12, -0.13], [0.19, -0.06], [0.22, 0.04], [0.19, 0.13], [0.1, 0.17], [0.03, 0.15], [0, 0.13]], 24);
    const pp = pump.attributes.position;
    for (let i = 0; i < pp.count; i++) {
      const k = 1 + 0.07 * Math.cos(Math.atan2(pp.getZ(i), pp.getX(i)) * 8);
      pp.setX(i, pp.getX(i) * k); pp.setZ(i, pp.getZ(i) * k);
    }
    pump.computeVertexNormals();
    paint(pump, (x, y, z, nx, ny, nz, o) => {
      const lobe = 0.5 + 0.5 * Math.cos(Math.atan2(z, x) * 8);
      o.copy(C('#f08a3a')).multiplyScalar(0.7 + 0.35 * lobe).lerp(C('#c85a2a'), smooth(0.1, -0.15, y) * 0.5);
    });
    xf(pump, { y: headY });
    up.push(pump);
    const stem = taper(0.03, 0.02, 0.09, 6, 1);
    xf(stem, { y: headY + 0.15, rz: 0.2 });
    vcol(stem, C('#5a7a3a'));
    up.push(stem);
    const hat = lathe([[0.0, 0], [0.22, 0.0], [0.26, 0.02], [0.2, 0.05], [0.13, 0.08], [0.1, 0.2], [0.06, 0.32], [0.0, 0.4]], 14);
    bend(hat, 0.1, 0.5, 1.2);
    paint(hat, (x, y, z, nx, ny, nz, o) => {
      o.copy(C(P.violet)).multiplyScalar(0.75 + 0.5 * smooth(0, 0.4, y));
      if (y > 0.04 && y < 0.1 && Math.hypot(x, z) < 0.16) o.copy(C(P.gold));
    });
    xf(hat, { y: headY + 0.16, rx: -0.12, rz: 0.1, z: -0.01 });
    up.push(hat);
    // Glowing carved face (front +z).
    for (const sx of [-1, 1]) {
      const eye = new THREE.ConeGeometry(0.035, 0.05, 3);
      xf(eye, { x: sx * 0.08, y: headY + 0.03, z: 0.222, rx: Math.PI / 2, rz: 0 });
      eye.rotateZ(0);
      vcol(eye, new THREE.Color(2.6, 1.2, 0.25));
      upGlow.push(eye);
    }
    const mouth = lathe([[0.0, 0], [0.04, 0.0], [0.045, 0.01], [0.0, 0.012]], 3);
    xf(mouth, { rx: Math.PI / 2, sx: 1.9, sz: 0.6, y: headY - 0.07, z: 0.222 });
    vcol(mouth, new THREE.Color(2.6, 1.2, 0.25));
    upGlow.push(mouth);
    // Bullseye on both sides of the torso.
    up.push(...target(1, 1.06), ...target(-1, 1.06));
  }

  if (kind === 'shield') {
    const sy = 1.04 + lift, sz = 0.46;
    const disc = lathe([[0.0, 0.02], [0.36, 0.0], [0.44, -0.02], [0.45, 0.03], [0.4, 0.04], [0.1, 0.07], [0.0, 0.11]], 22);
    disc.rotateX(Math.PI / 2);
    paint(disc, (x, y, z, nx, ny, nz, o) => {
      const plank = Math.floor((x + 0.5) / 0.14);
      o.copy(C(P.wood)).lerp(C(P.woodDark), 0.2 + 0.25 * ((plank & 1) ? 1 : 0)).multiplyScalar(0.85 + 0.2 * fbm(x * 12, y * 12, z * 12, 2));
      if (Math.abs(x) % 0.14 < 0.006) o.multiplyScalar(0.55);
    });
    xf(disc, { y: sy, z: sz });
    toon.push(disc);
    const rim = lathe([[0.405, -0.02], [0.455, -0.02], [0.465, 0.0], [0.465, 0.05], [0.4, 0.055]], 24);
    rim.rotateX(Math.PI / 2);
    vcol(rim, C('#6a6488'));
    bakeLight(rim, 0.3, 0.8, 0.5, 0.35);
    xf(rim, { y: sy, z: sz });
    toon.push(rim);
    const boss = sphere(0.085, 10, 6);
    xf(boss, { y: sy, z: sz + 0.1, sz: 0.55 });
    vcol(boss, C(P.gold));
    toon.push(boss);
    // Glowing rune ring on the face.
    const ring = lathe([[0.2, 0.0], [0.215, 0.006], [0.23, 0.0], [0.215, -0.004]], 28);
    ring.rotateX(Math.PI / 2);
    vcol(ring, new THREE.Color(0.9, 2.2, 2.6));
    xf(ring, { y: sy, z: sz + 0.1 });
    glow.push(ring);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU;
      const st = rbox(0.018, 0.1, 0.01, 0.004);
      xf(st, { x: Math.cos(a) * 0.3, y: sy + Math.sin(a) * 0.3, z: sz + 0.1, rz: a + Math.PI / 2 });
      vcol(st, new THREE.Color(0.9, 2.2, 2.6));
      glow.push(st);
    }
    const br = limb(0.025, 0.025, 0.33, 6);
    br.rotateZ(Math.PI / 2);
    xf(br, { x: -0.1, y: 1.2 + lift, z: 0.3 });
    wood(br, 0.5);
    toon.push(br);
  }

  if (kind === 'turret') {
    const col = lathe([[0.0, 0.3], [0.34, 0.32], [0.3, 0.5], [0.27, 0.9], [0.3, 1.0], [0.38, 1.06], [0.36, 1.18], [0.28, 1.24], [0.0, 1.26]], 12);
    jitter(col, 0.012, 3, 2);
    stonePaint(col, { seed: 12, y0: 0, moss: 0.55, warm: 0.5 });
    toon.push(col);
    // Carved gold bands + side cannon prongs pointing forward.
    for (const yy of [0.52, 0.95]) {
      const b = lathe([[0.285, yy], [0.31, yy + 0.01], [0.31, yy + 0.05], [0.285, yy + 0.06]], 12);
      vcol(b, C(P.gold));
      toon.push(b);
    }
    for (const sx of [-1, 1]) {
      const prong = taper(0.07, 0.035, 0.42, 6, 1);
      prong.rotateX(Math.PI / 2);
      xf(prong, { x: sx * 0.3, y: 0.78, z: 0.0, ry: sx * 0.35 });
      stonePaint(prong, { seed: 8, y0: 0, moss: 0.2, tone: 1.1 });
      toon.push(prong);
      const tip = sphere(0.045, 6, 5);
      xf(tip, { x: sx * (0.3 + Math.sin(0.35) * 0.42), y: 0.78, z: Math.cos(0.35) * 0.42 });
      vcol(tip, new THREE.Color(2.4, 0.9, 2.2));
      glow.push(tip);
    }
    // Carved face with glowing eyes.
    for (const sx of [-1, 1]) {
      const e = sphere(1, 6, 5);
      xf(e, { sx: 0.045, sy: 0.03, sz: 0.02, x: sx * 0.1, y: 0.82, z: 0.285, rz: sx * -0.3 });
      vcol(e, new THREE.Color(2.4, 0.9, 2.2));
      glow.push(e);
    }
    const mo = rbox(0.14, 0.03, 0.02, 0.008);
    xf(mo, { y: 0.7, z: 0.29 });
    vcol(mo, new THREE.Color(2.4, 0.9, 2.2));
    glow.push(mo);
    // Floating gold ring cage beneath the crystal.
    for (let i = 0; i < 2; i++) {
      const rr = new THREE.TorusGeometry(0.24 - i * 0.04, 0.014, 5, 24);
      rr.rotateX(Math.PI / 2 + i * 0.5);
      xf(rr, { y: 1.5 });
      vcol(rr, C(P.gold));
      toon.push(rr);
    }
  }

  for (const g of up) { g.translate(0, lift, 0); toon.push(g); }
  for (const g of upGlow) { g.translate(0, lift, 0); glow.push(g); }
  return { toon: merge(toon), glow: glow.length ? merge(glow) : null };
}

function turretCrystal() {
  const c = crystal(0.12, 0.42, 6, 5);
  xf(c, { y: -0.12 });
  vcol(c, new THREE.Color(1, 1, 1));
  paint(c, (x, y, z, nx, ny, nz, o) => { o.copy(C(P.crystalPink)).lerp(C('#b48aff'), smooth(-0.1, 0.3, y)).multiplyScalar(1.6 + 0.9 * smooth(-0.1, 0.3, y)); });
  bakeLight(c, 0.4, 0.8, 0.4, 0.45);
  return merge([c]);
}

export function createDummyFactory(kit) {
  const cache = new Map();
  const geos = [];
  const toonMat = kit.toon({ rimStrength: 0.28 });
  const glowMat = kit.glowVC();
  const crystalMat = kit.glowVC();
  let crystalGeo = null;

  function parts(kind) {
    let p = cache.get(kind);
    if (!p) {
      p = body(kind);
      geos.push(p.toon);
      if (p.glow) geos.push(p.glow);
      cache.set(kind, p);
    }
    return p;
  }

  function build(kind = 'static') {
    const k = ['static', 'moving', 'shield', 'turret'].includes(kind) ? kind : 'static';
    const p = parts(k);
    const group = new THREE.Group();
    group.name = 'dummy-' + k;
    const pivot = new THREE.Group();
    group.add(pivot);
    const mesh = new THREE.Mesh(p.toon, toonMat);
    mesh.castShadow = true;
    pivot.add(mesh);
    let glowMesh = null;
    if (p.glow) { glowMesh = new THREE.Mesh(p.glow, glowMat); pivot.add(glowMesh); }
    let crystalMesh = null;
    if (k === 'turret') {
      if (!crystalGeo) { crystalGeo = turretCrystal(); geos.push(crystalGeo); }
      crystalMesh = new THREE.Mesh(crystalGeo, crystalMat);
      crystalMesh.position.y = 1.78;
      pivot.add(crystalMesh);
    }
    const st = { ax: 0, az: 0, vx: 0, vz: 0, dead: 0, target: 0, phase: Math.random() * 6 };
    const api = {
      group,
      update(dt, time) {
        dt = dt > 0 ? Math.min(dt, 0.1) : 0;
        st.vx += (-130 * st.ax - 5.5 * st.vx) * dt;
        st.vz += (-130 * st.az - 5.5 * st.vz) * dt;
        st.ax += st.vx * dt;
        st.az += st.vz * dt;
        st.dead += (st.target - st.dead) * (1 - Math.exp(-dt * 6));
        const d = st.dead;
        pivot.rotation.set(st.ax * (1 - d) - d * (k === 'turret' ? 0.18 : 1.4), 0, st.az * (1 - d) + d * 0.1);
        pivot.position.y = -d * (k === 'turret' ? 0.25 : 0.04);
        if (crystalMesh) {
          crystalMesh.position.y = 1.78 + Math.sin(time * 2 + st.phase) * 0.06;
          crystalMesh.rotation.y = time * 0.9 + st.phase;
          crystalMesh.visible = d < 0.5;
        }
        if (glowMesh) glowMesh.visible = d < 0.4;
      },
      playHit() {
        st.vx += (Math.random() - 0.5) * 3.2 - 1.4;
        st.vz += (Math.random() - 0.5) * 3.2;
      },
      setDead(b) { st.target = b ? 1 : 0; if (!b) { st.ax = st.az = st.vx = st.vz = 0; } },
      dispose() { group.removeFromParent(); },
    };
    return api;
  }

  return {
    build,
    dispose() {
      for (const g of geos) g.dispose();
      geos.length = 0;
      cache.clear();
    },
  };
}
