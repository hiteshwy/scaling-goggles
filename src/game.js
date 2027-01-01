// The Game: owns the frame loop, mode lifecycle, the offline World, the local casting pipeline, screen feedback and
// the camera. Modes (src/modes/*) plug in through the ctx object created in startMode (docs/CONTRACT.md section 13).
import * as THREE from 'three';
import { World } from './shared/world.js';
import { ARENA } from './shared/arena.js';
import { spellForRune } from './shared/spells.js';
import {
  LOCAL_DT, DRAW_TIME_SCALE, EYE_HEIGHT, WIZARD_COLORS, BOT_NAMES, PITCH_LIMIT,
} from './shared/constants.js';
import { FixedStepper } from './perf/index.js';
import { createCameraController } from './render/camera.js';

const MODE_LOADERS = {
  bots: async (o) => (await import('./modes/botmatch.js')).createBotMatchMode(o),
  mp: async () => (await import('./modes/multiplayer.js')).createMultiplayerMode(),
  tutorial: async () => (await import('./modes/tutorial.js')).createTutorialMode(),
  training: async () => (await import('./modes/training.js')).createTrainingMode(),
};
const HUD_MODE = { bots: 'bots', mp: 'mp', tutorial: 'tutorial', training: 'training' };
const NET_INPUT_DT = LOCAL_DT;
const LOCAL_COLOR = '#3f5bd8';

const EMPTY_VIEW = {
  time: 0, localId: null, entities: new Map(), projectiles: new Map(), zones: new Map(), beams: new Map(),
};

