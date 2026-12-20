// "The Sunken Observatory" arena builder: assembles island, ruins, temple dressing, vegetation and animated bits.
import * as THREE from 'three';
import { PALETTE as P } from '../shared/constants.js';
import { QUALITY_TIERS } from '../core/quality.js';
import { C, TAU, rng, fbm, smooth, clamp, merge, xf, paint } from './geo.js';
import { rockPaint } from './look.js';
import { buildRuins } from './ruins.js';
import { buildTemple, blocked } from './temple.js';
import { islandBody, underDressing, grassTuft, flowerGeo, pebbleGeo, isletGeometry } from './island.js';

const _o = new THREE.Object3D();
const _col = new THREE.Color();

function tierOf(q) {
  return typeof q === 'string' ? (QUALITY_TIERS[q] || QUALITY_TIERS.high) : (q || QUALITY_TIERS.high);
}

function onPath(x, z) {
  if (Math.abs(x) < 1.6 && z > 5 && z < 16.2) return true;
  if (Math.abs(z) < 1.5 && Math.abs(x) > 5 && Math.abs(x) < 17.2) return true;
  if (Math.abs(Math.hypot(x, z) - 5.55) < 0.65) return true;
  if (Math.abs(x) < 3.3 && z > -6.7 && z < -5.0) return true;
  return false;
}

function makeGroundPainter(A) {
  const edge = A.visualRadius * 0.905;
  const tmp = new THREE.Color();
  return (x, y, z, r, o) => {
    const n1 = fbm(x * 0.16 + 3, z * 0.16, 1.7, 3), n2 = fbm(x * 0.7, z * 0.7, 9, 2);
    o.copy(C(P.grass)).lerp(C(P.grassLight), smooth(0.35, 0.75, n1) * 0.6).lerp(C(P.moss), smooth(0.4, 0.7, n2) * 0.35);
    o.multiplyScalar(0.86 + 0.3 * fbm(x * 2.6, z * 2.6, 5, 2));
    o.lerp(C(P.dirt), smooth(0.64, 0.8, fbm(x * 0.3 + 9, z * 0.3, 3, 3)) * 0.65);
    // Packed earth under the paved routes reads as a worn track at the edges of the paving.
    if (onPath(x, z)) o.lerp(C(P.dirt), 0.5).multiplyScalar(0.9);
    for (const c of A.colliders) {
      const rad = c.type === 'box' ? c.hw : c.r;
      const d = Math.hypot(x - c.x, z - c.z) - rad;
      if (d < 1.3) o.multiplyScalar(1 - 0.42 * (1 - smooth(-0.2, 1.3, d)));
    }
    const dd = Math.hypot(x - A.dais.x, z - A.dais.z) - A.dais.r;
    if (dd < 1.4) o.lerp(C(P.stoneDark), 0.4 * (1 - smooth(0, 1.4, dd))).multiplyScalar(0.7 + 0.3 * smooth(0, 1.4, dd));
    for (const w of A.water) {
      const d = Math.hypot(x - w.x, z - w.z) - w.r;
      if (d < 1.0) o.lerp(tmp.set('#c9ad82'), 0.7 * (1 - smooth(-0.3, 1.0, d)));
      if (d < 0.1) o.lerp(tmp.set('#1d4a63'), 0.8);
    }
    for (const l of A.lava) {
      const d = Math.hypot(x - l.x, z - l.z) - l.r;
      if (d < 2.6) o.lerp(tmp.set('#3a2430'), 0.75 * (1 - smooth(0, 2.6, d)));
    }
    o.lerp(C(P.dirt), smooth(edge - 2.2, edge, r) * 0.55);
    o.lerp(C(P.stoneDark), smooth(edge + 0.2, edge + 1.6, r) * 0.6);
    o.multiplyScalar(1 - 0.35 * smooth(edge - 6, edge, r) * 0.6);
  };
}

function instanced(geo, mat, count) {
  const m = new THREE.InstancedMesh(geo, mat, count);
  m.frustumCulled = false;
  m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  return m;
}

