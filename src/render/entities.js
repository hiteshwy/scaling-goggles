// Pooled wizard / dummy visuals for any WorldView (offline World or net replica).
// Visuals are keyed by entity id, interpolated between sim ticks, LOD'd by distance and given a cheap name + health
// billboard (one small canvas texture per pooled visual, redrawn only when the label changes).
import * as THREE from 'three';
import { PALETTE } from '../shared/constants.js';

const WIZARD_POOL = 12;
const DUMMY_POOL = { static: 6, moving: 4, shield: 3, turret: 3 };
const LABEL_W = 256;
const LABEL_H = 56;
const LABEL_RANGE = 42;
const TAU = Math.PI * 2;

function angleLerp(a, b, t) {
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU;
  else if (d < -Math.PI) d += TAU;
  return a + d * t;
}

function makeLabel() {
  const canvas = document.createElement('canvas');
  canvas.width = LABEL_W;
  canvas.height = LABEL_H;
  const ctx2d = canvas.getContext('2d');
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, fog: false, toneMapped: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(1.9, 1.9 * LABEL_H / LABEL_W, 1);
  sprite.visible = false;
  sprite.renderOrder = 5;
  return { canvas, ctx2d, tex, mat, sprite, name: null, q: -1, color: null };
}

function drawLabel(l, name, frac, color, showName) {
  const c = l.ctx2d;
  c.clearRect(0, 0, LABEL_W, LABEL_H);
  if (showName) {
    c.font = 'bold 24px Georgia, serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.lineWidth = 5;
    c.strokeStyle = 'rgba(20, 16, 53, 0.85)';
    c.strokeText(name, LABEL_W / 2, 16);
    c.fillStyle = PALETTE.parchment;
    c.fillText(name, LABEL_W / 2, 16);
  }
  const x = 28;
  const w = LABEL_W - 56;
  const y = 38;
  c.fillStyle = 'rgba(20, 16, 53, 0.8)';
  c.fillRect(x - 3, y - 3, w + 6, 14);
  c.fillStyle = 'rgba(90, 40, 60, 0.9)';
  c.fillRect(x, y, w, 8);
  c.fillStyle = color;
  c.fillRect(x, y, Math.max(0, w * frac), 8);
  l.tex.needsUpdate = true;
}

