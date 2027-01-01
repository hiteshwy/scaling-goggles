// Enemy wizard: flowing robe with a flared hem, floppy hat, glowing eyes, bell sleeves and a crystal staff.
// 6 draw calls at LOD0 (robe, fixed trims/face, eyes, right sleeve, staff+fist, crystal). All geometry and the
// fixed/eye materials are shared; each wizard owns only a tint material and a crystal material.
import * as THREE from 'three';
import { PALETTE as P } from '../shared/constants.js';
import {
  C, TAU, rng, fbm, smooth, clamp, lathe, taper, limb, sphere, rbox, tube, crystal, xf, paint, vcol, merge, bend, bakeLight,
  jitter,
} from './geo.js';

const S = 0.9; // overall scale so the hat tip lands near 1.9 m
const HAT_Y = 1.62;

function robeGeo(seg) {
  const prof = [[0.0, 0.3], [0.3, 0.14], [0.5, 0.1], [0.53, 0.14], [0.49, 0.3], [0.43, 0.55], [0.35, 0.8], [0.28, 1.0], [0.28, 1.15],
    [0.3, 1.3], [0.27, 1.42], [0.19, 1.5], [0.14, 1.54], [0.0, 1.54]];
  const g = lathe(prof, seg);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const a = Math.atan2(x, z);
    const fold = 1 + (0.055 * Math.sin(a * 7 + y * 2.0) + 0.03 * Math.sin(a * 11)) * (1 - smooth(0.2, 0.95, y));
    p.setXYZ(i, x * fold, y, z * fold * (z > 0 ? 1.04 : 1));
  }
  g.computeVertexNormals();
  paint(g, (x, y, z, nx, ny, nz, o) => {
    const k = 0.62 + 0.48 * smooth(0.1, 1.5, y);
    const trim = smooth(0.2, 0.17, y) + smooth(0.145, 0.12, y) * 0; // hem band
    o.setScalar(k * (0.9 + 0.2 * fbm(x * 5, y * 5, z * 5, 2)));
    if (y < 0.24 && y > 0.12) o.multiplyScalar(1.28);
    if (z < -0.2 && Math.abs(x) < 0.02 && y < 1.3) o.multiplyScalar(0.55); // front seam
    o.multiplyScalar(1 - 0.3 * Math.max(0, -ny) + 0.05 * trim);
  });
  return g;
}

function capeGeo(seg) {
  const prof = [[0.2, 1.52], [0.34, 1.47], [0.43, 1.32], [0.52, 1.0], [0.6, 0.62], [0.64, 0.34]];
  const arc = Math.PI * 0.95;
  const g = new THREE.LatheGeometry(prof.map((q) => new THREE.Vector2(q[0], q[1])), Math.max(6, Math.round(seg * 0.6)), -arc / 2, arc);
  g.computeVertexNormals();
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const w = 1 + 0.05 * Math.sin(Math.atan2(x, z) * 9) * (1 - smooth(0.4, 1.4, y));
    p.setXYZ(i, x * w, y, z * w);
  }
  g.computeVertexNormals();
  paint(g, (x, y, z, nx, ny, nz, o) => { o.setScalar(0.5 + 0.35 * smooth(0.3, 1.5, y)); });
  return g;
}

