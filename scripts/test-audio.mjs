// Node test for src/audio with a strict mock AudioContext. Usage: node scripts/test-audio.mjs
import assert from 'node:assert/strict';
import { Bus } from '../src/core/bus.js';
import { SPELLS } from '../src/shared/spells.js';
import { createAudio } from '../src/audio/index.js';
import { PRESETS } from '../src/audio/sfx.js';

// ---- strict mock (throws where browsers throw) ----
class Param {
  constructor(v = 0) { this.value = v; this.target = v; }
  _t(t) { if (!Number.isFinite(t) || t < 0) throw new RangeError('bad time ' + t); }
  _v(v) { if (!Number.isFinite(v)) throw new TypeError('non-finite value ' + v); }
  setValueAtTime(v, t) { this._v(v); this._t(t); this.value = v; return this; }
  linearRampToValueAtTime(v, t) { this._v(v); this._t(t); return this; }
  exponentialRampToValueAtTime(v, t) { this._v(v); this._t(t); if (v <= 0) throw new RangeError('exp ramp to ' + v); return this; }
  setTargetAtTime(v, t, tc) { this._v(v); this._t(t); if (!(tc > 0)) throw new RangeError('timeConstant'); this.target = v; return this; }
  cancelScheduledValues(t) { this._t(t); return this; }
}
class MockNode {
  constructor(ctx) { this.ctx = ctx; this.disconnected = false; ctx.nodes.push(this); }
  connect(t) { assert.ok(t, 'connect target'); this.disconnected = false; return t; }
  disconnect() { this.disconnected = true; }
}
class MockSource extends MockNode {
  constructor(ctx) { super(ctx); this.frequency = new Param(440); this.detune = new Param(0); this.started = false; this.stopAt = Infinity; this.ended = false; this.onended = null; }
  start(when = 0, offset = 0) { assert.ok(!this.started, 'start twice'); assert.ok(Number.isFinite(when) && Number.isFinite(offset) && offset >= 0); this.started = true; this.ctx.live.push(this); }
  stop(when = 0) { assert.ok(this.started, 'stop before start'); assert.ok(Number.isFinite(when)); this.stopAt = Math.min(this.stopAt, when); }
}
class MockCtx {
  constructor() {
    this.nodes = []; this.live = []; this.currentTime = 0; this.sampleRate = 48000; this.state = 'suspended'; this.closed = false;
    this.destination = new MockNode(this);
  }
  resume() { this.state = 'running'; return Promise.resolve(); }
  suspend() { this.state = 'suspended'; return Promise.resolve(); }
  close() { this.closed = true; this.state = 'closed'; return Promise.resolve(); }
  advance(dt) {
    this.currentTime += dt;
    if (this.live.length === 0) return;
    const keep = [];
    const done = [];
    for (const s of this.live) (this.currentTime >= s.stopAt ? done : keep).push(s);
    this.live = keep;
    for (const s of done) { s.ended = true; if (s.onended) s.onended(); }
  }
  createGain() { const n = new MockNode(this); n.gain = new Param(1); return n; }
  createOscillator() { const n = new MockSource(this); n.type = 'sine'; return n; }
  createBufferSource() { const n = new MockSource(this); n.buffer = null; n.loop = false; return n; }
  createBiquadFilter() { const n = new MockNode(this); n.type = 'lowpass'; n.frequency = new Param(350); n.Q = new Param(1); n.gain = new Param(0); return n; }
  createStereoPanner() { const n = new MockNode(this); n.pan = new Param(0); return n; }
  createDelay() { const n = new MockNode(this); n.delayTime = new Param(0); return n; }
  createWaveShaper() { const n = new MockNode(this); n.curve = null; return n; }
  createConvolver() { const n = new MockNode(this); n.buffer = null; return n; }
  createDynamicsCompressor() { const n = new MockNode(this); for (const k of ['threshold', 'knee', 'ratio', 'attack', 'release']) n[k] = new Param(0); return n; }
  createBuffer(ch, len, sr) {
    const data = Array.from({ length: ch }, () => new Float32Array(len));
    return { numberOfChannels: ch, length: len, sampleRate: sr, duration: len / sr, getChannelData: (i) => data[i] };
  }
}

const settings = { master: 0.8, music: 0.5, sfx: 0.85, muted: false };
const bus = new Bus();
let ctx = null;
const audio = createAudio({ bus, settings, contextFactory: () => (ctx = new MockCtx()) });
const pos = (x, z) => ({ x, y: 0, z });
audio.setLocalId('me');
audio.getEntityPos = (id) => (id === 'me' ? pos(0, 0) : id === 'bot' ? pos(5, -4) : null);

