// RUNE DUEL audio: all-synthesized WebAudio. createAudio({ bus, settings, contextFactory? }) -> audio.
// Everything is a silent no-op until unlock() succeeds, and when WebAudio is unavailable.
import { SPELLS } from '../shared/spells.js';
import { Engine } from './synth.js';
import { Music } from './music.js';
import { PRESETS, presetFor } from './sfx.js';

const UI_NAMES = { click: 'uiClick', hover: 'uiHover', open: 'uiOpen', close: 'uiClose', error: 'uiError' };

export function createAudio({ bus, settings, contextFactory } = {}) {
  const engine = new Engine({ settings, contextFactory });
  const music = new Music(engine);
  const scope = bus && bus.scope ? bus.scope() : null;
  const beamLoops = new Map();
  const o = { x: undefined, y: 0, z: 0, volume: 1, pitch: 1, local: false, dur: 0 };
  let localId = null, localTeam = null, lowHp = 0, hbTimer = 0, disposed = false;

  const audio = {
    /** Integrator assigns: (id) -> {x,y,z} | null. */
    getEntityPos: null,
    presetNames: Object.keys(PRESETS),
    debug: { engine, music },

    unlock() {
      if (disposed) return false;
      const ok = engine.unlock();
      if (ok) engine.applySettings(false);
      return ok;
    },

    update(dt) {
      if (disposed || !engine.unlocked) return;
      if (!(dt > 0)) dt = 0.016;
      if (dt > 0.25) dt = 0.25;
      engine.update(dt);
      music.update(dt);
      if (lowHp > 0.05) {
        hbTimer -= dt;
        if (hbTimer <= 0) {
          hbTimer = 1.05 - 0.5 * lowHp;
          audio.play('heartbeat', { volume: 0.4 + 0.6 * lowHp, pitch: 1 - 0.1 * lowHp, local: true });
        }
      } else hbTimer = 0;
    },

    setListener(x, y, z, yaw) {
      const L = engine.listener;
      L.x = x; L.y = y; L.z = z; L.yaw = yaw || 0;
    },
    setIntensity(v) { music.setIntensity(v); },
    setMusicState(s) { music.setState(s); },
    setLowHp(v) { lowHp = v > 1 ? 1 : v < 0 ? 0 : v; },
    setLocalId(id) { localId = id; },
    setLocalTeam(t) { localTeam = t; },

    /** Play a preset. opts: { x, y, z, volume, pitch, local, dur }. Returns a stoppable voice or null. */
    play(name, opts) {
      if (disposed || !engine.unlocked) return null;
      const src = opts || null;
      o.x = src ? src.x : undefined;
      o.y = src && src.y !== undefined ? src.y : 0;
      o.z = src && src.z !== undefined ? src.z : 0;
      o.volume = src && src.volume !== undefined ? src.volume : 1;
      o.pitch = src && src.pitch !== undefined ? src.pitch : 1;
      o.local = !!(src && src.local);
      o.dur = src && src.dur ? src.dur : 0;
      if (o.x === undefined) o.local = true;
      try { return engine.spawn(name, presetFor(name), o); } catch (e) { return null; }
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      if (scope) scope.dispose();
      beamLoops.clear();
      music.dispose();
      engine.dispose();
    },
  };

  // Play at an entity (centred + louder when it is the local player) or at a fallback point.
  function at(name, id, p, volume, pitch, dur) {
    const mine = id !== null && id !== undefined && id === localId;
    let pos = p;
    if (!mine && id !== null && id !== undefined && audio.getEntityPos) pos = audio.getEntityPos(id) || p;
    const base = {
      x: mine || !pos ? undefined : pos.x, y: pos ? pos.y : 0, z: pos ? pos.z : 0,
      volume: (volume === undefined ? 1 : volume) * (mine ? 1.2 : 1), pitch: pitch || 1, local: mine || !pos, dur: dur || 0,
    };
    return audio.play(name, base);
  }
  const spellSfx = (spellId, slot) => { const s = SPELLS[spellId]; return s && s.sfx ? s.sfx[slot] : null; };

  if (scope) {
    scope.on('settings:changed', (e) => {
      if (!e || engine.disposed) return;
      const k = e.key;
      if (k === 'master' || k === 'music' || k === 'sfx' || k === 'muted') engine.applySettings(false);
    });
    scope.on('w:cast', (e) => {
      const n = spellSfx(e.spellId, 'cast');
      if (n) at(n, e.casterId, e.origin);
    });
    scope.on('w:fizzle', (e) => at('fizzle', e.casterId, null));
    scope.on('w:projSpawn', (e) => {
      const s = SPELLS[e.spellId];
      if (s && s.type === 'projectile' && s.sfx && s.sfx.travel) at(s.sfx.travel, null, e.pos, 0.8);
    });
    scope.on('w:projHit', (e) => {
      const k = e.kind;
      if (k === 'shield') at('shieldHit', null, e.pos);
      else if (k === 'reflect') at('mirrorReflect', null, e.pos);
      else if (k === 'wall') at('iceShatter', null, e.pos, 0.5);
      else {
        const n = spellSfx(e.spellId, 'impact');
        if (n) at(n, null, e.pos, k === 'expire' ? 0.6 : 1);
      }
    });
    scope.on('w:zoneSpawn', (e) => {
      if (e.spellId === 'meteor' || e.kind === 'meteor') {
        const n = spellSfx('meteor', 'travel');
        if (n) at(n, null, e.pos, 1, 1, e.delay);
      }
    });
    scope.on('w:zoneEnd', (e) => {
      if (e.reason === 'impact') {
        const n = spellSfx(e.spellId, 'impact');
        if (n) at(n, null, e.pos);
      } else if (e.reason === 'destroyed') at('iceShatter', null, e.pos);
    });
    scope.on('w:zoneHit', (e) => at('iceShatter', null, e.pos, 0.35, 1.3));
    scope.on('w:beam', (e) => at(spellSfx(e.spellId, 'impact') || 'boltImpact', null, e.to));
    scope.on('w:beamStart', (e) => {
      const n = spellSfx(e.spellId, 'travel');
      if (!n) return;
      const v = at(n, e.casterId, null, 1, 1, e.duration || 2);
      if (v) beamLoops.set(e.id, v);
    });
    scope.on('w:beamEnd', (e) => {
      const v = beamLoops.get(e.id);
      if (v) { v.stop(0.15); beamLoops.delete(e.id); }
      const n = spellSfx(e.spellId, 'impact');
      if (n) at(n, e.targetId !== undefined ? e.targetId : null, null);
    });
    scope.on('w:shieldHit', (e) => {
      at(e.kind === 'mirror' ? 'mirrorReflect' : 'shieldHit', null, e.pos, 0.6 + Math.min(0.6, (e.amount || 0) / 40));
      if (e.broken) at('iceShatter', null, e.pos, 0.6, 1.5);
    });
    scope.on('w:blink', (e) => at('blinkArrive', null, e.to));
    scope.on('w:nova', (e) => at('poisonTick', null, e.pos, 0.6, 0.6));
    scope.on('w:cone', (e) => {
      const r = (e.range || 8) * 0.5;
      const d = e.dir || { x: 0, y: 0, z: 0 };
      const p = e.origin ? { x: e.origin.x + d.x * r, y: e.origin.y + d.y * r, z: e.origin.z + d.z * r } : null;
      at('windHit', null, p, 0.8);
    });
    scope.on('w:damage', (e) => {
      const mine = e.targetId === localId;
      if (mine) {
        if (e.kind === 'dot') {
          const s = SPELLS[e.spellId];
          const st = s && s.dot ? s.dot.status : '';
          at(st === 'poison' ? 'poisonTick' : 'burnTick', null, null);
        } else if (e.amount > 0.5) at('hurt', null, null, Math.min(1.3, 0.6 + e.amount / 40));
      } else if (e.sourceId === localId && e.kind === 'direct' && e.amount > 0) at('hitMarker', null, null);
    });
    scope.on('w:heal', (e) => { if (e.targetId === localId) at('healTick', null, null); });
    scope.on('w:death', (e) => {
      at('death', e.targetId, e.pos);
      if (e.killerId === localId && e.targetId !== localId) at('killConfirm', null, null);
    });
    scope.on('w:respawn', (e) => at('respawn', e.id, e.pos));
    scope.on('gesture:result', (e) => { if (e && e.ok) at('runeOk', null, null, 1); });
    scope.on('progress:discovered', () => at('discovery', null, null));
    scope.on('m:countdown', (e) => at('countdown', null, null, 1, e.n === 0 ? 1.6 : 1));
    const won = (winnerId, winnerTeam) => (winnerId !== null && winnerId !== undefined ? winnerId === localId
      : winnerTeam !== null && winnerTeam !== undefined ? (localTeam === null || winnerTeam === localTeam) : false);
    scope.on('m:roundEnd', (e) => at(won(e.winnerId, e.winnerTeam) ? 'roundWin' : 'roundLose', null, null));
    scope.on('m:matchEnd', (e) => at(won(e.winnerId, e.winnerTeam) ? 'victory' : 'defeat', null, null));
    scope.on('ui:sound', (e) => {
      const n = e && e.name;
      if (n) at(UI_NAMES[n] || n, null, null);
    });
  }

  return audio;
}
