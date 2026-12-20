// First-person rig: skinned wizard hands with embroidered sleeves and a carved staff with a glowing crystal.
// Hands are single-draw SkinnedMeshes driven by procedural bone curls; the staff is a merged toon mesh + a glow mesh.
import * as THREE from 'three';
import { PALETTE as P } from '../shared/constants.js';
import {
  C, TAU, rng, fbm, smooth, clamp, lathe, taper, limb, sphere, tube, crystal, xf, paint, vcol, merge, bind, bakeLight,
} from './geo.js';
import { metalPaint } from './look.js';

const HAND_SCALE = 1.28;
const SLEEVE = '#3b3f9e';
const SLEEVE_LIGHT = '#6a62d8';

// Finger layout: x offset (thumb side positive for side=+1), segment lengths.
const FINGERS = [
  { x: 0.027, len: [0.04, 0.024, 0.02], r: 0.0096 },
  { x: 0.009, len: [0.044, 0.027, 0.021], r: 0.0098 },
  { x: -0.009, len: [0.04, 0.025, 0.02], r: 0.0092 },
  { x: -0.025, len: [0.032, 0.019, 0.017], r: 0.0082 },
];

// Poses: [mcp, pip, dip] per finger (index..pinky) + thumb [base, mid, tip].
const POSE_RELAX = [[0.22, 0.32, 0.16], [0.28, 0.4, 0.2], [0.34, 0.46, 0.24], [0.4, 0.5, 0.26], [0.1, 0.2, 0.12]];
const POSE_POINT = [[0.0, 0.02, 0.0], [1.35, 1.6, 0.9], [1.4, 1.65, 0.95], [1.45, 1.65, 0.95], [0.45, 0.7, 0.5]];
const POSE_GRIP = [[1.15, 1.45, 0.85], [1.2, 1.5, 0.88], [1.28, 1.52, 0.9], [1.32, 1.5, 0.9], [0.1, 0.35, 0.3]];

const SKIN = P.skin;

function skinPaint(g, boneTint = 1) {
  paint(g, (x, y, z, nx, ny, nz, o) => {
    o.copy(C(SKIN)).lerp(C('#ff9d86'), 0.18 + 0.12 * fbm(x * 40, y * 40, z * 40, 2));
    o.multiplyScalar(boneTint * (0.92 + 0.1 * Math.max(0, ny)));
  });
  return g;
}