// 1. silent no-op before unlock
audio.play('fireCast');
audio.update(0.016);
bus.emit('w:cast', { casterId: 'me', spellId: 'fireball', origin: pos(0, 0), dir: pos(0, -1) });
assert.equal(ctx, null, 'no context before unlock');

// 2. unlock (idempotent)
assert.ok(audio.unlock());
assert.ok(audio.unlock());
audio.setMusicState('game');
audio.update(0.016);
const persistent = ctx.nodes.length;
audio.setListener(0, 1.6, 0, 0.4);

// 3. every preset + every spell sfx name + unknown names
const names = new Set(Object.keys(PRESETS));
for (const s of Object.values(SPELLS)) for (const n of Object.values(s.sfx || {})) names.add(n);
for (const n of names) assert.ok(PRESETS[n], 'missing preset ' + n);
for (const n of [...names, 'someNewSpellSfx', '']) {
  audio.play(n, { x: 6, y: 1, z: -8, volume: 0.9, pitch: 1.1, dur: 1.5 });
  audio.play(n, { local: true });
  ctx.advance(0.3);
  audio.update(0.3);
}

// 4. every wired event
const E = (t, p) => bus.emit(t, p);
const origin = pos(1, 1), dir = pos(0, -1);
for (const spellId of Object.keys(SPELLS)) {
  E('w:cast', { casterId: 'bot', spellId, origin, dir });
  E('w:cast', { casterId: 'me', spellId, origin, dir });
  E('w:projSpawn', { id: 1, spellId, ownerId: 'bot', pos: origin, vel: dir });
  for (const kind of ['entity', 'world', 'shield', 'wall', 'reflect', 'expire']) E('w:projHit', { id: 1, spellId, ownerId: 'bot', pos: origin, normal: dir, targetId: null, kind });
  E('w:zoneSpawn', { id: 2, kind: spellId === 'meteor' ? 'meteor' : 'wall', spellId, ownerId: 'bot', pos: origin, yaw: 0, radius: 3, width: 6, height: 3, duration: 5, delay: 1.4 });
  for (const reason of ['expire', 'destroyed', 'impact']) E('w:zoneEnd', { id: 2, kind: 'wall', spellId, pos: origin, reason });
  E('w:beam', { casterId: 'bot', spellId, from: origin, to: pos(0, -9), targetId: 'me' });
  E('w:cone', { casterId: 'bot', spellId, origin, dir, range: 11, angle: 1 });
  E('w:nova', { casterId: 'bot', spellId, pos: origin, radius: 7, duration: 0.5 });
  ctx.advance(0.4); audio.update(0.4);
}
E('w:zoneHit', { id: 2, kind: 'wall', pos: origin, amount: 5 });
E('w:beamStart', { id: 7, spellId: 'drain', casterId: 'bot', targetId: 'me', duration: 2 });
ctx.advance(0.5); audio.update(0.5);
assert.equal(audio.debug.engine.sfxVoices.some((v) => v.end > ctx.currentTime + 1), true, 'drain loop alive during beam');
E('w:beamEnd', { id: 7, spellId: 'drain', casterId: 'bot', targetId: 'me' });
for (const kind of ['shield', 'mirror']) E('w:shieldHit', { targetId: 'me', kind, amount: 12, pos: origin, broken: true });
E('w:blink', { id: 'bot', from: origin, to: pos(3, 3) });
E('w:damage', { targetId: 'me', sourceId: 'bot', spellId: 'fireball', amount: 20, absorbed: 0, pos: origin, hpAfter: 80, kind: 'direct' });
E('w:damage', { targetId: 'me', sourceId: 'bot', spellId: 'fireball', amount: 3, absorbed: 0, pos: origin, hpAfter: 77, kind: 'dot' });
E('w:damage', { targetId: 'me', sourceId: 'bot', spellId: 'poisonnova', amount: 3, absorbed: 0, pos: origin, hpAfter: 74, kind: 'dot' });
E('w:damage', { targetId: 'me', sourceId: null, spellId: null, amount: 9, absorbed: 0, pos: origin, hpAfter: 65, kind: 'lava' });
E('w:damage', { targetId: 'bot', sourceId: 'me', spellId: 'fireball', amount: 20, absorbed: 0, pos: origin, hpAfter: 80, kind: 'direct' });
E('w:heal', { targetId: 'me', sourceId: 'me', amount: 3, hpAfter: 90 });
E('w:death', { targetId: 'bot', killerId: 'me', spellId: 'fireball', pos: origin, ringOut: false });
E('w:death', { targetId: 'me', killerId: null, spellId: null, pos: origin, ringOut: true });
E('w:respawn', { id: 'me', pos: origin });
E('w:fizzle', { casterId: 'me' });
E('w:shield', { targetId: 'me', kind: 'shield', on: true });
E('gesture:result', { ok: true, runeId: 'circle', score: 0.9 });
E('gesture:result', { ok: false, runeId: null, score: 0.2 });
E('progress:discovered', { spellId: 'icewall' });
for (const n of [3, 2, 1, 0]) E('m:countdown', { n });
E('m:roundEnd', { round: 1, winnerId: 'me', winnerTeam: null, scores: [] });
E('m:roundEnd', { round: 2, winnerId: 'bot', winnerTeam: null, scores: [] });
E('m:matchEnd', { winnerId: 'me', winnerTeam: null, scores: [], stats: {} });
E('m:matchEnd', { winnerId: null, winnerTeam: 1, scores: [], stats: {} });
for (const name of ['click', 'hover', 'open', 'close', 'error', 'uiClick', 'mystery']) E('ui:sound', { name });
settings.muted = true;
E('settings:changed', { key: 'muted', value: true });
assert.equal(audio.debug.engine.master.gain.target, 0, 'muted zeroes master');
settings.muted = false;
E('settings:changed', { key: 'master', value: 0.8 });
assert.ok(audio.debug.engine.master.gain.target > 0);
ctx.advance(0.3); audio.update(0.3);