function hatGeo(seg) {
  const prof = [[0.0, -0.02], [0.19, -0.02], [0.28, -0.03], [0.33, 0.0], [0.34, 0.03], [0.3, 0.045], [0.23, 0.05], [0.19, 0.07], [0.175, 0.2],
    [0.14, 0.34], [0.1, 0.46], [0.06, 0.55], [0.03, 0.62], [0.0, 0.66]];
  const g = lathe(prof, seg);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const r = Math.hypot(x, z), a = Math.atan2(z, x);
    const edge = smooth(0.22, 0.34, r) * (y < 0.1 ? 1 : 0);
    p.setY(i, y + edge * (0.05 * Math.sin(a * 3 + 0.5) + 0.025 * Math.sin(a * 5)) );
  }
  bend(g, 0.2, 0.55, 1.5);
  paint(g, (x, y, z, nx, ny, nz, o) => {
    const r = Math.hypot(x, z);
    o.setScalar(0.78 + 0.38 * smooth(0.0, 0.5, y) * (y > 0.08 ? 1 : 0));
    if (y < 0.06 && ny < -0.3) o.setScalar(0.42);
    if (y > 0.07 && y < 0.13 && r < 0.2) o.multiplyScalar(1.45); // band
    o.multiplyScalar(0.92 + 0.14 * fbm(x * 9, y * 9, z * 9, 2));
  });
  xf(g, { y: HAT_Y + 0.03, rx: 0.2, z: 0.02 });
  return g;
}

/** Bell sleeve hanging along -Y from the shoulder pivot (0,0,0). */
function sleeveGeo(seg, o = {}) {
  const prof = [[0.075, 0.04], [0.082, -0.05], [0.09, -0.16], [0.105, -0.28], [0.13, -0.4], [0.145, -0.48], [0.14, -0.5], [0.1, -0.47], [0.0, -0.44]];
  const g = lathe(prof, seg);
  paint(g, (x, y, z, nx, ny, nz, c) => {
    c.setScalar(0.75 + 0.35 * smooth(-0.5, 0.0, y));
    if (y < -0.46 && y > -0.5) c.setScalar(1.35);
  });
  return g;
}

function skinPaint(g, dark = 1) {
  return paint(g, (x, y, z, nx, ny, nz, o) => {
    o.copy(C(P.skin)).multiplyScalar(dark * (0.85 + 0.2 * Math.max(0, ny)));
  });
}

function fixedBodyGeo(seg) {
  const parts = [];
  // Face: shadowed under the hat brim.
  const head = sphere(1, 14, 10);
  xf(head, { sx: 0.125, sy: 0.15, sz: 0.125, y: 1.55, z: -0.015 });
  paint(head, (x, y, z, nx, ny, nz, o) => {
    o.copy(C(P.skin)).multiplyScalar(0.55 + 0.4 * smooth(1.5, 1.38, y)).lerp(C('#3a2a5a'), 0.35 * smooth(1.55, 1.7, y));
    if (z > -0.01) o.multiplyScalar(0.5);
  });
  parts.push(head);
  const nose = taper(0.022, 0.005, 0.07, 6, 1);
  xf(nose, { rx: -Math.PI / 2 - 0.2, y: 1.545, z: -0.1, s: 1 });
  skinPaint(nose, 0.85);
  parts.push(nose);
  // Beard.
  const beard = lathe([[0.0, 1.2], [0.03, 1.26], [0.07, 1.34], [0.1, 1.43], [0.11, 1.5], [0.0, 1.5]], 10);
  {
    const bp = beard.attributes.position;
    for (let i = 0; i < bp.count; i++) bp.setZ(i, bp.getZ(i) * 0.8 - 0.1 - 0.8 * Math.max(0, 1.5 - bp.getY(i)));
    beard.computeVertexNormals();
  }
  paint(beard, (x, y, z, nx, ny, nz, o) => { o.copy(C('#efe6d0')).multiplyScalar(0.6 + 0.5 * smooth(1.15, 1.5, y)); });
  parts.push(beard);
  // Collar ring, belt and buckle.
  const collar = lathe([[0.19, 1.43], [0.235, 1.44], [0.24, 1.48], [0.2, 1.52]], seg);
  vcol(collar, C(P.gold));
  parts.push(collar);
  const belt = lathe([[0.275, 0.94], [0.3, 0.955], [0.3, 1.03], [0.275, 1.045]], seg);
  paint(belt, (x, y, z, nx, ny, nz, o) => { o.copy(C(P.wood)).lerp(C(P.woodDark), 0.5); });
  parts.push(belt);
  const buckle = rbox(0.1, 0.1, 0.03, 0.012);
  xf(buckle, { y: 0.995, z: -0.305 });
  vcol(buckle, C(P.gold));
  parts.push(buckle);
  const hatBuckle = rbox(0.06, 0.06, 0.02, 0.01);
  xf(hatBuckle, { y: HAT_Y + 0.1, z: -0.205, rx: -0.1 });
  vcol(hatBuckle, C(P.gold));
  parts.push(hatBuckle);
  // Left arm: bell sleeve is tinted (in robe mesh); hand peeks out holding the sleeve-front.
  const lh = sphere(1, 10, 8);
  xf(lh, { sx: 0.05, sy: 0.05, sz: 0.06, x: -0.2, y: 1.03, z: -0.42 });
  skinPaint(lh, 1);
  parts.push(lh);
  for (const p of parts) bakeLight(p, 0.3, 0.8, 0.4, 0.25);
  return merge(parts);
}

