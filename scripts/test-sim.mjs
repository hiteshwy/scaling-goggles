// Node test for the shared simulation: node scripts/test-sim.mjs
import assert from 'node:assert/strict';
import { World, SIM_VERSION } from '../src/shared/world.js';
import { Match } from '../src/shared/match.js';
import { stepMovement } from '../src/shared/movement.js';
import { SPELLS, SPELL_IDS } from '../src/shared/spells.js';
import { ARENA } from '../src/shared/arena.js';
import { KILL_Y } from '../src/shared/constants.js';

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('  ok   ' + name);
  } catch (err) {
    console.error('  FAIL ' + name);
    console.error(err);
    process.exitCode = 1;
  }
}

function mkWorld(rules) {
  const events = [];
  const w = new World({ emit: (type, payload) => events.push({ type, payload }), rules });
  w.events = events;
  return w;
}
const evs = (w, type) => w.events.filter((e) => e.type === type).map((e) => e.payload);
function run(w, seconds, hz = 60) {
  const n = Math.round(seconds * hz);
  for (let i = 0; i < n; i++) w.step(1 / hz);
}
function duel(rules) {
  const w = mkWorld(rules);
  const a = w.addEntity({ id: 'A', name: 'A', pos: { x: 0, y: 0, z: 5 }, yaw: 0 });
  const b = w.addEntity({ id: 'B', name: 'B', pos: { x: 0, y: 0, z: -3 }, yaw: Math.PI });
  return { w, a, b };
}
function mulberry(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg || ''} expected ${b} +-${eps}, got ${a}`);

console.log('sim version', SIM_VERSION);

test('fireball: damage, burn, stats, events', () => {
  const { w, a, b } = duel();
  assert.deepEqual(w.castSpell('A', 'fireball'), { ok: true });
  run(w, 0.5);
  near(b.hp, 80, 0.01, 'direct hit');
  assert.ok(b.burnTime > 0, 'burning');
  assert.equal(a.stats.casts, 1);
  assert.equal(a.stats.hits, 1);
  assert.equal(a.stats.damageDealt, 20);
  assert.ok(evs(w, 'w:projSpawn').length === 1);
  assert.ok(evs(w, 'w:projHit').some((p) => p.kind === 'entity' && p.targetId === 'B'));
  assert.ok(evs(w, 'w:status').some((s) => s.status === 'burn' && s.on));
  run(w, 3.5);
  near(b.hp, 80 - 9, 0.6, 'burn 3 dps for 3 s');
  assert.ok(evs(w, 'w:damage').some((d) => d.kind === 'dot'));
  assert.ok(evs(w, 'w:status').some((s) => s.status === 'burn' && !s.on));
  assert.equal(w.projectiles.size, 0);
});

test('fireball aims convergently and splash has falloff', () => {
  const { w, b } = duel();
  const c = w.addEntity({ id: 'C', pos: { x: 1.5, y: 0, z: -3 }, yaw: 0 });
  w.castSpell('A', 'fireball');
  run(w, 0.5);
  assert.ok(b.hp < 100 && c.hp < 100 && c.hp > b.hp, 'splash hurts neighbour less');
});

test('fireball explodes on pillars and ground', () => {
  const w = mkWorld();
  w.addEntity({ id: 'A', pos: { x: 5, y: 0, z: 3.827 }, yaw: -Math.PI / 2 });
  w.castSpell('A', 'fireball');
  run(w, 1);
  assert.ok(evs(w, 'w:projHit').some((p) => p.kind === 'world'));
  assert.equal(w.projectiles.size, 0);
});

test('heal restores 30 HP over ~1.5 s', () => {
  const { w, a } = duel();
  a.hp = 50;
  w.castSpell('A', 'heal');
  run(w, 0.75);
  assert.ok(a.hp > 60 && a.hp < 70, 'half way ' + a.hp);
  run(w, 1);
  near(a.hp, 80, 0.01);
  near(a.stats.healed, 30, 0.01);
  assert.ok(evs(w, 'w:heal').length >= 3);
});

test('shield absorb math: excess passes through, then shield breaks', () => {
  const { w, b } = duel();
  w.castSpell('B', 'shield');
  assert.equal(b.shieldHp, 40);
  assert.ok(evs(w, 'w:shield').some((s) => s.on && s.kind === 'shield'));
  w.castSpell('A', 'fireball');
  run(w, 0.4);
  near(b.hp, 100, 0.01, 'fully absorbed');
  near(b.shieldHp, 20, 0.01);
  assert.ok(evs(w, 'w:shieldHit').some((s) => s.amount === 20 && !s.broken));
  b.shieldHp = 15;
  w.castSpell('A', 'fireball');
  w.rules.noCooldowns = true;
  w.castSpell('A', 'fireball');
  run(w, 0.5);
  assert.equal(b.shieldHp, 0);
  assert.ok(evs(w, 'w:shieldHit').some((s) => s.broken));
  assert.ok(b.hp <= 95.001, 'excess damage got through ' + b.hp);
  const d = evs(w, 'w:damage').find((x) => x.absorbed === 15);
  assert.ok(d && Math.abs(d.amount - 5) < 1e-6, 'absorbed 15 / 5 through');
  run(w, 4);
  assert.equal(b.shieldTime, 0);
});

test('shield expires after 3 s', () => {
  const { w, a } = duel();
  w.castSpell('A', 'shield');
  run(w, 2.9);
  assert.ok(a.shieldHp > 0);
  run(w, 0.3);
  assert.equal(a.shieldHp, 0);
  assert.ok(evs(w, 'w:shield').some((s) => !s.on));
});

test('mirror reflects projectiles with ownership transfer', () => {
  const { w, a, b } = duel();
  w.castSpell('B', 'mirror');
  assert.ok(b.mirrorTime > 1.5);
  w.castSpell('A', 'fireball');
  run(w, 1);
  assert.ok(evs(w, 'w:projHit').some((p) => p.kind === 'reflect' && p.targetId === 'B'));
  assert.ok(evs(w, 'w:shieldHit').some((s) => s.kind === 'mirror'));
  near(b.hp, 100, 0.01, 'mirror owner unharmed');
  assert.ok(a.hp < 100, 'caster hit by own reflected fireball');
  assert.ok(evs(w, 'w:projHit').some((p) => p.kind === 'entity' && p.ownerId === 'B' && p.targetId === 'A'));
  run(w, 2);
  assert.equal(b.mirrorTime, 0);
});

test('mirror reflects lightning and blocks drain lock', () => {
  const { w, a, b } = duel();
  w.castSpell('B', 'mirror');
  w.castSpell('A', 'lightning');
  near(b.hp, 100, 0.01);
  near(a.hp, 74, 0.01, 'reflected bolt');
  w.castSpell('A', 'drain');
  assert.equal(w.beams.size, 0, 'no lock on mirror');
});

test('wind push: knockback and projectile deflection', () => {
  const { w, a, b } = duel();
  b.pos.z = 1;
  b.pos.x = 0;
  w.castSpell('A', 'windpush');
  assert.ok(b.vel.z < -8, 'knocked away ' + b.vel.z);
  run(w, 0.6);
  assert.ok(b.pos.z < 0.2, 'pushed back');
  assert.ok(b.hp < 100);
  // deflection
  const t = duel();
  t.b.pos.z = -8;
  t.w.castSpell('B', 'fireball');
  run(t.w, 0.12);
  assert.equal(t.w.projectiles.size, 1);
  const p = [...t.w.projectiles.values()][0];
  assert.equal(p.ownerId, 'B');
  t.a.pos.z = 4;
  t.w.castSpell('A', 'windpush');
  assert.equal(p.ownerId, 'A', 'ownership transferred');
  assert.ok(p.vel.z < 0, 'now flying away from A');
  assert.ok(evs(t.w, 'w:projHit').some((e) => e.kind === 'reflect'));
  void a;
});

test('ring-out kills with kill credit, and without', () => {
  const { w, a, b } = duel();
  w.castSpell('A', 'fireball');
  run(w, 0.4);
  b.pos.x = 23.2;
  b.pos.z = 0;
  b.vel.x = 9;
  b.input.mz = 0;
  run(w, 4);
  assert.equal(b.alive, false);
  const d = evs(w, 'w:death')[0];
  assert.equal(d.ringOut, true);
  assert.equal(d.killerId, 'A');
  assert.equal(a.stats.kills, 1);
  assert.ok(b.pos.y <= KILL_Y + 1);
  const w2 = mkWorld();
  const c = w2.addEntity({ id: 'C', pos: { x: 23.5, y: 0, z: 0 } });
  c.vel.x = 12;
  run(w2, 4);
  const d2 = evs(w2, 'w:death')[0];
  assert.equal(d2.killerId, null);
  assert.equal(d2.ringOut, true);
});

test('lava burns', () => {
  const w = mkWorld();
  const e = w.addEntity({ id: 'L', pos: { x: ARENA.lava[0].x, y: 0, z: ARENA.lava[0].z } });
  run(w, 2);
  assert.ok(e.hp < 100 - 20, 'lava damage ' + e.hp);
  assert.ok(e.burnTime > 0 || evs(w, 'w:status').some((s) => s.status === 'burn'));
  assert.ok(evs(w, 'w:damage').some((d) => d.kind === 'lava'));
});

function walker(x, z, yaw, extra) {
  return Object.assign({
    pos: { x, y: 0, z }, vel: { x: 0, y: 0, z: 0 }, yaw, pitch: 0, onGround: true, slowTime: 0, slowFactor: 1, frozen: false,
  }, extra || {});
}

test('movement: pillars, walls block; stairs climb; dais edge blocks; jump gets on dais', () => {
  let e = walker(5, 3.827, -Math.PI / 2);
  let minD = 99;
  for (let i = 0; i < 240; i++) {
    stepMovement(e, { mx: 0, mz: 1, jump: false, yaw: -Math.PI / 2, pitch: 0 }, 1 / 60);
    minD = Math.min(minD, Math.hypot(e.pos.x - 9.239, e.pos.z - 3.827));
  }
  assert.ok(minD >= 1.19, 'pillar min distance ' + minD);
  e = walker(0, 3, Math.PI);
  for (let i = 0; i < 240; i++) stepMovement(e, { mx: 0, mz: 1, yaw: Math.PI, pitch: 0 }, 1 / 60);
  assert.ok(e.pos.z <= 6.31 && e.pos.z > 5, 'wall blocks ' + e.pos.z);
  e = walker(0, -3, 0);
  let maxY = 0;
  for (let i = 0; i < 200; i++) {
    stepMovement(e, { mx: 0, mz: 1, yaw: 0, pitch: 0 }, 1 / 60);
    maxY = Math.max(maxY, e.pos.y);
  }
  assert.ok(maxY > 1.19, 'climbed the stairs ' + maxY);
  e = walker(9, -15, Math.PI / 2);
  for (let i = 0; i < 240; i++) stepMovement(e, { mx: 0, mz: 1, yaw: Math.PI / 2, pitch: 0 }, 1 / 60);
  assert.ok(e.pos.x >= 5.5 && e.pos.y < 0.01, 'dais edge blocks ' + e.pos.x + ',' + e.pos.y);
  e = walker(9, -15, Math.PI / 2);
  maxY = 0;
  for (let i = 0; i < 240; i++) {
    stepMovement(e, { mx: 0, mz: 1, jump: true, yaw: Math.PI / 2, pitch: 0 }, 1 / 60);
    maxY = Math.max(maxY, e.pos.y);
  }
  assert.ok(e.pos.x < 5.5 && maxY > 1.0, 'jumped onto dais ' + e.pos.x + ',' + maxY);
});

test('movement: stable at 30 and 60 Hz, slow status, falling off the edge', () => {
  const run1 = (hz) => {
    const e = walker(3, 8, 0);
    for (let i = 0; i < hz; i++) stepMovement(e, { mx: 0, mz: 1, yaw: 0, pitch: 0 }, 1 / hz);
    return e.pos.z;
  };
  near(run1(30), run1(60), 0.35, 'same distance at both rates');
  const slow = walker(3, 8, 0, { slowTime: 5, slowFactor: 0.5 });
  for (let i = 0; i < 60; i++) stepMovement(slow, { mx: 0, mz: 1, yaw: 0, pitch: 0 }, 1 / 60);
  assert.ok(8 - slow.pos.z < 3.4, 'slowed ' + (8 - slow.pos.z));
  const f = walker(23.5, 0, -Math.PI / 2);
  for (let i = 0; i < 120; i++) stepMovement(f, { mx: 0, mz: 1, yaw: -Math.PI / 2, pitch: 0 }, 1 / 60);
  assert.ok(f.pos.y < -5 && !f.onGround, 'fell ' + f.pos.y);
  const fr = walker(3, 8, 0, { frozen: true });
  for (let i = 0; i < 30; i++) stepMovement(fr, { mx: 0, mz: 1, yaw: 0, pitch: 0 }, 1 / 60);
  assert.equal(fr.pos.z, 8);
});

test('ice wall: spawns, blocks movement and projectiles, expires', () => {
  const { w, a, b } = duel();
  w.castSpell('A', 'icewall');
  assert.equal(w.zones.size, 1);
  const z = [...w.zones.values()][0];
  assert.equal(z.kind, 'icewall');
  near(z.pos.z, -1, 0.01);
  assert.equal(z.hp, 90);
  b.input.mz = 1; // B yaw PI -> walks +z toward A through the wall
  run(w, 2);
  assert.ok(b.pos.z < -1.8, 'blocked by wall ' + b.pos.z);
  w.castSpell('A', 'fireball');
  run(w, 0.5);
  assert.ok(evs(w, 'w:projHit').some((p) => p.kind === 'wall'));
  assert.ok(evs(w, 'w:zoneHit').length >= 1);
  assert.ok(z.hp < 90);
  assert.equal(w.lineOfSight('A', 'B'), false, 'wall blocks LOS');
  run(w, 5);
  assert.equal(w.zones.size, 0);
  assert.ok(evs(w, 'w:zoneEnd').some((e) => e.reason === 'expire'));
  void a;
});

test('ice wall can be destroyed and chills enemies caught in it', () => {
  const { w, b } = duel();
  b.pos.z = -1;
  b.pos.x = 0.5;
  w.castSpell('A', 'icewall');
  assert.ok(b.slowTime > 0 && b.hp < 100, 'chilled');
  w.rules.noCooldowns = true;
  w.rules.infiniteMana = true;
  for (let i = 0; i < 8 && w.zones.size; i++) {
    w.castSpell('A', 'lightning');
    run(w, 0.1);
  }
  assert.equal(w.zones.size, 0);
  assert.ok(evs(w, 'w:zoneEnd').some((e) => e.reason === 'destroyed'));
});

test('lightning: instant, damage + slow, lag compensation', () => {
  const { w, a, b } = duel();
  w.castSpell('A', 'lightning');
  near(b.hp, 74, 0.01);
  assert.ok(b.slowTime > 0);
  assert.ok(evs(w, 'w:beam').length === 1);
  // lag compensation
  const t = duel();
  t.w.rules.noCooldowns = true;
  run(t.w, 0.2);
  const p0 = { x: t.b.pos.x, z: t.b.pos.z };
  t.b.input.mx = 1;
  run(t.w, 0.3, 30);
  t.b.input.mx = 0;
  assert.ok(Math.abs(t.b.pos.x - p0.x) > 1.2, 'target moved');
  const eye = { x: 0, y: 1.6, z: 5 };
  const dir = { x: p0.x - eye.x, y: 0.9 - eye.y, z: p0.z - eye.z };
  const l = Math.hypot(dir.x, dir.y, dir.z);
  dir.x /= l;
  dir.y /= l;
  dir.z /= l;
  const hpBefore = t.b.hp;
  t.w.castSpell('A', 'lightning', { origin: eye, dir });
  assert.equal(t.b.hp, hpBefore, 'misses without rewind');
  t.w.castSpell('A', 'lightning', { origin: eye, dir }, { rewindMs: 300 });
  assert.ok(t.b.hp < hpBefore, 'hits with rewind');
  void a;
});

test('blink: distance, stops at colliders, stays on island', () => {
  const { w, a } = duel();
  a.pos.z = 5;
  w.castSpell('A', 'blink');
  near(a.pos.z, -5, 0.3, 'blinked 10 m north');
  assert.ok(evs(w, 'w:blink').length === 1);
  const w2 = mkWorld();
  const c = w2.addEntity({ id: 'C', pos: { x: 0, y: 0, z: 3 }, yaw: Math.PI });
  w2.castSpell('C', 'blink');
  assert.ok(c.pos.z <= 6.25 && c.pos.z > 4, 'stopped before the wall ' + c.pos.z);
  const w3 = mkWorld();
  const d = w3.addEntity({ id: 'D', pos: { x: 0, y: 0, z: 22 }, yaw: Math.PI });
  w3.castSpell('D', 'blink');
  assert.ok(Math.hypot(d.pos.x, d.pos.z) < 24, 'still on the island');
  const w4 = mkWorld();
  const f = w4.addEntity({ id: 'F', pos: { x: 0, y: 0, z: -3 }, yaw: 0 });
  w4.castSpell('F', 'blink');
  assert.ok(f.pos.y > 1.0, 'blinked up the stairs onto the dais ' + f.pos.y);
});

test('meteor: warning zone, delayed AoE, knockback, burn', () => {
  const { w, b } = duel();
  w.castSpell('A', 'meteor');
  assert.equal(w.zones.size, 1);
  const z = [...w.zones.values()][0];
  assert.equal(z.kind, 'meteor');
  assert.equal(z.delay, 1.4);
  run(w, 1.0);
  assert.equal(b.hp, 100, 'not yet');
  run(w, 0.6);
  assert.ok(b.hp <= 100 - 48 * 0.4 && b.hp >= 100 - 48, 'impact damage ' + b.hp);
  assert.ok(b.burnTime > 0);
  assert.ok(evs(w, 'w:zoneEnd').some((e) => e.reason === 'impact'));
  assert.equal(w.zones.size, 0);
  assert.ok(evs(w, 'w:knockback').length >= 1);
});

test('meteor aimed at the sky is clamped to range and island', () => {
  const w = mkWorld();
  const a = w.addEntity({ id: 'A', pos: { x: 0, y: 0, z: 20 }, yaw: Math.PI });
  a.pitch = 0.5;
  w.castSpell('A', 'meteor', { origin: { x: 0, y: 1.6, z: 20 }, dir: { x: 0, y: 0.1, z: 1 } });
  const z = [...w.zones.values()][0];
  assert.ok(Math.hypot(z.pos.x, z.pos.z) <= 24 && Number.isFinite(z.pos.y));
});

test('life drain: lock, damage, lifesteal, end', () => {
  const { w, a, b } = duel();
  a.hp = 50;
  w.castSpell('A', 'drain');
  assert.equal(w.beams.size, 1);
  assert.ok(evs(w, 'w:beamStart').length === 1);
  run(w, 2.3);
  near(b.hp, 70, 1.5, 'drained 30');
  near(a.hp, 50 + 18, 1.5, 'lifesteal 60%');
  assert.equal(w.beams.size, 0);
  assert.ok(evs(w, 'w:beamEnd').length === 1);
});

test('life drain breaks on range and line of sight', () => {
  const { w, b } = duel();
  w.castSpell('A', 'drain');
  b.pos.z = -40 + 0; // outside 1.25x range
  run(w, 0.5);
  assert.equal(w.beams.size, 0);
});

test('poison nova: expanding ring, once per enemy, poison dot', () => {
  const { w, a, b } = duel();
  b.pos.z = 5 - 5;
  const far = w.addEntity({ id: 'F', pos: { x: 12, y: 0, z: 5 }, yaw: 0 });
  w.castSpell('A', 'poisonnova');
  assert.equal(w.zones.size, 1);
  run(w, 0.2);
  assert.equal(b.hp, 100, 'ring has not reached yet');
  run(w, 0.5);
  assert.ok(b.hp < 100 && b.poisonTime > 0, 'hit ' + b.hp);
  assert.equal(far.hp, 100);
  assert.equal(a.hp, 100);
  const dmgs = evs(w, 'w:damage').filter((d) => d.targetId === 'B' && d.kind === 'direct');
  assert.equal(dmgs.length, 1);
  run(w, 6);
  assert.ok(b.hp < 100 - 6 - 20, 'poison ticked ' + b.hp);
  assert.equal(w.zones.size, 0);
  assert.ok(evs(w, 'w:nova').length === 1);
});

test('mana, cooldown, dead and unknown reasons', () => {
  const { w, a } = duel();
  assert.equal(w.castSpell('A', 'nope').reason, 'unknown');
  assert.equal(w.castSpell('ZZ', 'fireball').reason, 'unknown');
  assert.equal(w.castSpell('A', 'fireball').ok, true);
  near(a.mana, 86, 0.001);
  assert.equal(w.castSpell('A', 'fireball').reason, 'cooldown');
  assert.equal(w.canCast('A', 'fireball').reason, 'cooldown');
  run(w, 0.8);
  a.mana = 5;
  assert.equal(w.castSpell('A', 'fireball').reason, 'mana');
  a.alive = false;
  assert.equal(w.castSpell('A', 'heal').reason, 'dead');
  a.alive = true;
  w.rules.infiniteMana = true;
  w.rules.noCooldowns = true;
  a.mana = 0;
  assert.equal(w.castSpell('A', 'fireball').ok, true);
  assert.equal(w.castSpell('A', 'fireball').ok, true);
  w.castLock = true;
  assert.equal(w.castSpell('A', 'fireball').reason, 'locked');
});

test('mana regen and fizzle', () => {
  const { w, a } = duel();
  a.mana = 50;
  run(w, 2);
  near(a.mana, 68, 0.1);
  w.fizzle('A');
  near(a.mana, 63, 0.1);
  assert.equal(a.stats.fizzles, 1);
  assert.equal(evs(w, 'w:fizzle').length, 1);
  a.mana = 2;
  w.fizzle('A');
  assert.equal(a.mana, 0);
});

test('teams: allies are safe unless friendly fire; dummies', () => {
  const w = mkWorld({ teams: true });
  const a = w.addEntity({ id: 'A', team: 1, pos: { x: 0, y: 0, z: 5 }, yaw: 0 });
  const b = w.addEntity({ id: 'B', team: 1, pos: { x: 0, y: 0, z: -3 }, yaw: 0 });
  w.castSpell('A', 'fireball');
  run(w, 0.5);
  assert.equal(b.hp, 100, 'ally unharmed');
  w.rules.friendlyFire = true;
  run(w, 1);
  w.castSpell('A', 'fireball');
  run(w, 0.5);
  assert.ok(b.hp < 100, 'friendly fire');
  const d = w.addEntity({ id: 'D', kind: 'dummy', pos: { x: 0, y: 0, z: -10 }, yaw: 0 });
  d.mana = 10;
  run(w, 2);
  assert.equal(d.mana, 10, 'dummy never regens');
  assert.equal(w.castSpell('D', 'fireball').ok, false);
  void a;
});

test('raycast and line of sight', () => {
  const { w } = duel();
  const r = w.raycast({ x: 0, y: 1.6, z: 5 }, { x: 0, y: 0, z: -1 }, 50, 'A');
  assert.equal(r.kind, 'entity');
  assert.equal(r.entityId, 'B');
  near(r.dist, 7.5, 0.05);
  const g = w.raycast({ x: 0, y: 1.6, z: 5 }, { x: 0, y: -1, z: 0 }, 50, 'A');
  assert.equal(g.kind, 'world');
  near(g.point.y, 0, 0.05);
  const n = w.raycast({ x: 0, y: 1.6, z: 5 }, { x: 0, y: 1, z: 0 }, 50, 'A');
  assert.equal(n.kind, 'none');
  assert.equal(w.lineOfSight('A', 'B'), true);
  w.entities.get('B').pos.x = 9.239;
  w.entities.get('B').pos.z = 3.827 + 4;
  w.entities.get('A').pos.x = 9.239;
  w.entities.get('A').pos.z = 3.827 - 4;
  assert.equal(w.lineOfSight('A', 'B'), false, 'pillar blocks');
  const tip = w.staffTip('A');
  assert.ok(tip.z < w.entities.get('A').pos.z);
  const ar = w.aimRay('A');
  near(Math.hypot(ar.dir.x, ar.dir.y, ar.dir.z), 1, 1e-9);
});

test('respawn clears statuses; removeEntity ends beams', () => {
  const { w, a, b } = duel();
  w.castSpell('A', 'drain');
  b.burnTime = 2;
  b.burnDps = 3;
  w.castSpell('B', 'shield');
  w.respawn('B', { x: 1, y: 0, z: 1, yaw: 0 });
  assert.equal(b.burnTime, 0);
  assert.equal(b.shieldHp, 0);
  assert.equal(w.beams.size, 0);
  assert.equal(b.cooldowns.shield, 0);
  assert.equal(b.pos.x, 1);
  w.castSpell('A', 'drain');
  w.removeEntity('B');
  assert.equal(w.beams.size, 0);
  assert.equal(w.entities.size, 1);
  void a;
});

test('deaths: direct kill credit, stats, dead entities stop casting', () => {
  const { w, a, b } = duel();
  b.hp = 15;
  w.castSpell('A', 'fireball');
  run(w, 0.5);
  assert.equal(b.alive, false);
  const d = evs(w, 'w:death')[0];
  assert.equal(d.killerId, 'A');
  assert.equal(d.ringOut, false);
  assert.equal(a.stats.kills, 1);
  assert.equal(b.stats.deaths, 1);
  assert.equal(w.castSpell('B', 'fireball').reason, 'dead');
});

function scriptedMatch(mode, opts) {
  const w = mkWorld({ infiniteMana: true, noCooldowns: true });
  const out = [];
  const m = new Match(Object.assign({
    world: w,
    emit: (type, payload) => out.push({ type, payload }),
    mode,
    getSpawn: (i) => (i === 0 ? { x: 0, y: 0, z: 5, yaw: 0 } : { x: 0, y: 0, z: -3, yaw: Math.PI }),
  }, opts || {}));
  return { w, m, out };
}

test('match: best-of-3 duel between scripted entities', () => {
  const { w, m, out } = scriptedMatch('duel');
  const a = w.addEntity({ id: 'A', name: 'Ann', pos: { x: 0, y: 0, z: 5 }, yaw: 0 });
  const b = w.addEntity({ id: 'B', name: 'Bob', pos: { x: 0, y: 0, z: -3 }, yaw: Math.PI });
  m.start();
  assert.equal(m.state, 'countdown');
  assert.equal(a.frozen, true);
  assert.equal(w.castSpell('A', 'fireball').reason, 'locked');
  const winners = ['A', 'B', 'A'];
  let guard = 0;
  while (m.state !== 'matchEnd' && guard++ < 60 * 120) {
    const killer = winners[m.round - 1];
    if (m.state === 'playing') w.castSpell(killer, 'fireball');
    w.step(1 / 60);
    m.update(1 / 60);
  }
  assert.equal(m.state, 'matchEnd');
  const types = out.map((o) => o.type);
  assert.deepEqual(types.filter((t) => t === 'm:roundStart').length, 3);
  assert.equal(types.filter((t) => t === 'm:roundEnd').length, 3);
  assert.equal(types.filter((t) => t === 'm:lastKill').length, 3);
  assert.equal(types.filter((t) => t === 'm:matchEnd').length, 1);
  assert.deepEqual(out.filter((o) => o.type === 'm:countdown').slice(0, 4).map((o) => o.payload.n), [3, 2, 1, 0]);
  const end = out.find((o) => o.type === 'm:matchEnd').payload;
  assert.equal(end.winnerId, 'A');
  assert.equal(end.stats.A.kills, 2);
  assert.ok(end.stats.B.casts >= 1);
  assert.equal(m.scores.get('A'), 2);
  assert.equal(m.scores.get('B'), 1);
  const re = out.filter((o) => o.type === 'm:roundEnd').map((o) => o.payload.winnerId);
  assert.deepEqual(re, ['A', 'B', 'A']);
  assert.equal(a.frozen, false);
  m.dispose();
});

test('match: teams, ffa with disconnect, time-limit draw rules', () => {
  const t = scriptedMatch('teams', { getSpawn: (i) => ({ x: -6 + i * 4, y: 0, z: 5 - (i % 2) * 8, yaw: i % 2 ? Math.PI : 0 }) });
  t.w.addEntity({ id: 'A1', team: 1, pos: { x: 0, y: 0, z: 0 } });
  t.w.addEntity({ id: 'B1', team: 2, pos: { x: 0, y: 0, z: 0 } });
  t.w.addEntity({ id: 'A2', team: 1, pos: { x: 0, y: 0, z: 0 } });
  t.w.addEntity({ id: 'B2', team: 2, pos: { x: 0, y: 0, z: 0 } });
  t.m.start();
  for (let i = 0; i < 60 * 4; i++) t.m.update(1 / 60);
  assert.equal(t.m.state, 'playing');
  t.w._die(t.w.entities.get('B1'), 'A1', 'fireball', false);
  t.m.update(1 / 60);
  assert.equal(t.m.state, 'playing', 'one of two Frost left');
  t.w._die(t.w.entities.get('B2'), 'A1', 'fireball', false);
  t.m.update(1 / 60);
  assert.equal(t.m.state, 'roundEnd');
  const re = t.out.find((o) => o.type === 'm:roundEnd').payload;
  assert.equal(re.winnerTeam, 1);
  assert.equal(re.winnerId, null);

  const f = scriptedMatch('ffa', { timeLimit: 5 });
  f.w.addEntity({ id: 'X', name: 'X', pos: { x: 0, y: 0, z: 0 } });
  f.w.addEntity({ id: 'Y', name: 'Y', pos: { x: 0, y: 0, z: 0 } });
  f.w.addEntity({ id: 'Z', name: 'Z', pos: { x: 0, y: 0, z: 0 } });
  f.m.start();
  for (let i = 0; i < 60 * 4; i++) f.m.update(1 / 60);
  assert.equal(f.m.state, 'playing');
  f.w.entities.get('Y').hp = 10;
  f.w.entities.get('Z').hp = 60;
  f.w.removeEntity('X'); // disconnect
  for (let i = 0; i < 60 * 5; i++) {
    f.w.step(1 / 60);
    f.m.update(1 / 60);
  }
  assert.equal(f.m.state, 'roundEnd');
  assert.equal(f.out.find((o) => o.type === 'm:roundEnd').payload.winnerId, 'Z');
  // everyone leaves: the match ends instead of dead-ending
  f.w.removeEntity('Y');
  for (let i = 0; i < 60 * 5; i++) f.m.update(1 / 60);
  assert.equal(f.m.state, 'matchEnd');
});

test('soak: 10 entities casting random spells at 30 and 60 Hz', () => {
  for (const hz of [30, 60]) {
    const rnd = mulberry(1234 + hz);
    const w = mkWorld({ infiniteMana: true, noCooldowns: false });
    w.events = [];
    w._emit = () => {};
    const ids = [];
    for (let i = 0; i < 10; i++) {
      const s = ARENA.spawns[i];
      const e = w.addEntity({ id: 'p' + i, name: 'p' + i, team: i % 3 === 0 ? 0 : (i % 2) + 1, pos: { x: s.x, y: 0, z: s.z }, yaw: s.yaw });
      ids.push(e.id);
    }
    const checkFinite = () => {
      w.entities.forEach((e) => {
        for (const v of [e.pos.x, e.pos.y, e.pos.z, e.vel.x, e.vel.y, e.vel.z, e.hp, e.mana, e.yaw, e.pitch, e.shieldHp, e.burnTime]) {
          assert.ok(Number.isFinite(v), 'NaN in ' + e.id);
        }
      });
      w.projectiles.forEach((p) => assert.ok(Number.isFinite(p.pos.x + p.pos.y + p.pos.z + p.vel.x + p.vel.y + p.vel.z)));
    };
    const steps = hz * 60;
    let deaths = 0;
    for (let i = 0; i < steps; i++) {
      for (const id of ids) {
        const e = w.entities.get(id);
        if (!e.alive) {
          if (rnd() < 0.01) {
            const s = ARENA.spawns[Math.floor(rnd() * 10)];
            w.respawn(id, s);
          }
          continue;
        }
        if (rnd() < 0.05) {
          w.setInput(id, {
            mx: rnd() * 2 - 1, mz: rnd() * 2 - 1, jump: rnd() < 0.1, yaw: e.yaw + (rnd() - 0.5) * 1.5, pitch: (rnd() - 0.5) * 0.6,
          });
        }
        if (rnd() < 0.04) {
          const sid = SPELL_IDS[Math.floor(rnd() * SPELL_IDS.length)];
          w.castSpell(id, sid, null, { rewindMs: rnd() * 200 });
        }
      }
      w.step(1 / hz);
      if (i % hz === 0) checkFinite();
    }
    checkFinite();
    w.entities.forEach((e) => {
      deaths += e.stats.deaths;
    });
    assert.ok(deaths > 0, 'something died during the soak');
    // stop casting: transient state must drain by itself
    run(w, 12, hz);
    assert.equal(w.projectiles.size, 0, 'projectiles drained');
    assert.equal(w.zones.size, 0, 'zones drained');
    assert.equal(w.beams.size, 0, 'beams drained');
    assert.equal(w.wallCols.length, 0, 'wall colliders drained');
    w.entities.forEach((e) => w.removeEntity(e.id));
    assert.equal(w.entities.size, 0);
    console.log(`       soak ${hz} Hz ok (${deaths} deaths)`);
  }
});

console.log(`${passed} tests passed` + (process.exitCode ? ' (with failures)' : ''));
void SPELLS;