export function createGame(d) {
  const { bus, gfx, vfx, gesture, input, ui, audio, perf, visuals, rig, save, settings } = d;
  const sc = bus.scope();
  const camCtl = createCameraController({ gfx, settings });
  const camera = gfx.camera;
  const stepper = new FixedStepper(LOCAL_DT, 6);
  const netStepper = new FixedStepper(NET_INPUT_DT, 6);

  const game = {
    sim: 'none', // 'none' (menu backdrop) | 'offline' | 'net'
    modeId: null,
    mode: null,
    modeOptions: null,
    world: null,
    net: null,
    view: null,
    localId: null,
    ctx: null,
    camCtl,
    ai: null,
    get paused() { return paused; },
  };

  let modeScope = null;
  let modeBus = null;
  let modeScopes = [];
  let starting = false;
  let pendingEnd = false;
  let paused = false;
  let allowed = null;
  let clock = 0;
  let lastMs = 0;
  let raf = 0;
  let disposed = false;
  let botSerial = 0;
  let timeScale = 1;
  let slowScale = 1;
  let slowUntil = 0;
  let intensity = 0;
  let chromaV = 0;
  let flashV = 0;
  let lowHpV = 0;
  let drawModeV = 0;
  let pulseT = 0;
  let rigShown = false;
  let fsRetry = false;
  let needLook = false;
  const bots = new Map();
  const inputState = { mx: 0, mz: 0, jump: false, yaw: 0, pitch: 0 };
  const aimOrigin = { x: 0, y: 0, z: 0 };
  const aimDir = { x: 0, y: 0, z: 0 };
  const aim = { origin: aimOrigin, dir: aimDir };
  const prev = { x: 0, y: 0, z: 0, ok: false };
  const rigState = { moveSpeed: 0, drawing: false, drawX: 0, drawY: 0, onGround: true };
  const projV = new THREE.Vector3();
  const netInput = { mx: 0, mz: 0, jump: false, yaw: 0, pitch: 0 };

  const localEntity = () => (game.view && game.localId !== null ? game.view.entities.get(game.localId) || null : null);

  // ------------------------------------------------------------------ fullscreen (guarded, webkit fallback)

  const fsElement = () => document.fullscreenElement || document.webkitFullscreenElement || null;

  function enterFullscreen() {
    try {
      const el = document.documentElement;
      const req = el.requestFullscreen || el.webkitRequestFullscreen;
      if (req && !fsElement()) {
        const p = req.call(el, { navigationUI: 'hide' });
        if (p && typeof p.catch === 'function') p.catch(() => {});
      }
      if (screen.orientation && screen.orientation.lock) {
        const l = screen.orientation.lock('landscape');
        if (l && typeof l.catch === 'function') l.catch(() => {});
      }
    } catch (e) { /* fullscreen is best effort */ }
  }

  function toggleFullscreen() {
    try {
      if (fsElement()) {
        const exit = document.exitFullscreen || document.webkitExitFullscreen;
        if (exit) {
          const p = exit.call(document);
          if (p && typeof p.catch === 'function') p.catch(() => {});
        }
      } else enterFullscreen();
    } catch (e) { /* fullscreen is best effort */ }
  }

  // ------------------------------------------------------------------ mode lifecycle

  function inGame() {
    return game.sim !== 'none';
  }

  function syncInputEnabled() {
    input.setEnabled(inGame() && ui.screen === 'none');
  }

  function clearScene() {
    visuals.releaseAll();
    vfx.clear();
    vfx.setAmbient(d.anchors);
  }

  function addLocalEntity() {
    const sp = ARENA.training.player;
    const e = game.world.addEntity({
      id: 'player', name: settings.name || 'Apprentice', kind: 'wizard', isBot: false, team: 0,
      color: LOCAL_COLOR, pos: { x: sp.x, y: 0, z: sp.z }, yaw: sp.yaw,
    });
    game.localId = e.id;
    game.world.localId = e.id;
    input.setLook(sp.yaw, 0);
  }

  function makeCtx() {
    const world = game.world;
    return {
      bus: modeBus, ui, save, settings, world, view: world, localId: game.localId, gesture, audio, input, game,
      addBot(o) {
        const i = botSerial++;
        const idx = 1 + (i % (WIZARD_COLORS.length - 1));
        const sp = o.spawn || ARENA.spawns[(i + 1) % ARENA.spawns.length];
        const e = world.addEntity({
          name: o.name || BOT_NAMES[i % BOT_NAMES.length], kind: 'wizard', isBot: true, team: o.team | 0,
          color: o.color || WIZARD_COLORS[idx], pos: { x: sp.x, y: sp.y, z: sp.z }, yaw: sp.yaw || 0,
        });
        if (game.ai) {
          const bot = game.ai.createBot(world, e.id, o.difficulty || 'medium', {
            allowedSpells: o.allowedSpells || null, seed: (i + 1) * 7919,
          });
          bots.set(e.id, bot);
        }
        return e;
      },
      addDummy(o) {
        const p = o.pos || { x: 0, z: 0 };
        const e = world.addEntity({
          name: 'Dummy', kind: 'dummy', color: '#c9a27a', pos: { x: p.x, y: p.y, z: p.z }, maxHp: o.maxHp || 100,
        });
        e.dummyKind = o.kind || 'static';
        return e;
      },
      removeEntity(id) {
        const b = bots.get(id);
        if (b) { b.dispose(); bots.delete(id); }
        world.removeEntity(id);
      },
      setAllowedSpells(list) { allowed = list ? list.slice() : null; },
      setRules(r) { Object.assign(world.rules, r); },
      respawnLocal(spawn) {
        const sp = spawn || ARENA.training.player;
        world.respawn(game.localId, { x: sp.x, y: sp.y || 0, z: sp.z, yaw: sp.yaw || 0 });
      },
      endMode() { pendingEnd = true; },
      attachNet, detachNet,
    };
  }

  function disposeBots() {
    bots.forEach((b) => b.dispose());
    bots.clear();
  }

  function stopMode() {
    const m = game.mode;
    if (m) {
      try { m.stop(); } catch (e) { console.error('mode.stop failed: ' + (e && e.stack)); }
    }
    if (modeScope) { modeScope.dispose(); modeScope = null; }
    for (let i = 0; i < modeScopes.length; i++) modeScopes[i].dispose();
    modeScopes = [];
    modeBus = null;
    disposeBots();
    if (game.net && game.sim === 'net') detachNet(true);
    if (game.world) game.world.clearTransient();
    game.world = null;
    game.view = null;
    game.localId = null;
    game.mode = null;
    game.modeId = null;
    game.ctx = null;
    game.sim = 'none';
    allowed = null;
    paused = false;
    timeScale = 1;
    slowUntil = 0;
    intensity = 0;
    prev.ok = false;
    clearScene();
    ui.hud.hide();
    ui.hud.setScore('');
    ui.hud.setTimer(null);
    ui.guide.hide();
    ui.training.hide();
    gesture.hideGhost();
    if (gesture.active) gesture.cancel();
    ui.setRevealAll(false);
    gfx.fx.drawMode = 0;
    gfx.fx.lowHp = 0;
    audio.setLowHp(0);
    audio.setLocalId(null);
    audio.setMusicState('menu');
    camCtl.reset();
    setRig(false);
    input.setEnabled(false);
    perf.hold(1500);
  }

  function setRig(show) {
    if (show === rigShown) return;
    rigShown = show;
    rig.setVisible(show);
  }

  async function ensureAi() {
    if (game.ai) return;
    try { game.ai = await import('./shared/ai.js'); } catch (e) { game.ai = null; }
  }

  function showMenu() {
    ui.showScreen('menu');
  }

  async function startMode(modeId, options) {
    if (starting || !MODE_LOADERS[modeId]) return;
    starting = true;
    try {
      stopMode();
      let mode;
      try {
        if (modeId !== 'mp') await ensureAi();
        mode = await MODE_LOADERS[modeId](options || {});
      } catch (e) {
        console.error('mode load failed: ' + (e && e.stack));
        ui.toast('That mode could not be loaded.', 'error');
        showMenu();
        return;
      }
      modeScope = bus.scope();
      modeBus = {
        on: (t, f) => modeScope.on(t, f),
        emit: (t, p) => bus.emit(t, p),
        scope: () => { const s = bus.scope(); modeScopes.push(s); return s; },
      };
      game.mode = mode;
      game.modeId = modeId;
      game.modeOptions = options || {};
      if (modeId !== 'mp') {
        game.world = new World({ emit: (t, p) => bus.emit(t, p) });
        game.view = game.world;
        game.sim = 'offline';
        addLocalEntity();
        ui.showScreen('none');
        ui.hud.show(HUD_MODE[modeId] || '');
        audio.setMusicState('game');
        audio.setLocalId(game.localId);
        setRig(true);
        camCtl.reset();
      }
      game.ctx = makeCtx();
      stepper.reset();
      try {
        mode.start(game.ctx);
      } catch (e) {
        console.error('mode.start failed: ' + (e && e.stack));
        ui.toast('That mode failed to start.', 'error');
        quit();
        return;
      }
      syncInputEnabled();
      perf.hold(2500);
    } finally {
      starting = false;
    }
  }

  function quit() {
    stopMode();
    showMenu();
  }

  function restart() {
    const id = game.modeId;
    const opts = game.modeOptions;
    if (id && id !== 'mp') startMode(id, opts);
  }

  // Net view attach/detach, driven by the multiplayer mode.
  function attachNet(net) {
    game.net = net;
    game.sim = 'net';
    game.view = net.view;
    game.localId = net.localId;
    net.view.localId = net.localId;
    allowed = null;
    paused = false;
    netStepper.reset();
    needLook = true;
    prev.ok = false;
    camCtl.reset();
    ui.showScreen('none');
    ui.hud.show('mp');
    audio.setMusicState('game');
    audio.setLocalId(net.localId);
    setRig(true);
    syncInputEnabled();
  }

  function detachNet(silent) {
    game.net = null;
    game.sim = 'none';
    game.view = null;
    game.localId = null;
    visuals.releaseAll();
    vfx.clear();
    vfx.setAmbient(d.anchors);
    ui.hud.hide();
    ui.hud.setScore('');
    ui.hud.setTimer(null);
    audio.setMusicState('menu');
    audio.setLowHp(0);
    camCtl.reset();
    setRig(false);
    if (!silent) syncInputEnabled();
  }

  // ------------------------------------------------------------------ casting


  function computeAim(e) {
    const yaw = input.state.yaw;
    const pitch = input.state.pitch;
    const cp = Math.cos(pitch);
    aimOrigin.x = e.pos.x; aimOrigin.y = e.pos.y + EYE_HEIGHT; aimOrigin.z = e.pos.z;
    aimDir.x = -Math.sin(yaw) * cp; aimDir.y = Math.sin(pitch); aimDir.z = -Math.cos(yaw) * cp;
  }

  function fizzleLocal() {
    ui.hud.showRune(null, null, false);
    if (game.sim === 'net') game.net.fizzle(); else game.world.fizzle(game.localId);
    rig.playFizzle();
    bus.emit('fx:haptic', { ms: 14 });
  }

  function onDrawEnd(p) {
    if (!inGame() || !p || !p.result) return;
    const result = p.result;
    const e = localEntity();
    if (!e || !e.alive) return;
    if (!result.ok) {
      if (!p.cancelled && result.reason !== 'short') fizzleLocal();
      return;
    }
    const spell = spellForRune(result.runeId);
    if (!spell) { fizzleLocal(); return; }
    if (allowed && allowed.indexOf(spell.id) < 0) {
      bus.emit('game:spellBlocked', { spellId: spell.id });
      ui.toast('That spell is not available here.', 'warn');
      return;
    }
    const can = game.sim === 'offline' ? game.world.canCast(game.localId, spell.id) : { ok: true };
    if (!can.ok) {
      bus.emit('fx:haptic', { pattern: [10, 30, 10] });
      camCtl.addTrauma(0.08);
      ui.hud.showRune(result.runeId, spell.name, true);
      if (can.reason === 'mana') ui.toast('Not enough mana', 'warn');
      else if (can.reason === 'cooldown') ui.toast('Still recharging', 'warn');
      return;
    }
    computeAim(e);
    let r;
    if (game.sim === 'net') r = game.net.castSpell(spell.id, aim); else r = game.world.castSpell(game.localId, spell.id, aim);
    if (!r.ok) {
      if (r.reason === 'mana') ui.toast('Not enough mana', 'warn');
      else if (r.reason === 'cooldown') ui.toast('Still recharging', 'warn');
      return;
    }
    ui.hud.showRune(result.runeId, spell.name, true);
    rig.playCast(spell.color);
    rig.playRecoil(0.5 + (spell.cam ? spell.cam.shake : 0));
    bus.emit('fx:haptic', { ms: 18 });
    save.addStats({ casts: 1 });
    if (!save.isDiscovered(spell.id)) {
      save.discover(spell.id);
      ui.celebrateDiscovery(spell);
      vfx.discoveryBurst(spell.color);
    }
  }

  // ------------------------------------------------------------------ screen feedback + game-level events

  function haptic(p) {
    if (!settings.haptics || !p || typeof navigator === 'undefined' || !navigator.vibrate) return;
    try { navigator.vibrate(p.pattern || p.ms || p); } catch (e) { /* unsupported */ }
  }

  // Overlapping requests keep the strongest scale and the longest duration.
  function slowmo(scale, duration) {
    if (game.sim !== 'offline') return;
    const until = clock + duration;
    if (clock < slowUntil) {
      slowScale = Math.min(slowScale, scale);
      if (until > slowUntil) slowUntil = until;
    } else {
      slowScale = scale;
      slowUntil = until;
    }
  }

  sc.on('input:drawEnd', onDrawEnd);
  sc.on('fx:shake', (p) => { if (inGame()) camCtl.addTrauma(p.amount * 0.9); });
  sc.on('fx:fov', (p) => { if (inGame()) camCtl.kickFov(p.kick); });
  sc.on('fx:chroma', (p) => { chromaV = Math.min(1, Math.max(chromaV, p.amount)); });
  sc.on('fx:flash', (p) => { flashV = Math.min(1, Math.max(flashV, (p.alpha || 0.4) * 0.5)); });
  sc.on('fx:slowmo', (p) => slowmo(p.scale, p.duration));
  sc.on('fx:haptic', haptic);
  sc.on('m:lastKill', () => slowmo(0.25, 1.6));
  sc.on('w:cast', (p) => { intensity = Math.min(1, intensity + (p.casterId === game.localId ? 0.1 : 0.06)); });
  sc.on('w:damage', (p) => {
    const dot = p.kind === 'dot';
    if (p.targetId === game.localId) {
      intensity = Math.min(1, intensity + (dot ? 0.02 : 0.2));
      if (dot) {
        camCtl.addTrauma(0.03);
        return;
      }
      const a = p.amount;
      chromaV = Math.min(1, chromaV + Math.min(0.6, a / 50));
      camCtl.addTrauma(Math.min(0.5, a / 60));
      if (a >= 8) bus.emit('fx:flash', { color: '#ff2a2a', alpha: Math.min(0.5, 0.12 + a / 120) });
      bus.emit('fx:haptic', { ms: Math.min(60, 15 + a) });
    } else if (p.sourceId === game.localId && !dot) {
      bus.emit('fx:haptic', { ms: 8 });
      // Hit-stop: a few frames of slow motion on a heavy connect makes the impact land.
      if (p.amount >= 25) slowmo(0.2, 0.08);
    }
  });
  sc.on('w:death', (p) => {
    if (p.targetId === game.localId) {
      const k = p.killerId && game.view ? game.view.entities.get(p.killerId) : null;
      if (k) camCtl.lookAtKiller(k.pos.x, k.pos.z);
      bus.emit('fx:haptic', { pattern: [60, 40, 120] });
      bus.emit('fx:flash', { color: '#8a0f1c', alpha: 0.8 });
      intensity = 0.15;
    } else if (p.killerId === game.localId) {
      camCtl.addTrauma(0.3);
      camCtl.kickFov(0.25);
      bus.emit('fx:haptic', { pattern: [25, 30, 25] });
      intensity = Math.min(1, intensity + 0.3);
      slowmo(0.35, 0.22);
    }
  });
  sc.on('m:roundStart', () => {
    camCtl.kickFov(0.3);
    camCtl.addTrauma(0.2);
    bus.emit('fx:haptic', { ms: 30 });
  });
  sc.on('m:matchEnd', (p) => {
    const won = p.winnerId === game.localId || (p.winnerTeam && game.view && game.view.entities.get(game.localId) && game.view.entities.get(game.localId).team === p.winnerTeam);
    intensity = won ? 1 : 0;
    bus.emit('fx:flash', { color: won ? '#ffe9a8' : '#22113a', alpha: 0.7 });
    bus.emit('fx:haptic', { pattern: won ? [40, 40, 40, 40, 120] : [200] });
  });
  sc.on('w:respawn', (p) => {
    if (p.id !== game.localId) return;
    needLook = true;
    camCtl.reset();
    camCtl.kickFov(-0.3);
    bus.emit('fx:flash', { color: '#cfe6ff', alpha: 0.7 });
    prev.ok = false;
  });
  sc.on('ui:start', (p) => { startMode(p.mode, p.options); });
  sc.on('ui:quit', quit);
  sc.on('ui:restart', restart);
  sc.on('ui:fullscreen', toggleFullscreen);
  sc.on('input:fullscreen', toggleFullscreen);
  sc.on('ui:pauseRequest', requestPause);
  sc.on('input:pause', requestPause);
  sc.on('ui:resume', () => { paused = false; });
  sc.on('input:firstGesture', () => {
    audio.unlock();
    if (input.isTouch && !fsElement()) {
      enterFullscreen();
      if (!fsRetry) {
        fsRetry = true;
        const retry = () => { window.removeEventListener('touchend', retry, true); if (!fsElement()) enterFullscreen(); };
        window.addEventListener('touchend', retry, true);
      }
    }
  });
  sc.on('ui:screen', (p) => {
    syncInputEnabled();
    // Leaving the multiplayer menus without a match disconnects.
    if (p.name === 'menu' && game.modeId === 'mp' && game.sim !== 'net') quit();
  });
  sc.on('ui:mp', (p) => {
    if (!game.mode && p.action !== 'leave' && !starting) startMode('mp');
  });

  function requestPause() {
    if (!inGame() || ui.screen !== 'none') return;
    ui.showScreen('pause', { restart: game.sim === 'offline' && !!game.mode && game.mode.canRestart !== false });
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && game.sim === 'offline') requestPause();
  });

  // ------------------------------------------------------------------ frame loop

  function projectToScreen(pos, out) {
    projV.set(pos.x, pos.y, pos.z).project(camera);
    out.x = (projV.x * 0.5 + 0.5) * window.innerWidth;
    out.y = (-projV.y * 0.5 + 0.5) * window.innerHeight;
    out.visible = projV.z < 1 && projV.z > -1;
    return out;
  }

  ui.hud.setContext({
    project: projectToScreen,
    getLocalId: () => game.localId,
    getYaw: () => input.state.yaw,
  });
  audio.getEntityPos = (id) => {
    const v = game.view;
    const e = v ? v.entities.get(id) : null;
    return e ? e.pos : null;
  };

  function applyLocalInput(world) {
    const s = input.state;
    inputState.mx = s.mx; inputState.mz = s.mz; inputState.jump = s.jump; inputState.yaw = s.yaw; inputState.pitch = s.pitch;
    world.setInput(game.localId, inputState);
  }

  function offlineTick() {
    const world = game.world;
    applyLocalInput(world);
    const e = world.entities.get(game.localId);
    if (e) { prev.x = e.pos.x; prev.y = e.pos.y; prev.z = e.pos.z; prev.ok = true; }
    visuals.capture(world);
    bots.forEach((b) => b.update(LOCAL_DT));
    world.step(LOCAL_DT);
  }

  function frame(nowMs) {
    if (disposed) return;
    raf = requestAnimationFrame(frame);
    let dt = (nowMs - lastMs) / 1000;
    lastMs = nowMs;
    if (!(dt > 0)) dt = 0.001;
    if (dt > 0.1) dt = 0.1;
    clock += dt;

    input.update(dt);
    gesture.update(dt);
    perf.frame(dt * 1000);

    const sim = game.sim;
    let vdt = dt;
    let alpha = 1;
    let simDt = 0;
    drawModeV += ((input.state.drawing ? 1 : 0) - drawModeV) * (1 - Math.exp(-dt * 10));

    if (sim === 'offline') {
      paused = ui.screen !== 'none';
      const slow = clock < slowUntil ? slowScale : 1;
      const target = paused ? 0 : Math.min(slow, input.state.drawing ? DRAW_TIME_SCALE : 1);
      timeScale += (target - timeScale) * (1 - Math.exp(-dt * 14));
      if (paused) timeScale = 0;
      vdt = dt * timeScale;
      const n = paused ? 0 : stepper.advance(vdt);
      for (let i = 0; i < n; i++) offlineTick();
      alpha = paused ? 1 : stepper.alpha;
      simDt = n * LOCAL_DT;
      if (game.mode && simDt > 0) game.mode.update(simDt);
      game.world.localId = game.localId;
    } else if (sim === 'net') {
      const net = game.net;
      net.update(dt);
      game.view = net.view;
      game.localId = net.localId;
      net.view.localId = net.localId;
      const n = netStepper.advance(dt);
      for (let i = 0; i < n; i++) {
        const s = input.state;
        netInput.mx = s.mx; netInput.mz = s.mz; netInput.jump = s.jump; netInput.yaw = s.yaw; netInput.pitch = s.pitch;
        if (net.inMatch) net.sendInput(netInput, NET_INPUT_DT);
      }
      if (game.mode) game.mode.update(dt);
    } else if (game.mode && game.mode.update) {
      game.mode.update(dt);
    }

    const view = game.view || EMPTY_VIEW;
    const e = game.sim !== 'none' ? localEntity() : null;
    if (needLook && e) { needLook = false; input.setLook(e.yaw, 0); }

    // Camera + view model
    if (e) {
      let px = e.pos.x, py = e.pos.y, pz = e.pos.z;
      if (sim === 'offline' && prev.ok && alpha < 1) {
        const ddx = px - prev.x, ddz = pz - prev.z;
        if (ddx * ddx + ddz * ddz < 4) {
          px = prev.x + ddx * alpha;
          py = prev.y + (py - prev.y) * alpha;
          pz = prev.z + ddz * alpha;
        }
      }
      const yaw = input.state.yaw;
      let pitch = input.state.pitch;
      if (pitch > PITCH_LIMIT) pitch = PITCH_LIMIT; else if (pitch < -PITCH_LIMIT) pitch = -PITCH_LIMIT;
      camCtl.setDrawFocus(drawModeV);
      camCtl.follow(vdt > 0 ? vdt : dt, clock, e, px, py, pz, yaw, pitch, rig, view);
      rigState.moveSpeed = Math.sqrt(e.vel.x * e.vel.x + e.vel.z * e.vel.z);
      rigState.drawing = input.state.drawing;
      rigState.onGround = e.onGround;
      rigState.drawX = (gesture.cursorX / window.innerWidth) * 2 - 1;
      rigState.drawY = (gesture.cursorY / window.innerHeight) * 2 - 1;
      setRig(e.alive);
      // The rig's recoil spring is explicit Euler: keep its step below the stability limit on slow frames.
      rig.update(dt > 1 / 30 ? 1 / 30 : dt, clock, rigState);
      camCtl.applyRigPush(rig);
      if (camCtl.rigPush > 0.002) rig.group.updateMatrixWorld(true);
    } else {
      camCtl.orbit(dt, clock);
    }

    visuals.sync(view, alpha, vdt, clock, game.sim !== 'none' ? game.localId : null, gfx.quality);
    d.arena.update(dt, clock);
    vfx.update(vdt, clock);

    // Audio
    audio.setListener(camera.position.x, camera.position.y, camera.position.z, camera.rotation.y);
    intensity = Math.max(0, intensity - dt * 0.18);
    audio.setIntensity(game.sim !== 'none' ? intensity : 0);
    const hpFrac = e && e.alive ? e.hp / (e.maxHp || 100) : 1;
    const lowTarget = e && e.alive && hpFrac < 0.3 ? (0.3 - hpFrac) / 0.3 : 0;
    lowHpV += (lowTarget - lowHpV) * (1 - Math.exp(-dt * 4));
    audio.setLowHp(lowHpV);
    if (lowHpV > 0.2) {
      pulseT -= dt;
      if (pulseT <= 0) { pulseT = 1.05 - 0.5 * lowHpV; camCtl.kickFov(0.05 * lowHpV); camCtl.addTrauma(0.03 * lowHpV); }
    } else pulseT = 0;
    audio.update(dt);

    // Screen effects consumed by gfx every render
    chromaV *= Math.exp(-dt * 4.5);
    flashV = Math.max(0, flashV - dt * 3);
    const fx = gfx.fx;
    fx.chroma = chromaV;
    fx.flash = flashV;
    fx.lowHp = lowHpV;
    fx.drawMode = sim === 'none' ? 0 : drawModeV;
    fx.vignette = 0.18 * fx.drawMode;

    ui.hud.update(dt, e, view);
    gfx.render(dt, clock);
    if (pendingEnd) { pendingEnd = false; quit(); }
  }

  // ------------------------------------------------------------------ boot / dispose

  function run() {
    lastMs = performance.now();
    raf = requestAnimationFrame(frame);
  }

  Object.assign(game, {
    start: startMode, quit, restart, showMenu, toggleFullscreen, requestPause, attachNet, detachNet, run,
    localEntity,
    /** Headless fast-forward for soak tests: offline sim + visuals + vfx without rendering. Returns simulated seconds. */
    advance(seconds) {
      if (game.sim !== 'offline') return 0;
      const step = 2 * LOCAL_DT;
      let t = 0;
      while (t < seconds && game.sim === 'offline' && !paused && ui.screen === 'none') {
        offlineTick(); offlineTick();
        if (game.mode) game.mode.update(step);
        clock += step;
        game.world.localId = game.localId;
        visuals.sync(game.view || EMPTY_VIEW, 1, step, clock, game.localId, gfx.quality);
        vfx.update(step, clock);
        t += step;
      }
      return t;
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(raf);
      stopMode();
      sc.dispose();
    },
  });
  // Object.assign would freeze getters into plain values, so define them explicitly.
  Object.defineProperties(game, {
    clock: { get: () => clock, enumerable: true },
    timeScale: { get: () => timeScale, enumerable: true },
  });
  return game;
}