/** Builds one skinned hand. Local frame: fingers along +Y, palm normal +Z, thumb on the +X side when side=+1. */
function buildHand(side, kit) {
  const bones = [];
  const mk = (parent, x, y, z) => {
    const b = new THREE.Bone();
    b.position.set(x, y, z);
    parent.add(b);
    bones.push(b);
    return b;
  };
  const root = new THREE.Bone();
  bones.push(root);
  const forearm = mk(root, 0, 0, 0);
  const fingerBones = [];
  for (const f of FINGERS) {
    const b0 = mk(root, f.x * side, 0.086, 0);
    const b1 = mk(b0, 0, f.len[0], 0);
    const b2 = mk(b1, 0, f.len[1], 0);
    fingerBones.push([b0, b1, b2]);
  }
  const t0 = mk(root, side * 0.03, 0.018, 0.006);
  t0.quaternion.setFromEuler(new THREE.Euler(0.45, 0, -side * 0.8, 'ZXY'));
  const t1 = mk(t0, 0, 0.04, 0);
  const t2 = mk(t1, 0, 0.03, 0);
  fingerBones.push([t0, t1, t2]);
  root.updateMatrixWorld(true);

  const parts = [];
  const segGeo = (bone, idx, r0, r1, len, tint) => {
    const g = limb(r0, r1, len, 8);
    g.applyMatrix4(bone.matrixWorld);
    skinPaint(g, tint);
    bind(g, idx);
    parts.push(g);
  };
  FINGERS.forEach((f, i) => {
    for (let j = 0; j < 3; j++) {
      segGeo(fingerBones[i][j], 2 + i * 3 + j, f.r * (1 - j * 0.1), f.r * (1 - (j + 1) * 0.1), f.len[j], 0.95 + j * 0.03);
    }
  });
  const tl = [0.04, 0.03, 0.026];
  for (let j = 0; j < 3; j++) segGeo(fingerBones[4][j], 2 + 12 + j, 0.0125 - j * 0.0012, 0.0115 - j * 0.0012, tl[j], 0.95 + j * 0.03);

  // Palm and wrist (bound to the root bone).
  const palm = sphere(1, 14, 10);
  xf(palm, { sx: 0.044, sy: 0.05, sz: 0.0185, y: 0.046, z: -0.002 });
  skinPaint(palm, 1);
  bind(palm, 0);
  parts.push(palm);
  const mound = sphere(1, 10, 8);
  xf(mound, { sx: 0.02, sy: 0.026, sz: 0.017, x: side * 0.032, y: 0.03, z: 0.008 });
  skinPaint(mound, 0.98);
  bind(mound, 0);
  parts.push(mound);
  const wrist = limb(0.032, 0.034, 0.03, 10);
  xf(wrist, { y: -0.03 });
  skinPaint(wrist, 0.85);
  bind(wrist, 0);
  parts.push(wrist);

  // Embroidered sleeve (bound to the forearm bone, built along -Y). Open cuff flares over the wrist.
  const prof = [[0.05, -0.62], [0.054, -0.45], [0.058, -0.28], [0.064, -0.15], [0.074, -0.085], [0.078, -0.045], [0.076, -0.008], [0.068, 0.004],
    [0.062, -0.006], [0.058, -0.03], [0.052, -0.09], [0.05, -0.2], [0.046, -0.4]];
  const SK = 0.8;
  const sl = lathe(prof.map((p) => [p[0] * SK, p[1]]), 24);
  paint(sl, (x, y, z, nx, ny, nz, o) => {
    const a = Math.atan2(z, x);
    o.copy(C(SLEEVE)).lerp(C(SLEEVE_LIGHT), smooth(-0.45, -0.02, y) * 0.55 * (0.5 + 0.5 * Math.sin(a * 6 + y * 14)));
    if (y > -0.085 && Math.hypot(x, z) < 0.05 && y > -0.045) o.copy(C(P.parchment)).multiplyScalar(0.8);
    o.multiplyScalar(0.7 + 0.35 * smooth(-0.6, -0.05, y));
  });
  bind(sl, 1);
  parts.push(sl);
  // Gold cuff trim rings + embroidered diamonds.
  for (let [yy, rr] of [[-0.036, 0.0785], [-0.07, 0.0755], [-0.145, 0.066]]) {
    rr *= SK;
    const ring = lathe([[rr - 0.004, yy], [rr + 0.005, yy], [rr + 0.005, yy - 0.012], [rr - 0.004, yy - 0.012]], 24);
    vcol(ring, C(P.gold));
    bind(ring, 1);
    parts.push(ring);
  }
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * TAU;
    const d = new THREE.OctahedronGeometry(0.0125, 0);
    xf(d, { sx: 1, sy: 1.5, sz: 0.5, x: Math.cos(a) * 0.0775 * SK, y: -0.053, z: Math.sin(a) * 0.0775 * SK, ry: -a + Math.PI / 2 });
    vcol(d, C(P.gold));
    paint(d, (x, y, z, nx, ny, nz, o) => { o.multiplyScalar(1.15); });
    bind(d, 1);
    parts.push(d);
  }

  const geo = merge(parts, { skinned: true });
  const mat = kit.toon({ rimStrength: 0.35, rimColor: '#ffd9a8' }, { skinned: true });
  const mesh = new THREE.SkinnedMesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.add(root);
  mesh.bind(new THREE.Skeleton(bones));
  mesh.castShadow = false;
  return { mesh, root, forearm, fingerBones, geo };
}