function eyesGeo() {
  const parts = [];
  for (const sx of [-1, 1]) {
    const e = sphere(1, 8, 6);
    xf(e, { sx: 0.026, sy: 0.02, sz: 0.012, x: sx * 0.05, y: 1.565, z: -0.132, rz: sx * -0.18 });
    vcol(e, new THREE.Color(2.4, 1.9, 0.7));
    parts.push(e);
  }
  return merge(parts);
}

/** Hand + staff, built around the hand origin (hand at y=0, staff shaft along +Y, crystal near y=+0.98). */
function staffGeo() {
  const parts = [];
  const shaft = tube([new THREE.Vector3(0, -0.62, 0), new THREE.Vector3(0.008, -0.2, 0.004), new THREE.Vector3(-0.005, 0.4, 0), new THREE.Vector3(0, 0.78, 0)],
    (t) => 0.026 - 0.006 * t, 7, 14, true);
  paint(shaft, (x, y, z, nx, ny, nz, o) => { o.copy(C(P.wood)).lerp(C(P.woodDark), 0.3 + 0.4 * fbm(x * 20, y * 5, z * 20, 2)); });
  parts.push(shaft);
  for (const [y, r] of [[0.3, 0.036], [-0.28, 0.032]]) {
    const ring = lathe([[0.024, y], [r, y + 0.01], [r, y + 0.04], [0.024, y + 0.05]], 8);
    vcol(ring, C(P.gold));
    parts.push(ring);
  }
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * TAU + 0.5, ca = Math.cos(a), sa = Math.sin(a);
    const pr = tube([new THREE.Vector3(ca * 0.012, 0.74, sa * 0.012), new THREE.Vector3(ca * 0.055, 0.82, sa * 0.055),
      new THREE.Vector3(ca * 0.06, 0.95, sa * 0.06), new THREE.Vector3(ca * 0.03, 1.06, sa * 0.03)], (t) => 0.016 * (1 - t * 0.7) + 0.003, 5, 8, true);
    paint(pr, (x, y, z, nx, ny, nz, o) => { o.copy(C(P.woodDark)).lerp(C(P.gold), smooth(0.9, 1.06, y) * 0.8); });
    parts.push(pr);
  }
  const fist = sphere(1, 8, 6);
  xf(fist, { sx: 0.06, sy: 0.055, sz: 0.06, y: 0.0 });
  skinPaint(fist, 1);
  parts.push(fist);
  for (let i = 0; i < 4; i++) {
    const k = limb(0.014, 0.012, 0.03, 6);
    xf(k, { rz: Math.PI / 2, x: -0.03, y: 0.04 - i * 0.026, z: -0.03 });
    skinPaint(k, 0.95);
    parts.push(k);
  }
  for (const p of parts) bakeLight(p, 0.3, 0.8, 0.4, 0.2);
  return merge(parts);
}