export function createEntityVisuals({ gfx, models, bus }) {
  const scene = gfx.scene;
  const camera = gfx.camera;
  const scope = bus.scope();
  const wizardFree = [];
  const dummyFree = { static: [], moving: [], shield: [], turret: [] };
  const all = [];
  const live = new Map();
  const liveList = [];
  const state = { speed: 0, castAnim: 99, alive: true, drawing: false };
  let frame = 0;
  let localId = null;
  let lodBias = 1;
  let dtNow = 0;
  let timeNow = 0;
  let alphaNow = 1;

  function build(kind, dummyKind) {
    const rec = {
      kind, dummyKind, vis: null, label: makeLabel(), id: null, ent: null, seen: 0, dead: false, lod: -1,
      px: 0, py: 0, pz: 0, pyaw: 0, yaw: 0, init: false, hpQ: -1, nameShown: null,
    };
    rec.vis = kind === 'wizard' ? models.buildWizard({ color: '#3f5bd8' }) : models.buildDummy(dummyKind);
    rec.vis.group.visible = false;
    scene.add(rec.vis.group);
    scene.add(rec.label.sprite);
    all.push(rec);
    return rec;
  }

  function prebuild() {
    for (let i = 0; i < WIZARD_POOL; i++) wizardFree.push(build('wizard', null));
    for (const k in DUMMY_POOL) for (let i = 0; i < DUMMY_POOL[k]; i++) dummyFree[k].push(build('dummy', k));
  }

  function acquire(e) {
    let rec;
    if (e.kind === 'dummy') {
      const k = dummyFree[e.dummyKind] ? e.dummyKind : 'static';
      rec = dummyFree[k].pop() || build('dummy', k);
    } else {
      rec = wizardFree.pop() || build('wizard', null);
    }
    rec.id = e.id;
    rec.ent = e;
    rec.init = false;
    rec.dead = false;
    rec.lod = -1;
    rec.hpQ = -1;
    rec.nameShown = null;
    rec.vis.group.visible = true;
    if (rec.kind === 'wizard') rec.vis.setColor(e.color || '#3f5bd8');
    rec.vis.setDead(false);
    live.set(e.id, rec);
    liveList.push(rec);
    return rec;
  }

  function release(rec) {
    rec.vis.group.visible = false;
    rec.label.sprite.visible = false;
    live.delete(rec.id);
    const i = liveList.indexOf(rec);
    if (i >= 0) liveList.splice(i, 1);
    rec.id = null;
    rec.ent = null;
    (rec.kind === 'wizard' ? wizardFree : dummyFree[rec.dummyKind]).push(rec);
  }

  // Previous-tick positions for interpolation; called right before each fixed sim step.
  const capEach = (e, id) => {
    const rec = live.get(id);
    if (!rec) return;
    rec.px = e.pos.x; rec.py = e.pos.y; rec.pz = e.pos.z; rec.pyaw = e.yaw;
    rec.init = true;
  };

  const syncEach = (e, id) => {
    if (id === localId) return;
    let rec = live.get(id);
    if (!rec) rec = acquire(e);
    rec.seen = frame;
    rec.ent = e;
    const g = rec.vis.group;
    let x = e.pos.x, y = e.pos.y, z = e.pos.z, yaw = e.yaw;
    if (rec.init && alphaNow < 1) {
      x = rec.px + (x - rec.px) * alphaNow;
      y = rec.py + (y - rec.py) * alphaNow;
      z = rec.pz + (z - rec.pz) * alphaNow;
      yaw = angleLerp(rec.pyaw, yaw, alphaNow);
    } else if (!rec.init) {
      rec.px = x; rec.py = y; rec.pz = z; rec.pyaw = yaw; rec.yaw = yaw; rec.init = true;
    }
    rec.yaw = angleLerp(rec.yaw, yaw, 1 - Math.exp(-dtNow * 22));
    g.position.set(x, y, z);
    // Dummy models face +Z; wizards face -Z (yaw 0).
    g.rotation.y = rec.kind === 'wizard' ? rec.yaw : rec.yaw + Math.PI;

    const dx = x - camera.position.x;
    const dy = y - camera.position.y;
    const dz = z - camera.position.z;
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);

    if (rec.dead === e.alive) {
      rec.dead = !e.alive;
      rec.vis.setDead(rec.dead);
    }
    if (rec.kind === 'wizard') {
      const lod = dist / lodBias < 16 ? 0 : dist / lodBias < 32 ? 1 : 2;
      if (lod !== rec.lod) { rec.lod = lod; rec.vis.setLod(lod); }
      state.speed = Math.sqrt(e.vel.x * e.vel.x + e.vel.z * e.vel.z);
      state.castAnim = e.castAnim;
      state.alive = e.alive;
      state.drawing = false;
      rec.vis.update(dtNow, timeNow, state);
    } else {
      rec.vis.update(dtNow, timeNow);
    }

    // Name + health billboard.
    const sp = rec.label.sprite;
    const show = e.alive && dist < LABEL_RANGE && (rec.kind === 'wizard' || e.hp < e.maxHp);
    if (show) {
      const frac = Math.max(0, Math.min(1, e.hp / (e.maxHp || 1)));
      const q = Math.round(frac * 24);
      const showName = rec.kind === 'wizard';
      if (q !== rec.hpQ || rec.nameShown !== e.name || rec.label.color !== e.color) {
        rec.hpQ = q;
        rec.nameShown = e.name;
        rec.label.color = e.color;
        drawLabel(rec.label, e.name, q / 24, frac > 0.35 ? PALETTE.grassLight : PALETTE.hp, showName);
      }
      sp.position.set(x, y + (rec.kind === 'wizard' ? 2.25 : 2.5), z);
      const s = Math.max(1, dist / 14);
      sp.scale.set(1.9 * s, 1.9 * s * LABEL_H / LABEL_W, 1);
    }
    if (sp.visible !== show) sp.visible = show;
  };

  const offCast = scope.on('w:cast', (e) => {
    const rec = live.get(e.casterId);
    if (rec && rec.kind === 'wizard') rec.vis.playCast();
  });
  const offDamage = scope.on('w:damage', (e) => {
    const rec = live.get(e.targetId);
    if (rec && e.amount > 0) rec.vis.playHit();
  });

  const api = {
    prebuild,
    /** Show every pooled visual once so gfx.warmUp compiles all their programs. */
    showAllForWarmup() {
      for (let i = 0; i < all.length; i++) {
        all[i].vis.group.position.set(0, -500, 0);
        all[i].vis.group.visible = true;
        all[i].label.sprite.position.set(0, -500, 0);
        all[i].label.sprite.visible = true;
      }
    },
    hideAll() {
      for (let i = 0; i < all.length; i++) {
        all[i].vis.group.visible = false;
        all[i].label.sprite.visible = false;
      }
    },
    capture(view) {
      if (view && liveList.length) view.entities.forEach(capEach);
    },
    sync(view, alpha, dt, time, local, quality) {
      frame++;
      localId = local;
      alphaNow = alpha;
      dtNow = dt;
      timeNow = time;
      lodBias = quality && quality.lodBias ? quality.lodBias : 1;
      if (view) view.entities.forEach(syncEach);
      for (let i = liveList.length - 1; i >= 0; i--) if (liveList[i].seen !== frame) release(liveList[i]);
    },
    /** Return every live visual to its pool (mode switch). */
    releaseAll() {
      for (let i = liveList.length - 1; i >= 0; i--) release(liveList[i]);
    },
    get liveCount() { return liveList.length; },
    get poolSize() { return all.length; },
    dispose() {
      offCast();
      offDamage();
      scope.dispose();
      for (let i = 0; i < all.length; i++) {
        const r = all[i];
        r.vis.dispose();
        r.label.sprite.removeFromParent();
        r.label.tex.dispose();
        r.label.mat.dispose();
      }
      all.length = 0;
      live.clear();
      liveList.length = 0;
    },
  };
  return api;
}