// 5. voice cap: every distinct preset at once
for (let k = 0; k < 4; k++) for (const n of names) audio.play(n, { x: k, y: 0, z: -k });
const eng = audio.debug.engine;
assert.ok(eng.sfxVoices.length <= eng.maxSfx, 'active voices ' + eng.sfxVoices.length);
assert.ok(eng.peakSfx <= eng.maxSfx, 'peak voices ' + eng.peakSfx);
ctx.advance(0.5); audio.update(0.5);

// 6. 120 s simulation with intensity sweeps, low hp, random combat spam
let maxLive = 0, seed = 5;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const nameList = [...names];
const dt = 1 / 60;
for (let i = 0; i < 120 * 60; i++) {
  const t = i * dt;
  audio.setIntensity(0.5 + 0.5 * Math.sin(t / 9));
  audio.setLowHp(t > 40 && t < 80 ? 0.9 : 0);
  if (t > 60 && t < 70) audio.setMusicState('menu'); else audio.setMusicState('game');
  audio.setListener(Math.sin(t) * 5, 1.6, Math.cos(t) * 5, t * 0.3);
  if (i % 4 === 0) audio.play(nameList[Math.floor(rnd() * nameList.length)], { x: rnd() * 40 - 20, y: 0, z: rnd() * 40 - 20 });
  if (i % 30 === 0) E('w:cast', { casterId: 'bot', spellId: 'fireball', origin, dir });
  ctx.advance(dt);
  audio.update(dt);
  if (ctx.live.length > maxLive) maxLive = ctx.live.length;
}
assert.ok(eng.peakSfx <= eng.maxSfx, 'peak voices after sim ' + eng.peakSfx);
assert.ok(maxLive < 600, 'live sources bounded: ' + maxLive);

// 7. everything cleans up
audio.setMusicState('off');
audio.setLowHp(0);
for (let i = 0; i < 12 * 60; i++) { ctx.advance(dt); audio.update(dt); }
assert.equal(eng.sfxVoices.length, 0, 'sfx voices left');
assert.equal(eng.musicVoices.length, 0, 'music voices left');
const leaked = ctx.nodes.slice(persistent).filter((n) => !n.disconnected);
assert.equal(leaked.length, 0, 'leaked nodes: ' + leaked.length);
assert.equal(ctx.live.filter((s) => ctx.nodes.indexOf(s) >= persistent).length, 0, 'voice sources left running');

// 8. dispose
audio.dispose();
audio.dispose();
assert.ok(ctx.closed, 'context closed');
assert.equal(bus.listenerCount(), 0, 'bus listeners left');
audio.play('fireCast');
E('w:cast', { casterId: 'me', spellId: 'fireball', origin, dir });

// 9. no WebAudio available
const bus2 = new Bus();
const dead = createAudio({ bus: bus2, settings, contextFactory: () => null });
assert.equal(dead.unlock(), false);
dead.play('fireCast'); dead.update(0.016); dead.setMusicState('game'); dead.setIntensity(1);
bus2.emit('w:cast', { casterId: 'x', spellId: 'fireball', origin, dir });
dead.dispose();

console.log('audio test OK: ' + names.size + ' presets, peak voices ' + eng.peakSfx + ', max live sources ' + maxLive + ', persistent nodes ' + persistent);