function staffGeometries() {
  const wood = [], gold = [];
  const rnd = rng(5);
  // Core shaft: gently bowed, tapered, from the butt up to the claw head.
  const pts = [new THREE.Vector3(0.0, -1.05, 0.0), new THREE.Vector3(0.012, -0.6, 0.006), new THREE.Vector3(-0.008, -0.2, -0.004),
    new THREE.Vector3(0.006, 0.12, 0.0), new THREE.Vector3(0, 0.3, 0)];
  const shaft = tube(pts, (t) => 0.021 + 0.004 * Math.sin(t * Math.PI) - 0.002 * t, 10, 36, true);
  paint(shaft, (x, y, z, nx, ny, nz, o) => {
    const g = fbm(x * 30, y * 6, z * 30, 3);
    o.copy(C(P.wood)).lerp(C(P.woodDark), 0.25 + 0.5 * g).multiplyScalar(0.85 + 0.35 * smooth(-1.0, 0.3, y) * 0.5);
  });
  wood.push(shaft);
  // Two twisted vines winding up the shaft.
  for (let k = 0; k < 2; k++) {
    const vp = [];
    for (let i = 0; i <= 64; i++) {
      const t = i / 64, y = -0.5 + t * 0.78, a = t * TAU * 5.5 + k * Math.PI;
      const r = 0.0235 + 0.003 * Math.sin(t * 9);
      vp.push(new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r));
    }
    const v = tube(vp, (t) => 0.0075 * (0.4 + 0.6 * Math.sin(Math.PI * Math.min(1, t * 1.05))) + 0.001, 5, 64, true);
    paint(v, (x, y, z, nx, ny, nz, o) => { o.copy(C(P.wood)).lerp(C('#c98f5c'), 0.4 + 0.3 * fbm(x * 20, y * 20, z * 20, 2)); });
    wood.push(v);
  }
  // Carved rings (wood bulges) and gold bands.
  for (const y of [-0.62, -0.38, 0.17]) {
    const r = lathe([[0.022, y], [0.032, y + 0.01], [0.034, y + 0.03], [0.032, y + 0.05], [0.022, y + 0.06]], 14);
    paint(r, (x, yy, z, nx, ny, nz, o) => { o.copy(C(P.woodDark)).lerp(C(P.wood), 0.4 + 0.4 * ny); });
    wood.push(r);
  }
  for (const [y, rr] of [[0.215, 0.032], [-0.14, 0.028], [-0.95, 0.026]]) {
    const b = lathe([[rr - 0.006, y], [rr + 0.003, y + 0.004], [rr + 0.003, y + 0.028], [rr - 0.006, y + 0.032]], 14);
    vcol(b, C(P.gold));
    bakeLight(b, 0.3, 0.8, 0.5, 0.3);
    gold.push(b);
  }
  const foot = lathe([[0, -1.09], [0.017, -1.085], [0.027, -1.05], [0.024, -1.0]], 10);
  vcol(foot, C(P.gold));
  gold.push(foot);
  // Claw head: four prongs curling round the crystal seat.
  const cx = 0.0, cy = 0.46;
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU + Math.PI / 4;
    const ca = Math.cos(a), sa = Math.sin(a);
    const cp = [new THREE.Vector3(ca * 0.012, 0.29, sa * 0.012), new THREE.Vector3(ca * 0.05, 0.33, sa * 0.05),
      new THREE.Vector3(ca * 0.064, 0.41, sa * 0.064), new THREE.Vector3(ca * 0.06, 0.49, sa * 0.06),
      new THREE.Vector3(ca * 0.034, 0.56, sa * 0.034)];
    const prong = tube(cp, (t) => 0.0125 * (1 - t * 0.78) + 0.0018, 6, 16, true);
    paint(prong, (x, y, z, nx, ny, nz, o) => { o.copy(C(P.wood)).lerp(C(P.woodDark), 0.3).multiplyScalar(0.85 + 0.4 * smooth(0.29, 0.61, y)); });
    wood.push(prong);
    const tip = sphere(0.01, 6, 5);
    xf(tip, { x: ca * 0.034, y: 0.562, z: sa * 0.034 });
    vcol(tip, C(P.gold));
    gold.push(tip);
  }
  const cup = lathe([[0, 0.265], [0.03, 0.27], [0.04, 0.3], [0.034, 0.34], [0.02, 0.35], [0, 0.35]], 12);
  paint(cup, (x, y, z, nx, ny, nz, o) => { o.copy(C(P.wood)).lerp(C(P.woodDark), 0.3); });
  wood.push(cup);
  const collar = lathe([[0.03, 0.285], [0.045, 0.29], [0.045, 0.305], [0.034, 0.315]], 14);
  vcol(collar, C(P.gold));
  gold.push(collar);
  return { wood, gold, cy };
}

