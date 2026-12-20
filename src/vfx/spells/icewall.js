// Ice Wall: one InstancedMesh of crystal shards shared by every wall; growth, chip, shatter and melt are CPU-composed
// instance matrices (a few dozen per frame) plus frost particles.
import { PR } from '../presets.js';

const MAX_WALLS = 6;
const SHARDS = 18;
const FLOATS = 8; // lx, lz, h, w, rx, ry, rz, delay

function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

export function createIceWalls(ctx) {
  const { THREE, scene, mats, P, stamps, bus } = ctx;
  const mat = mats.ice();
  const mesh = new THREE.InstancedMesh(mats.geos.shard, mat, MAX_WALLS * SHARDS);
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const varAttr = new Float32Array(MAX_WALLS * SHARDS);
  for (let i = 0; i < varAttr.length; i++) varAttr[i] = Math.random();
  mats.geos.shard.setAttribute('aVar', new THREE.InstancedBufferAttribute(varAttr, 1));
  scene.add(mesh);

  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), eu = new THREE.Euler(), pv = new THREE.Vector3(), sv = new THREE.Vector3();
  const zero = new THREE.Matrix4().makeScale(0, 0, 0);
  for (let i = 0; i < MAX_WALLS * SHARDS; i++) mesh.setMatrixAt(i, zero);
  mesh.instanceMatrix.needsUpdate = true;

  const walls = [];
  for (let i = 0; i < MAX_WALLS; i++) {
    walls.push({ slot: i, active: false, id: '', data: new Float32Array(SHARDS * FLOATS), n: 0, x: 0, y: 0, z: 0, yaw: 0, width: 6, height: 3, age: 0, state: 0, t: 0, seen: 0, mistAcc: { v: 0 }, moteAcc: { v: 0 }, hitT: -9, shake: 0 });
  }
  const byId = new Map();
  let frame = 0, hit = 0;
  const GROW = 0, IDLE = 1, SHATTER = 2, MELT = 3;

  function build(w, seed) {
    let s = seed || 1;
    const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
    const front = Math.min(12, Math.max(5, Math.round(w.width / 0.52)));
    const n = Math.min(SHARDS, front + Math.round(front * 0.5));
    w.n = n;
    for (let i = 0; i < n; i++) {
      const o = i * FLOATS;
      const row = i < front ? 0 : 1;
      const u = row === 0 ? (i + 0.5) / front : ((i - front) + 0.5) / (n - front);
      const lx = (u - 0.5) * w.width + (rnd() - 0.5) * 0.25;
      const centre = 1 - Math.abs(u - 0.5) * 1.1;
      const hh = w.height * (row === 0 ? 0.62 + 0.45 * rnd() * centre + 0.18 * centre : 0.45 + 0.35 * rnd());
      w.data[o] = lx;
      w.data[o + 1] = (row === 0 ? 0 : -0.28) + (rnd() - 0.5) * 0.2;
      w.data[o + 2] = hh;
      w.data[o + 3] = (row === 0 ? 0.95 : 0.8) * (0.8 + 0.4 * rnd()) * Math.max(0.8, w.thickness || 1);
      w.data[o + 4] = (rnd() - 0.5) * 0.3;
      w.data[o + 5] = rnd() * 6.28;
      w.data[o + 6] = (rnd() - 0.5) * 0.3;
      w.data[o + 7] = Math.abs(u - 0.5) * 0.55 + rnd() * 0.12;
    }
  }

  function add(id, x, y, z, yaw, width, height, thickness) {
    const key = String(id);
    let w = byId.get(key);
    if (w) return w;
    for (let i = 0; i < MAX_WALLS; i++) if (!walls[i].active) { w = walls[i]; break; }
    if (!w) return null;
    w.active = true; w.id = key; w.x = x; w.y = y; w.z = z; w.yaw = yaw; w.width = width || 6; w.height = height || 3.2; w.thickness = thickness || 1;
    w.age = 0; w.state = GROW; w.t = 0; w.seen = frame; w.hitT = -9;
    build(w, hashStr(key));
    byId.set(key, w);
    const s = ctx.style('icewall');
    const cs = Math.cos(yaw), sn = Math.sin(yaw);
    for (let i = 0; i < w.n; i += 2) {
      const lx = w.data[i * FLOATS];
      P.emit(PR.frostMist, x + cs * lx, y + 0.2, z - sn * lx, 0, 0.3, 0, 0.8, 1.2, s.b, s.a, 1, 1);
      P.emit(PR.dust, x + cs * lx, y + 0.1, z - sn * lx, 0, 0.5, 0, 1, 1.5, s.b, s.a, 0.8, 1);
    }
    P.emit(PR.sparkle, x, y + w.height * 0.5, z, 0, 0, 0, 0, 14, s.b, s.a, 1, 2);
    return w;
  }

  function writeWall(w) {
    const cs = Math.cos(w.yaw), sn = Math.sin(w.yaw);
    const base = w.slot * SHARDS;
    for (let i = 0; i < SHARDS; i++) {
      if (i >= w.n || !w.active) { mesh.setMatrixAt(base + i, zero); continue; }
      const o = i * FLOATS, d = w.data;
      let g = Math.min(1, Math.max(0, (w.age - d[o + 7]) / 0.38));
      let k = 1 - Math.pow(1 - g, 3) + Math.sin(g * Math.PI) * 0.08;
      let sy = k, sxz = 0.45 + 0.55 * k;
      if (w.state === MELT) { const m = Math.min(1, w.t / 1.4); sy *= Math.pow(1 - m, 1.4); sxz *= 1 - 0.35 * m; }
      if (w.state === SHATTER) { sy = 0; }
      const wob = w.hitT > 0 ? Math.sin((ctx.T - w.hitT) * 60) * Math.max(0, 0.06 - (ctx.T - w.hitT) * 0.15) : 0;
      pv.set(w.x + cs * d[o] + sn * d[o + 1], w.y, w.z - sn * d[o] + cs * d[o + 1]);
      eu.set(d[o + 4] + wob, w.yaw + d[o + 5], d[o + 6] + wob, 'YXZ');
      q.setFromEuler(eu);
      sv.set(d[o + 3] * sxz, d[o + 2] * sy + 0.0001, d[o + 3] * sxz);
      m4.compose(pv, q, sv);
      mesh.setMatrixAt(base + i, m4);
    }
  }

  function shatter(w) {
    const s = ctx.style('icewall');
    const cs = Math.cos(w.yaw), sn = Math.sin(w.yaw);
    for (let i = 0; i < w.n; i++) {
      const lx = w.data[i * FLOATS];
      const x = w.x + cs * lx, z = w.z - sn * lx;
      P.emit(PR.iceChip, x, w.y + w.data[i * FLOATS + 2] * 0.5, z, 0, 0.8, 0, 1.4, 5, s.a, s.c, 1.2, 1);
    }
    P.emit(PR.sparkle, w.x, w.y + w.height * 0.5, w.z, 0, 0, 0, 0, 24, s.b, s.a, 1.2, 4);
    P.emit(PR.frostMist, w.x, w.y + 0.6, w.z, 0, 0.4, 0, 1.2, 8, s.b, s.a, 1.6, 1.5);
    P.emit(PR.flash, w.x, w.y + w.height * 0.5, w.z, 0, 0, 0, 0, 1, s.b, s.a, w.width * 0.6, 1);
    stamps.ring(w.x, w.y, w.z, w.width * 0.7, 0.5, s.b, s.a, 0.3, 0);
    ctx.fx.impact('icewall', w.x, w.y + 1, w.z, 0.8);
    w.state = SHATTER; w.t = 0;
  }

  function end(id, reason) {
    const w = byId.get(String(id));
    if (!w) return;
    if (reason === 'destroyed') shatter(w); else if (w.state !== MELT) { w.state = MELT; w.t = 0; }
  }

  const offSpawn = bus.on('w:zoneSpawn', (e) => {
    if (e.kind !== 'icewall') return;
    const z = ctx.view() && ctx.view().zones.get(e.id);
    add(e.id, e.pos.x, e.pos.y, e.pos.z, e.yaw || 0, e.width, e.height, z && z.thickness);
  });
  const offHit = bus.on('w:zoneHit', (e) => {
    if (e.kind !== 'icewall') return;
    const s = ctx.style('icewall');
    P.emit(PR.iceChip, e.pos.x, e.pos.y, e.pos.z, 0, 0.6, 0, 1.4, 7, s.a, s.c, 1, 1);
    P.emit(PR.spark, e.pos.x, e.pos.y, e.pos.z, 0, 0.3, 0, 1.5, 8, s.b, s.a, 1, 0.7);
    P.emit(PR.sparkle, e.pos.x, e.pos.y, e.pos.z, 0, 0, 0, 0, 3, s.b, s.a, 1, 1.5);
    const w = byId.get(String(e.id));
    if (w) w.hitT = ctx.T;
    hit = 1;
  });
  const offEnd = bus.on('w:zoneEnd', (e) => { if (e.kind === 'icewall') end(e.id, e.reason); });

  function syncZone(z, id) {
    if (z.kind !== 'icewall') return;
    let w = byId.get(String(id));
    if (!w) w = add(id, z.pos.x, z.pos.y, z.pos.z, z.yaw || 0, z.width, z.height, z.thickness);
    if (w) { w.seen = frame; if (w.state === GROW || w.state === IDLE) w.age = Math.max(w.age, 0); }
  }

  return {
    update(dt) {
      frame++;
      const view = ctx.view();
      if (view) view.zones.forEach(syncZone);
      hit = Math.max(0, hit - dt * 5);
      mat.uniforms.uHit.value = hit * 0.6;
      let any = false;
      const s = ctx.style('icewall');
      for (let i = 0; i < MAX_WALLS; i++) {
        const w = walls[i];
        if (!w.active) continue;
        any = true;
        w.age += dt;
        if (w.state === GROW && w.age > 0.9) w.state = IDLE;
        if ((w.state === GROW || w.state === IDLE) && w.seen !== frame && view) { w.state = MELT; w.t = 0; }
        const cs = Math.cos(w.yaw), sn = Math.sin(w.yaw);
        if (w.state === GROW || w.state === IDLE) {
          const lx = (Math.random() - 0.5) * w.width;
          const mist = P.rate(w.mistAcc, 3 + w.width, dt);
          if (mist) P.emit(PR.frostMist, w.x + cs * lx, w.y + 0.1, w.z - sn * lx, 0, 0.2, 0, 1, mist, s.b, s.a, 1, 0.8);
          const mote = P.rate(w.moteAcc, 5, dt);
          if (mote) P.emit(PR.frostMote, w.x + cs * lx, w.y + Math.random() * w.height, w.z - sn * lx, 0, 0.2, 0, 1, mote, s.b, s.a, 1, 1);
        } else if (w.state === MELT) {
          w.t += dt;
          const dr = P.rate(w.mistAcc, 22, dt);
          if (dr) { const lx = (Math.random() - 0.5) * w.width; P.emit(PR.drop, w.x + cs * lx, w.y + w.height * 0.4 * (1 - w.t / 1.4), w.z - sn * lx, 0, 0, 0, 0.5, dr, s.a, s.b, 1, 1); }
          const mi = P.rate(w.moteAcc, 8, dt);
          if (mi) { const lx = (Math.random() - 0.5) * w.width; P.emit(PR.frostMist, w.x + cs * lx, w.y + 0.2, w.z - sn * lx, 0, 0.4, 0, 0.8, mi, s.b, s.a, 1.2, 1); }
          if (w.t > 1.5) { w.active = false; byId.delete(w.id); }
        } else if (w.state === SHATTER) {
          w.t += dt;
          if (w.t > 0.05) { w.active = false; byId.delete(w.id); }
        }
        writeWall(w);
        if (!w.active) writeWall(w);
      }
      if (any || this.dirty) { mesh.instanceMatrix.needsUpdate = true; this.dirty = any; }
      mesh.visible = any || this.dirty;
    },
    dirty: false,
    clear() {
      for (const w of walls) { w.active = false; w.state = IDLE; }
      byId.clear();
      for (let i = 0; i < MAX_WALLS * SHARDS; i++) mesh.setMatrixAt(i, zero);
      mesh.instanceMatrix.needsUpdate = true;
      this.dirty = false;
      mesh.visible = false;
    },
    prewarm() { mesh.visible = true; mesh.frustumCulled = false; },
    endPrewarm() { if (!this.dirty && !byId.size) mesh.visible = false; },
    dispose() { offSpawn(); offHit(); offEnd(); scene.remove(mesh); mesh.dispose(); mat.dispose(); },
  };
}