export function buildArenaModel(A, kit, qualityIn) {
  let q = tierOf(qualityIn);
  const group = new THREE.Group();
  group.name = 'arena';
  const geos = [];
  const keep = (g) => { geos.push(g); return g; };
  const B = { stone: [], glow: [] };

  // --- Island body (top disc + strata underside) ---
  const paintTop = makeGroundPainter(A);
  const island = islandBody({
    R: A.visualRadius, depth: A.islandDepth, seed: 7, rings: 54, sectors: 128, underRings: 30,
    grass: paintTop,
    rock: (g) => rockPaint(g, { seed: 2, y0: -0.4, depth: A.islandDepth }),
  });
  underDressing(island, A.visualRadius, A.islandDepth, 7, B);

  // --- Ruins and temple dressing push into the same buckets ---
  const ruins = buildRuins(A, B);
  const temple = buildTemple(A, B, ruins.archInfo);

  const stoneMat = kit.toon({ rimColor: '#9a8cff', rimStrength: 0.2 });
  const glowMat = kit.glowVC();

  const ground = new THREE.Mesh(keep(merge([island.top, island.under])), stoneMat);
  ground.name = 'arena-ground';
  ground.receiveShadow = true;
  group.add(ground);

  const props = new THREE.Mesh(keep(merge(B.stone)), stoneMat);
  props.name = 'arena-props';
  props.castShadow = true;
  props.receiveShadow = true;
  group.add(props);

  const glow = new THREE.Mesh(keep(merge(B.glow)), glowMat);
  glow.name = 'arena-glow';
  group.add(glow);

  // --- Lanterns (instanced, swaying) ---
  const lamps = temple.lamps;
  const lampCount = lamps.list.length;
  const cageGeo = keep(merge(lamps.lamp.cage));
  const coreGeo = keep(merge([lamps.lamp.core]));
  const cages = instanced(cageGeo, kit.toon({ rimStrength: 0.25 }, { instanced: true }), lampCount);
  const cores = instanced(coreGeo, kit.glowVC(), lampCount);
  cages.name = 'arena-lantern-cages';
  cores.name = 'arena-lantern-cores';
  group.add(cages, cores);

  // --- Armillary sphere above the dais ---
  const arm = temple.armillary;
  const armGroup = new THREE.Group();
  armGroup.position.set(arm.pos.x, arm.pos.y, arm.pos.z);
  const armRings = new THREE.Mesh(keep(merge(arm.rings)), kit.toon({ rimStrength: 0.4 }));
  armRings.castShadow = false;
  const armGlow = new THREE.Mesh(keep(merge(arm.glow)), kit.glowVC());
  armGroup.add(armRings, armGlow);
  group.add(armGroup);

  // --- Rune circles, water, lava ---
  const runeMeshes = [];
  const anchors = { lanterns: lamps.list.map((l) => ({ x: l.x, y: l.y, z: l.z })), braziers: ruins.anchors.braziers, crystals: ruins.anchors.crystals, runeCircles: [] };
  for (const c of A.runeCircles) {
    const onDais = Math.hypot(c.x - A.dais.x, c.z - A.dais.z) < A.dais.r;
    const y = (onDais ? A.dais.h : 0) + 0.06;
    const r = kit.rune({ color: c.color, intensity: 1.4 });
    const g = keep(new THREE.CircleGeometry(c.r / 0.97, 72));
    const m = new THREE.Mesh(g, r.material);
    m.rotation.x = -Math.PI / 2;
    m.position.set(c.x, y, c.z);
    m.renderOrder = 2;
    m.name = 'arena-rune';
    group.add(m);
    runeMeshes.push(m);
    if (r.fallback) kit.addSpinner(m, 0.12 * (runeMeshes.length % 2 ? 1 : -1));
    anchors.runeCircles.push({ x: c.x, y, z: c.z, r: c.r, color: c.color });
  }
  for (const w of A.water) {
    const m = new THREE.Mesh(keep(new THREE.CircleGeometry(w.r, 56)), kit.water({ color: '#3fb4d4', color2: '#b48aff' }));
    m.rotation.x = -Math.PI / 2;
    m.position.set(w.x, 0.03, w.z);
    m.name = 'arena-water';
    group.add(m);
  }
  for (const l of A.lava) {
    const m = new THREE.Mesh(keep(new THREE.CircleGeometry(l.r + 0.04, 48)), kit.lava({ color: '#ff6a1a', color2: '#ffd25c' }));
    m.rotation.x = -Math.PI / 2;
    m.position.set(l.x, 0.05, l.z);
    m.name = 'arena-lava';
    group.add(m);
  }

  // --- Vegetation (instanced, density follows quality) ---
  const rnd = rng(2024);
  const maxGrass = 2600, maxFlowers = 120, maxPebbles = 90;
  const grassMat = kit.foliage({ color: P.grass, color2: P.grassLight, height: 0.5 });
  const grass = instanced(keep(grassTuft()), grassMat, maxGrass);
  const fl = flowerGeo();
  const flowers = instanced(keep(merge(fl)), kit.toon({ rimStrength: 0.1, side: THREE.DoubleSide }, { instanced: true }), maxFlowers);
  const pebbles = [pebbleGeo(1), pebbleGeo(2)];
  const pebMesh = instanced(keep(pebbles[0]), kit.toon({ rimStrength: 0.15 }, { instanced: true }), maxPebbles);
  keep(pebbles[1]);
  grass.name = 'arena-grass';
  flowers.name = 'arena-flowers';
  pebMesh.name = 'arena-pebbles';
  grass.castShadow = false;
  pebMesh.castShadow = true;
  pebMesh.receiveShadow = true;
  const flowerCols = [P.crystalPink, P.gold, P.parchment, P.crystal, '#c9a3ff'];
  const place = (mesh, count, pad, fn) => {
    let n = 0, tries = 0;
    while (n < count && tries++ < count * 40) {
      const a = rnd() * TAU, r = Math.sqrt(rnd()) * (A.radius - 0.6);
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (blocked(A, x, z, pad, { runes: true }) || onPath(x, z)) continue;
      if (rnd() > 0.12 + 0.88 * smooth(0.3, 0.6, fbm(x * 0.22, z * 0.22, 2, 3))) continue;
      fn(n++, x, z);
    }
    for (; n < count; n++) { _o.position.set(0, -50, 0); _o.scale.setScalar(0.0001); _o.updateMatrix(); mesh.setMatrixAt(n, _o.matrix); }
  };
  place(grass, maxGrass, 0.35, (i, x, z) => {
    const s = 0.75 + rnd() * 0.9;
    _o.position.set(x, 0, z);
    _o.rotation.set(0, rnd() * TAU, 0);
    _o.scale.set(s * (0.9 + rnd() * 0.5), s * (0.7 + rnd() * 0.9), s * (0.9 + rnd() * 0.5));
    _o.updateMatrix();
    grass.setMatrixAt(i, _o.matrix);
    grass.setColorAt(i, _col.setRGB(0.82 + rnd() * 0.3, 0.88 + rnd() * 0.22, 0.78 + rnd() * 0.3));
  });
  place(flowers, maxFlowers, 0.5, (i, x, z) => {
    const s = 0.8 + rnd() * 0.7;
    _o.position.set(x, 0, z);
    _o.rotation.set(0, rnd() * TAU, 0);
    _o.scale.setScalar(s);
    _o.updateMatrix();
    flowers.setMatrixAt(i, _o.matrix);
    flowers.setColorAt(i, _col.set(flowerCols[i % flowerCols.length]));
  });
  place(pebMesh, maxPebbles, 0.5, (i, x, z) => {
    const s = 0.5 + rnd() * 1.4;
    _o.position.set(x, 0, z);
    _o.rotation.set((rnd() - 0.5) * 0.3, rnd() * TAU, (rnd() - 0.5) * 0.3);
    _o.scale.set(s, s * (0.7 + rnd() * 0.6), s * (0.8 + rnd() * 0.5));
    _o.updateMatrix();
    pebMesh.setMatrixAt(i, _o.matrix);
    pebMesh.setColorAt(i, _col.setRGB(0.85 + rnd() * 0.3, 0.85 + rnd() * 0.3, 0.9 + rnd() * 0.2));
  });
  for (const m of [grass, flowers, pebMesh]) {
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }
  group.add(grass, flowers, pebMesh);

  // --- Floating islets (instanced per variant, bob + drift) ---
  const isletMat = kit.toon({ rimStrength: 0.25 }, { instanced: true });
  const variants = [0, 1].map((v) => keep(merge(isletGeometry(v, B))));
  const islets = A.floatingRocks.map((f, i) => ({ f, v: i % 2, k: 0, phase: i * 1.37 }));
  const isletMeshes = variants.map((g, v) => {
    const list = islets.filter((s) => s.v === v);
    list.forEach((s, k) => { s.k = k; });
    const m = instanced(g, isletMat, Math.max(1, list.length));
    m.name = 'arena-islets-' + v;
    m.count = list.length;
    group.add(m);
    return m;
  });

  // --- Animation (no allocations) ---
  const lampBase = lamps.list;
  const update = (dt, time) => {
    for (let i = 0; i < lampCount; i++) {
      const l = lampBase[i];
      _o.position.set(l.x, l.pivot, l.z);
      _o.rotation.set(Math.sin(time * 0.9 + l.phase) * 0.055, 0, Math.cos(time * 0.7 + l.phase * 1.3) * 0.055);
      _o.scale.set(1, 1, 1);
      _o.updateMatrix();
      cages.setMatrixAt(i, _o.matrix);
      cores.setMatrixAt(i, _o.matrix);
    }
    cages.instanceMatrix.needsUpdate = true;
    cores.instanceMatrix.needsUpdate = true;
    const pulse = 1 + 0.12 * Math.sin(time * 1.7) + 0.05 * Math.sin(time * 5.3);
    glowMat.color.setScalar(pulse);
    armGroup.position.y = arm.pos.y + Math.sin(time * 0.9) * 0.12;
    armRings.rotation.set(time * 0.18, time * 0.3, Math.sin(time * 0.25) * 0.2);
    armGlow.rotation.y = -time * 0.5;
    for (let i = 0; i < islets.length; i++) {
      const s = islets[i], f = s.f, m = isletMeshes[s.v];
      const sc = f.s * 0.55;
      _o.position.set(f.x + Math.sin(time * 0.1 + s.phase) * 0.6, f.y + Math.sin(time * 0.4 + s.phase) * 0.5, f.z + Math.cos(time * 0.12 + s.phase) * 0.6);
      _o.rotation.set(0, s.phase + time * 0.02, Math.sin(time * 0.3 + s.phase) * 0.03);
      _o.scale.setScalar(sc);
      _o.updateMatrix();
      m.setMatrixAt(s.k, _o.matrix);
    }
    for (let v = 0; v < isletMeshes.length; v++) isletMeshes[v].instanceMatrix.needsUpdate = true;
  };

  const setQuality = (tier) => {
    q = tierOf(tier);
    const d = clamp(q.grassDensity, 0, 1);
    grass.count = Math.floor(maxGrass * d);
    flowers.count = Math.floor(maxFlowers * Math.max(0.35, d));
    pebMesh.count = Math.floor(maxPebbles * Math.max(0.5, d));
    const shadows = !!q.shadows;
    props.castShadow = shadows;
    ground.receiveShadow = shadows;
    props.receiveShadow = shadows;
  };
  setQuality(q);
  update(0, 0);

  const dispose = () => {
    if (group.parent) group.parent.remove(group);
    for (const g of geos) g.dispose();
    for (const m of [cages, cores, grass, flowers, pebMesh, ...isletMeshes]) m.dispose();
    geos.length = 0;
  };

  return { group, update, setQuality, anchors, dispose };
}