export function buildFirstPersonRigModel(kit) {
  const group = new THREE.Group();
  group.name = 'fp-rig';
  const geos = [];

  // --- Staff (right hand holds it) ---
  const sg = staffGeometries();
  for (const g of sg.gold) { g.userData.gold = true; }
  const staffGeo = merge([...sg.wood, ...sg.gold]);
  geos.push(staffGeo);
  const staffMesh = new THREE.Mesh(staffGeo, kit.toon({ rimStrength: 0.4, rimColor: '#ffd9a8' }));
  const crystalGeo = (() => {
    const c = crystal(0.044, 0.165, 6, 3);
    xf(c, { y: 0.37 });
    vcol(c, new THREE.Color(1, 1, 1));
    paint(c, (x, y, z, nx, ny, nz, o) => {
      const core = 1 - smooth(0, 0.03, Math.hypot(x, z));
      o.multiplyScalar(0.8 + 0.45 * Math.max(0, ny) + 0.55 * core * smooth(0.37, 0.48, y));
    });
    bakeLight(c, 0.4, 0.7, 0.5, 0.45);
    return merge([c]);
  })();
  geos.push(crystalGeo);
  const crystalMat = kit.glowVC({ color: 0xffffff });
  const crystalMesh = new THREE.Mesh(crystalGeo, crystalMat);
  crystalMesh.position.y = 0.0;
  const staff = new THREE.Group();
  staff.add(staffMesh, crystalMesh);
  const crystalAnchor = new THREE.Object3D();
  crystalAnchor.position.set(0, 0.455, 0);
  staff.add(crystalAnchor);

  // --- Hands ---
  const right = buildHand(1, kit);
  const left = buildHand(-1, kit);
  geos.push(right.geo, left.geo);

  // Right hand grips the staff: knuckles run up the shaft, fingers wrap round it, forearm trails back to the camera.
  const gripY = 0.12;
  const basis = new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, -1), new THREE.Vector3(-1, 0, 0));
  basis.setPosition(0.031, gripY - 0.0, 0.088);
  const rightHandGroup = new THREE.Group();
  basis.decompose(rightHandGroup.position, rightHandGroup.quaternion, rightHandGroup.scale);
  rightHandGroup.add(right.mesh);
  staff.add(rightHandGroup);

  const staffPivot = new THREE.Group();
  staffPivot.scale.setScalar(HAND_SCALE);
  staff.position.y = -gripY;
  staffPivot.add(staff);
  const STAFF_BASE = { x: 0.3, y: -0.31, z: -0.47, rx: -1.0, rz: -0.06 };
  group.add(staffPivot);

  const leftYaw = new THREE.Group();
  const leftTilt = new THREE.Group();
  leftYaw.add(leftTilt);
  leftTilt.add(left.mesh);
  leftYaw.scale.setScalar(HAND_SCALE);
  const LEFT_REST = { x: -0.25, y: -0.26, z: -0.55 };
  group.add(leftYaw);

  const elbowL = new THREE.Vector3(-0.5, -1.5, 0.05);
  const elbowR = new THREE.Vector3(0.55, -1.5, 0.1);

  // --- Animation state ---
  const baseCol = new THREE.Color('#ff9a3c');
  const castCol = new THREE.Color('#ffffff');
  const tmpCol = new THREE.Color();
  const st = {
    walk: 0, drawW: 0, flash: 0, recoilX: 0, recoilV: 0, thrust: 0, shake: 0, hx: LEFT_REST.x, hy: LEFT_REST.y, visible: true,
  };
  const _inv = new THREE.Matrix4();
  const _v = new THREE.Vector3();
  const _q = new THREE.Quaternion();
  const _down = new THREE.Vector3(0, -1, 0);
  crystalMat.color.copy(baseCol).multiplyScalar(2.4);

  function pose(h, poseA, poseB, w, time, phase) {
    const fb = h.fingerBones;
    for (let i = 0; i < 5; i++) {
      for (let j = 0; j < 3; j++) {
        const a = poseA[i][j], b = poseB[i][j];
        fb[i][j].rotation.x = a + (b - a) * w + Math.sin(time * 1.3 + i * 0.7 + phase) * 0.025;
      }
    }
  }

  function aimForearm(h, elbow) {
    // Points the sleeve (-Y of the forearm bone) toward an off-screen elbow, in the hand's own frame.
    _inv.copy(h.root.matrixWorld).invert().multiply(group.matrixWorld);
    _v.copy(elbow).applyMatrix4(_inv).normalize();
    h.forearm.quaternion.setFromUnitVectors(_down, _v);
  }

  const api = {
    group,
    crystal: crystalAnchor,
    update(dt, time, s = {}) {
      dt = dt > 0 ? Math.min(dt, 0.1) : 0;
      const speed = s.moveSpeed || 0;
      const grounded = s.onGround !== false;
      const walkAmt = grounded ? Math.min(1, speed / 6.2) : 0;
      st.walk += dt * (2 + speed * 1.15) * (grounded ? 1 : 0);
      const bobY = Math.abs(Math.sin(st.walk)) * 0.016 * walkAmt;
      const bobX = Math.sin(st.walk) * 0.011 * walkAmt;
      const breathe = Math.sin(time * 1.6) * 0.0035;
      group.position.set(bobX, -bobY + breathe, 0);

      const dw = s.drawing ? 1 : 0;
      st.drawW += (dw - st.drawW) * (1 - Math.exp(-dt * 9));
      const w = st.drawW;

      // Spring-driven recoil (kick back, then settle) and cast thrust (forward punch).
      st.recoilV += (-190 * st.recoilX - 15 * st.recoilV) * dt;
      st.recoilX += st.recoilV * dt;
      st.thrust = Math.max(0, st.thrust - dt * 4.5);
      st.flash = Math.max(0, st.flash - dt * 2.6);
      st.shake = Math.max(0, st.shake - dt * 3.2);
      const thr = st.thrust * st.thrust;
      const shakeX = Math.sin(time * 95) * 0.007 * st.shake, shakeY = Math.cos(time * 83) * 0.005 * st.shake;

      staffPivot.position.set(
        STAFF_BASE.x - 0.055 * w + shakeX + Math.sin(time * 1.1) * 0.002,
        STAFF_BASE.y - 0.045 * w + shakeY + Math.sin(time * 1.5) * 0.002,
        STAFF_BASE.z + st.recoilX * 0.07 - thr * 0.06);
      staffPivot.rotation.set(STAFF_BASE.rx + st.recoilX * 0.35 - thr * 0.14 + w * 0.12, 0, STAFF_BASE.rz + 0.2 * w + shakeX * 4);

      // Crystal: base colour, cast flash toward the spell colour, pulse.
      const pulse = 0.5 + 0.5 * Math.sin(time * 2.4);
      const k = 3.0 + 0.6 * pulse + st.flash * 4.5 + w * 0.8;
      tmpCol.copy(baseCol).lerp(castCol, Math.min(1, st.flash * 1.2));
      crystalMat.color.copy(tmpCol).multiplyScalar(k);
      const cs = 1 + st.flash * 0.35 + w * 0.08;
      crystalMesh.scale.setScalar(cs);
      crystalMesh.position.y = 0.455 * (1 - cs);

      // Right hand squeezes the staff a touch on cast.
      pose(right, POSE_GRIP, POSE_GRIP, 0, time, 1.7);
      const sq = st.flash * 0.1;
      for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) right.fingerBones[i][j].rotation.x += sq;

      // Left hand: relaxed open hand -> pointing index tracing the rune.
      const dX = s.drawX || 0;
      const dY = -(s.drawY || 0); // screen y grows downward
      const tx = dX * 0.13 - 0.1 * w, ty = dY * 0.1 - 0.01;
      const hx = LEFT_REST.x + (tx - LEFT_REST.x) * w + Math.sin(time * 1.2) * 0.003 + bobX * 0.6;
      const hy = LEFT_REST.y + (ty - LEFT_REST.y) * w + Math.sin(time * 1.7 + 1) * 0.003 - bobY * 0.8 + breathe;
      const hz = LEFT_REST.z - 0.1 * w;
      st.hx += (hx - st.hx) * (1 - Math.exp(-dt * 18));
      st.hy += (hy - st.hy) * (1 - Math.exp(-dt * 18));
      leftYaw.position.set(st.hx, st.hy, hz);
      const dirx = (dX * 0.65) - st.hx, diry = (dY * 0.45) - st.hy, dirz = -1.0 - hz;
      const aimYaw = Math.atan2(-dirx, -dirz), aimPitch = Math.atan2(diry, Math.hypot(dirx, dirz));
      leftYaw.rotation.y = (0.35 + (aimYaw - 0.35) * w);
      leftTilt.rotation.set(-Math.PI / 2 + 0.25 + (aimPitch - 0.25) * w, 0.65 * (1 - w) + 1.0 * w, 0);
      pose(left, POSE_RELAX, POSE_POINT, w, time, 0);

      group.updateMatrixWorld(true);
      aimForearm(left, elbowL);
      aimForearm(right, elbowR);
    },
    playCast(color) {
      castCol.set(color === undefined ? '#ffffff' : color);
      st.flash = 1;
      st.thrust = 1;
    },
    playRecoil(strength = 1) {
      st.recoilV += 4.2 * strength;
    },
    playFizzle() {
      st.shake = 1;
      st.recoilV -= 1.2;
    },
    setCrystalColor(hex) {
      baseCol.set(hex);
    },
    setVisible(b) {
      group.visible = !!b;
      st.visible = !!b;
    },
    dispose() {
      for (const g of geos) g.dispose();
      right.mesh.skeleton.dispose();
      left.mesh.skeleton.dispose();
    },
  };
  group.updateMatrixWorld(true);
  return api;
}