function crystalGeoW() {
  const c = crystal(0.058, 0.2, 6, 2);
  xf(c, { y: 0.84 });
  paint(c, (x, y, z, nx, ny, nz, o) => {
    const core = 1 - smooth(0, 0.04, Math.hypot(x, z));
    o.setScalar(0.75 + 0.4 * Math.max(0, ny) + 0.5 * core);
  });
  bakeLight(c, 0.4, 0.7, 0.5, 0.5);
  return merge([c]);
}

export function createWizardFactory(kit) {
  const geos = [];
  const keep = (g) => { geos.push(g); return g; };
  const G = {
    robe: [keep(merge([robeGeo(26), capeGeo(26), hatGeo(20), (() => { const s = sleeveGeo(12); xf(s, { x: -0.27, y: 1.4, z: -0.02, rx: 0.5, rz: -0.12 }); return s; })()])),
      keep(merge([robeGeo(12), capeGeo(12), hatGeo(10), (() => { const s = sleeveGeo(6); xf(s, { x: -0.27, y: 1.4, z: -0.02, rx: 0.5, rz: -0.12 }); return s; })()]))],
    fixed: keep(fixedBodyGeo(20)),
    eyes: keep(eyesGeo()),
    sleeveR: keep(merge([sleeveGeo(12)])),
    staff: keep(staffGeo()),
    crystal: keep(crystalGeoW()),
  };
  const fixedMat = kit.toon({ rimStrength: 0.5 });
  const eyesMat = kit.glowVC();

  function build({ color = '#3f5bd8', accent = '#7fe7ff' } = {}) {
    const group = new THREE.Group();
    group.name = 'wizard';
    group.scale.setScalar(S);
    const tint = kit.clothToon({ sway: 0.22, swayFrom: 1.0, swayTo: 0.1, rimStrength: 0.62, rimPower: 2.0, rimColor: '#ffc98f' }, {});
    tint.color.set(color);
    const crystalMat = kit.glowVC();
    const accentCol = new THREE.Color(accent);
    const baseCol = accentCol.clone();
    const castFlash = new THREE.Color('#ffffff');

    const bodyPivot = new THREE.Group();
    bodyPivot.position.y = 0.9;
    const body = new THREE.Group();
    body.position.y = -0.9;
    bodyPivot.add(body);
    group.add(bodyPivot);

    const robe = new THREE.Mesh(G.robe[0], tint);
    const fixed = new THREE.Mesh(G.fixed, fixedMat);
    const eyes = new THREE.Mesh(G.eyes, eyesMat);
    robe.castShadow = true;
    body.add(robe, fixed, eyes);

    const armR = new THREE.Group();
    armR.position.set(0.27, 1.4, -0.02);
    const sleeveR = new THREE.Mesh(G.sleeveR, tint);
    sleeveR.castShadow = true;
    armR.add(sleeveR);
    const hand = new THREE.Group();
    hand.position.set(0, -0.5, 0);
    armR.add(hand);
    const staff = new THREE.Mesh(G.staff, fixedMat);
    const crystalMesh = new THREE.Mesh(G.crystal, crystalMat);
    hand.add(staff, crystalMesh);
    const staffTip = new THREE.Object3D();
    staffTip.position.set(0, 0.94, 0);
    hand.add(staffTip);
    body.add(armR);
    for (const m of [robe, fixed, eyes, sleeveR, staff, crystalMesh]) m.frustumCulled = true;
    crystalMesh.castShadow = false;
    staff.castShadow = true;

    const st = {
      phase: Math.random() * 6.28, hit: 0, dead: 0, deadTarget: 0, flash: 0, lastCast: 99, lod: 0, walk: 0, drawW: 0,
    };
    crystalMat.color.copy(baseCol).multiplyScalar(2.0);

    const api = {
      group, staffTip, headHeight: 1.72,
      update(dt, time, s = {}) {
        dt = dt > 0 ? Math.min(dt, 0.1) : 0;
        const speed = s.speed || 0;
        const castAnim = s.castAnim === undefined ? 99 : s.castAnim;
        st.deadTarget = (st.forceDead || s.alive === false) ? 1 : 0;
        st.dead += (st.deadTarget - st.dead) * (1 - Math.exp(-dt * 4.5));
        st.hit = Math.max(0, st.hit - dt * 4.2);
        st.drawW += ((s.drawing ? 1 : 0) - st.drawW) * (1 - Math.exp(-dt * 8));
        const d = st.dead, alive = 1 - d;
        const ph = st.phase;
        const move = Math.min(1, speed / 6);

        // Hover bob + lean into movement; the robe hem is swayed in the vertex shader (or by the CPU fallback tilt).
        const hover = 0.08 + Math.sin(time * 2.1 + ph) * 0.045 * alive + Math.sin(time * 6 + ph) * 0.01 * move * alive;
        bodyPivot.position.y = 0.9 + hover * alive - d * 0.6 * 1.0 + 0.0;
        bodyPivot.rotation.set(-move * 0.17 + Math.sin(time * 1.3 + ph) * 0.012 * alive + st.hit * 0.3 + d * 1.5,
          Math.sin(time * 0.7 + ph) * 0.05 * alive, Math.sin(time * 1.1 + ph) * 0.025 * alive + st.hit * Math.sin(time * 60) * 0.03);
        body.rotation.z = -move * Math.sin(time * 9 + ph) * 0.03;

        // Cast thrust: the arm punches forward and the staff points at the target.
        let thr = 0;
        if (castAnim < 0.5) {
          const p = castAnim / 0.5;
          thr = Math.sin(Math.min(1, p * 3.2) * Math.PI / 2) * (1 - smooth(0.28, 1, p));
          st.flash = Math.max(st.flash, 1 - p);
        }
        st.flash = Math.max(0, st.flash - dt * 2.2);
        const draw = st.drawW;
        const armRot = 0.5 + 0.85 * thr + 0.55 * draw * (1 - thr) + Math.sin(time * 1.4 + ph) * 0.03 * alive + d * 0.4;
        armR.rotation.set(armRot, 0, -0.1 - 0.12 * draw);
        const staffTilt = -(0.1 + 1.05 * thr + 0.08 * draw) + Math.sin(time * 1.7 + ph) * 0.02;
        hand.rotation.set(staffTilt - armRot, 0, 0.04 + draw * Math.sin(time * 7) * 0.05);

        // Glow: crystal pulses, flashes on cast, goes dark when dead.
        const pulse = 0.5 + 0.5 * Math.sin(time * 3 + ph);
        const k = (1.7 + 0.5 * pulse + st.flash * 3.0 + draw * 1.2) * (1 - d * 0.92);
        crystalMat.color.copy(baseCol).lerp(castFlash, st.flash * 0.5).multiplyScalar(k);
        eyes.visible = st.lod === 0 && d < 0.5;
      },
      playCast() { st.flash = 1; },
      playHit() { st.hit = 1; },
      setDead(b) {
        st.forceDead = !!b;
        if (!b) st.dead = 0;
        else st.deadTarget = 1;
      },
      setColor(hex) { tint.color.set(hex); },
      setAccent(hex) { baseCol.set(hex); },
      setLod(level) {
        const l = level | 0;
        st.lod = l;
        robe.geometry = G.robe[l === 0 ? 0 : 1];
        fixed.visible = l < 2;
        sleeveR.visible = l < 2;
        staff.visible = l < 2;
        eyes.visible = l === 0;
        robe.castShadow = l < 2;
      },
      dispose() {
        group.removeFromParent();
        kit.release(tint);
        kit.release(crystalMat);
      },
    };
    return api;
  }

  return {
    build,
    dispose() {
      for (const g of geos) g.dispose();
      geos.length = 0;
    },
  };
}
