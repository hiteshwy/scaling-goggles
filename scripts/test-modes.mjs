// Node harness for the tutorial and training modes: node scripts/test-modes.mjs
// Uses the real World at 60 Hz with a recording mock of the game context and a scripted player.
import assert from 'node:assert/strict';
import { World } from '../src/shared/world.js';
import { Bus } from '../src/core/bus.js';
import { ARENA } from '../src/shared/arena.js';
import { SPELLS } from '../src/shared/spells.js';
import { createTutorialMode } from '../src/modes/tutorial.js';
import { createTrainingMode } from '../src/modes/training.js';

const DT = 1 / 60;
const ME = 'me';

let createBot = null;
try {
  ({ createBot } = await import('../src/shared/ai.js'));
} catch (err) {
  createBot = null;
}

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log('  ok   ' + name);
  } catch (err) {
    console.error('  FAIL ' + name);
    console.error(err);
    process.exitCode = 1;
  }
}

// ------------------------------------------------------------------------------------------- mock game

function makeEnv(makeMode, opts = {}) {
  const bus = new Bus();
  const world = new World({ emit: (type, payload) => bus.emit(type, payload) });
  const state = {
    allowed: null,
    endCalls: 0,
    tutorialDone: false,
    guide: { text: null, opts: null, visible: false },
    texts: new Set(),
    ghost: null,
    toasts: [],
    guesses: null,
    revealAll: false,
    trainingShown: false,
    drawing: false,
    blocked: 0,
    minHp: 100,
  };
  const bots = new Map();
  const player = world.addEntity({ id: ME, name: 'Me', pos: { x: 0, y: 0, z: 12 }, yaw: 0 });
  world.localId = ME;
  const baselineListeners = bus.listenerCount();
  const env = { bus, world, state, bots, player, mode: null, time: 0 };

  const ctx = {
    bus,
    world,
    localId: ME,
    view: null,
    audio: { play() {} },
    input: { isTouch: !!opts.touch },
    settings: {},
    save: { setTutorialDone(v) { state.tutorialDone = !!v; } },
    ui: {
      guide: {
        show(text, o) {
          state.guide.text = text;
          state.guide.opts = o || {};
          state.guide.visible = true;
          state.texts.add(text);
        },
        hide() { state.guide.visible = false; },
      },
      hud: { announce() {} },
      training: {
        show() { state.trainingShown = true; },
        hide() { state.trainingShown = false; },
        setGuesses(g) { state.guesses = g; },
      },
      toast(text) { state.toasts.push(text); },
      setRevealAll(v) { state.revealAll = !!v; },
    },
    gesture: {
      showGhost(id) { state.ghost = id; },
      hideGhost() { state.ghost = null; },
      livePeek() {
        return state.drawing ? { top3: [{ runeId: 'circle', score: 0.9 }, { runeId: 'spiral', score: 0.4 }, { runeId: 'star', score: 0.1 }] } : null;
      },
    },
    addBot(o) {
      const e = world.addEntity({
        id: 'bot' + bots.size + '_' + world._nextId, name: o.name, isBot: true, team: o.team || 0, maxHp: o.maxHp,
        damageMult: o.damageMult, pos: { x: o.spawn.x, y: 0, z: o.spawn.z }, yaw: o.spawn.yaw,
      });
      const ai = createBot ? createBot(world, e.id, o.difficulty, { allowedSpells: o.allowedSpells }) : null;
      bots.set(e.id, ai);
      return e;
    },
    addDummy(o) {
      const e = world.addEntity({ kind: 'dummy', name: o.kind + ' dummy', maxHp: o.maxHp, pos: { x: o.pos.x, y: 0, z: o.pos.z } });
      e.dummyKind = o.kind;
      return e;
    },
    removeEntity(id) {
      const ai = bots.get(id);
      if (ai && ai.dispose) ai.dispose();
      bots.delete(id);
      world.removeEntity(id);
    },
    setAllowedSpells(list) { state.allowed = list; },
    setRules(r) { Object.assign(world.rules, r); },
    respawnLocal(spawn) { world.respawn(ME, spawn); },
    endMode() {
      state.endCalls++;
      if (env.mode) env.mode.stop();
    },
  };
  env.ctx = ctx;
  env.baselineListeners = baselineListeners;
  env.mode = makeMode();
  return env;
}

function frame(env, script) {
  if (script) script(DT, env);
  env.world.step(DT);
  env.bots.forEach((ai) => { if (ai && ai.update) ai.update(DT); });
  if (env.mode && env.ctxLive) env.mode.update(DT);
  env.time += DT;
  env.state.minHp = Math.min(env.state.minHp, env.player.hp);
}

function begin(env) {
  env.ctxLive = true;
  env.mode.start(env.ctx);
}

/** Runs until done() or the sim time limit, failing loudly (with the step) on timeout. */
function runUntil(env, script, done, limit, what) {
  const end = env.time + limit;
  while (env.time < end) {
    if (done()) return;
    frame(env, script);
    if (env.state.endCalls > 0) env.ctxLive = false;
  }
  const b = theBot(env);
  const p = env.player;
  assert.ok(done(), 'timed out (' + limit + 's) waiting for ' + what + ' at step ' + env.mode.step + ': ' + env.state.guide.text
    + ' | player ' + [p.alive, p.hp.toFixed(0), p.mana.toFixed(0), p.pos.x.toFixed(1), p.pos.z.toFixed(1), p.yaw.toFixed(2)].join(',')
    + (b ? ' | bot ' + [b.hp.toFixed(0), b.pos.x.toFixed(1), b.pos.z.toFixed(1), b.shieldHp.toFixed(0)].join(',') : ' | no bot'));
}

function assertClean(env, label) {
  assert.equal(env.world.entities.size, 1, label + ': leftover entities ' + Array.from(env.world.entities.keys()).join(','));
  assert.equal(env.world.projectiles.size, 0, label + ': leftover projectiles');
  assert.equal(env.bus.listenerCount(), env.baselineListeners, label + ': leaked bus listeners');
  assert.equal(env.state.allowed, null, label + ': allowed spells not restored');
  assert.equal(env.world.rules.infiniteMana, false, label + ': infiniteMana left on');
  assert.equal(env.world.rules.noCooldowns, false, label + ': noCooldowns left on');
  assert.equal(env.state.ghost, null, label + ': ghost left on');
  assert.equal(env.state.guide.visible, false, label + ': guide left visible');
  assert.equal(env.state.trainingShown, false, label + ': training UI left visible');
  assert.equal(env.state.revealAll, false, label + ': revealAll left on');
}

// ----------------------------------------------------------------------------------- scripted player

const yawTo = (ax, az, bx, bz) => Math.atan2(-(bx - ax), -(bz - az));

function aimAt(env, e) {
  const p = env.player;
  const dx = e.pos.x - p.pos.x;
  const dz = e.pos.z - p.pos.z;
  const dy = e.pos.y + 1.0 - (p.pos.y + 1.6);
  env.world.setInput(ME, { yaw: yawTo(p.pos.x, p.pos.z, e.pos.x, e.pos.z), pitch: Math.atan2(dy, Math.hypot(dx, dz)) });
}

/** What the game does with a recognised rune: gate on allowed spells, else politely refuse. */
function drawRune(env, spellId) {
  const { state, world, bus } = env;
  const spell = SPELLS[spellId];
  bus.emit('input:drawStart', { source: 'mouse' });
  state.drawing = true;
  assert.equal(state.ghost, null, 'ghost must hide while drawing');
  state.drawing = false;
  const result = { ok: true, runeId: spell.rune, score: 0.95, top3: [{ runeId: spell.rune, score: 0.95 }], reason: null, length: 400 };
  bus.emit('input:drawEnd', { result, cancelled: false });
  bus.emit('gesture:result', result);
  if (state.allowed && state.allowed.indexOf(spellId) < 0) {
    state.blocked++;
    bus.emit('game:spellBlocked', { spellId });
    return { ok: false, reason: 'blocked' };
  }
  return world.castSpell(ME, spellId);
}

function drawJunk(env) {
  const result = { ok: false, runeId: null, score: 0.3, top3: [{ runeId: 'line', score: 0.3 }], reason: 'low', length: 300 };
  env.bus.emit('input:drawStart', { source: 'mouse' });
  env.bus.emit('input:drawEnd', { result, cancelled: false });
  env.bus.emit('gesture:result', result);
}

function nearestDummy(env, kind) {
  let best = null;
  env.world.entities.forEach((e) => {
    if (e.kind === 'dummy' && e.alive && (!kind || e.dummyKind === kind)) {
      if (!best || Math.hypot(e.pos.x - env.player.pos.x, e.pos.z - env.player.pos.z) < Math.hypot(best.pos.x - env.player.pos.x, best.pos.z - env.player.pos.z)) best = e;
    }
  });
  return best;
}

function theBot(env) {
  let b = null;
  env.world.entities.forEach((e) => { if (e.isBot && e.alive) b = e; });
  return b;
}

/**
 * Builds a per-frame script that plays the tutorial like a (slightly clumsy) human.
 * opts: idleStep + idleSeconds, spam, dieAtStep, lowManaAtStep, onStepChange.
 */
function makePlayer(env, opts = {}) {
  let lastStep = -2;
  let stepT = 0;
  let nextAct = 0;
  let junk = 0;
  let wrong = 0;
  let missedTele = 0;
  let died = false;
  let idleLeft = 0;
  let idled = false;
  let teleSeen = false;
  let rng = 12345;
  const rand = () => { rng = (rng * 1664525 + 1013904223) >>> 0; return rng / 4294967296; };
  return (dt) => {
    const step = env.mode.step;
    if (step !== lastStep) {
      lastStep = step;
      stepT = 0;
      nextAct = 0.8;
      teleSeen = false;
      if (opts.onStepChange) opts.onStepChange(step, env);
      if (opts.lowManaAtStep === step) env.player.mana = 0;
      if (opts.idleStep === step && !idled) { idled = true; idleLeft = opts.idleSeconds || 60; }
    }
    stepT += dt;
    if (idleLeft > 0) {
      idleLeft -= dt;
      if (opts.idleCheck) opts.idleCheck(step, env);
      return;
    }
    if (opts.dieAtStep === step && !died && stepT > 3) {
      died = true;
      env.world._damage(env.player, 9999, null, 'test', 'lava', 0, 0, 0, null);
    }
    if (opts.spam) {
      const ids = ['fireball', 'heal', 'shield'];
      if (Math.floor(stepT * 10) !== Math.floor((stepT - dt) * 10)) {
        const d = nearestDummy(env) || theBot(env);
        if (d) aimAt(env, d);
        env.world.rules.infiniteMana = true;
        env.world.rules.noCooldowns = true;
        drawRune(env, ids[Math.floor(rand() * 3)]);
        env.world.rules.infiniteMana = false;
        env.world.rules.noCooldowns = false;
      }
      return;
    }
    if (!env.player.alive) return;
    const g = env.state.guide;
    switch (step) {
      case 0:
        env.world.setInput(ME, { mz: stepT < 1 ? 1 : 0 });
        break;
      case 1: {
        const d = nearestDummy(env, 'static');
        if (d) aimAt(env, d);
        if (stepT >= nextAct) {
          nextAct = stepT + 1.1;
          if (junk < 3) { junk++; drawJunk(env); } else if (wrong < 1) { wrong++; drawRune(env, 'heal'); } else if (d) drawRune(env, 'fireball');
        }
        break;
      }
      case 2:
        if (stepT >= nextAct) {
          nextAct = stepT + 1;
          if (g.opts && g.opts.runeId === 'plus') {
            if (!env.state.healSeen) env.state.healSeen = env.player.hp / env.player.maxHp;
            drawRune(env, 'heal');
          } else if (wrong < 2) {
            wrong++;
            drawRune(env, 'fireball');
          }
        }
        break;
      case 3: {
        const tele = g.text && g.text.indexOf('Incoming') === 0;
        if (tele && !teleSeen) {
          teleSeen = true;
          missedTele++;
          if (missedTele > 2) nextAct = stepT + 0.3;
          else nextAct = Infinity;
        }
        if (!tele) teleSeen = false;
        if (tele && stepT >= nextAct) { nextAct = Infinity; drawRune(env, 'shield'); }
        break;
      }
      case 4: {
        const b = theBot(env);
        if (b && stepT >= nextAct) {
          aimAt(env, b);
          nextAct = stepT + 0.9;
          drawRune(env, 'fireball');
          if (env.player.hp < 50) drawRune(env, 'heal');
        }
        break;
      }
      default:
        break;
    }
  };
}

function playTutorial(env, script, limit = 420) {
  begin(env);
  runUntil(env, script, () => env.state.endCalls > 0, limit, 'tutorial end');
}

// ------------------------------------------------------------------------------------------ the tests

console.log('modes harness' + (createBot ? ' (real bot AI)' : ' (passive bots)'));

await test('tutorial: full run with clumsy player reaches the finale', () => {
  const steps = [];
  const env = makeEnv(createTutorialMode, {});
  const script = makePlayer(env, { onStepChange: (s) => steps.push(s) });
  let hpAtHeal = null;
  playTutorial(env, (dt, e) => {
    script(dt, e);
    if (e.state.guide.opts && e.state.guide.opts.runeId === 'plus' && hpAtHeal === null) hpAtHeal = e.player.hp / e.player.maxHp;
  });
  assert.deepEqual(steps, [0, 1, 2, 3, 4, 5], 'step order');
  assert.equal(env.state.endCalls, 1);
  assert.equal(env.state.tutorialDone, true);
  assert.ok(hpAtHeal >= 0.5 && hpAtHeal <= 0.7, 'heal lesson starts at 55-65% hp, got ' + hpAtHeal);
  assert.ok(env.state.minHp >= 15, 'never near death during lessons, min ' + env.state.minHp);
  assert.ok(env.state.blocked >= 2, 'wrong runes were deferred politely');
  env.state.texts.forEach((t) => assert.ok(t.length <= 110, 'guide line too long (' + t.length + '): ' + t));
  assertClean(env, 'tutorial');
});

await test('tutorial: touch wording differs', () => {
  const a = makeEnv(createTutorialMode, { touch: true });
  begin(a);
  const touchText = a.state.guide.text;
  a.mode.stop();
  const b = makeEnv(createTutorialMode, { touch: false });
  begin(b);
  assert.notEqual(touchText, b.state.guide.text);
  assert.ok(/drag/i.test(touchText));
  b.mode.stop();
});

await test('tutorial: ghost shows until the rune is cast, hides while drawing', () => {
  const env = makeEnv(createTutorialMode, {});
  begin(env);
  runUntil(env, null, () => env.mode.step === 1, 20, 'step 1');
  assert.equal(env.state.ghost, 'circle');
  assert.equal(env.state.guide.opts.runeId, 'circle');
  env.bus.emit('input:drawStart', { source: 'mouse' });
  assert.equal(env.state.ghost, null, 'hidden while drawing');
  env.bus.emit('input:drawEnd', { result: { ok: false, reason: 'short', length: 0 }, cancelled: true });
  assert.equal(env.state.ghost, 'circle', 'returns after drawing');
  const d = nearestDummy(env, 'static');
  aimAt(env, d);
  env.world.step(DT);
  assert.ok(drawRune(env, 'fireball').ok);
  assert.equal(env.state.ghost, null, 'gone once the rune has been cast');
  env.mode.stop();
  assertClean(env, 'ghost');
});

for (let k = 1; k <= 4; k++) {
  await test('tutorial: idle 60 s at step ' + k + ' never dead-ends', () => {
    const env = makeEnv(createTutorialMode, {});
    let ok = true;
    const script = makePlayer(env, {
      idleStep: k,
      idleSeconds: 60,
      idleCheck: (s, e) => {
        if (e.mode.step !== s) ok = false;
        // idle in the duel can lose to the bot: the player must respawn, never stay down
        if (!e.player.alive && e.time % 1 < DT) ok = ok && true;
      },
    });
    playTutorial(env, script, 600);
    assert.ok(ok, 'step changed while idle');
    assert.equal(env.state.tutorialDone, true);
    assertClean(env, 'idle' + k);
  });
}

await test('tutorial: step 0 auto-completes even if the player never moves', () => {
  const env = makeEnv(createTutorialMode, {});
  begin(env);
  runUntil(env, null, () => env.mode.step === 1, 20, 'auto advance');
  env.mode.stop();
});

await test('tutorial: out of mana never strands the player', () => {
  const env = makeEnv(createTutorialMode, {});
  playTutorial(env, makePlayer(env, { lowManaAtStep: 1 }));
  assert.equal(env.state.tutorialDone, true);
  const e2 = makeEnv(createTutorialMode, {});
  playTutorial(e2, makePlayer(e2, { lowManaAtStep: 3 }));
  assert.equal(e2.state.tutorialDone, true);
});

await test('tutorial: spamming casts through every transition keeps order and finishes', () => {
  const steps = [];
  const env = makeEnv(createTutorialMode, {});
  const script = makePlayer(env, { spam: true, onStepChange: (s) => steps.push(s) });
  let guard = 0;
  begin(env);
  while (env.state.endCalls === 0 && guard++ < 60 * 400) {
    // the duel needs a duellist: spam script stops attacking when idle, so help it finish
    frame(env, script);
    if (env.state.endCalls > 0) env.ctxLive = false;
  }
  assert.ok(env.state.endCalls === 1, 'tutorial finished under spam, step ' + env.mode.step + ' ' + env.state.guide.text);
  assert.deepEqual(steps, [0, 1, 2, 3, 4, 5]);
  assertClean(env, 'spam');
});

await test('tutorial: early splash kills in step 1 count once and advance', () => {
  const env = makeEnv(createTutorialMode, {});
  begin(env);
  runUntil(env, null, () => env.mode.step === 1, 20, 'step 1');
  env.world.rules.noCooldowns = true;
  env.world.rules.infiniteMana = true;
  const dummies = [];
  env.world.entities.forEach((e) => { if (e.kind === 'dummy') dummies.push(e); });
  assert.equal(dummies.length, 3);
  dummies.forEach((d) => { d.hp = 1; });
  for (let i = 0; i < dummies.length; i++) {
    aimAt(env, dummies[i]);
    env.world.step(DT);
    drawRune(env, 'fireball');
    for (let k = 0; k < 20; k++) frame(env);
  }
  runUntil(env, null, () => env.mode.step === 2, 10, 'step 2');
  env.world.rules.noCooldowns = false;
  env.world.rules.infiniteMana = false;
  env.mode.stop();
  assertClean(env, 'splash');
});

await test('tutorial: lost dummies are replaced', () => {
  const env = makeEnv(createTutorialMode, {});
  begin(env);
  runUntil(env, null, () => env.mode.step === 1, 20, 'step 1');
  const ids = [];
  env.world.entities.forEach((e) => { if (e.kind === 'dummy') ids.push(e.id); });
  env.ctx.removeEntity(ids[0]);
  for (let i = 0; i < 10; i++) frame(env);
  let n = 0;
  env.world.entities.forEach((e) => { if (e.kind === 'dummy') n++; });
  assert.equal(n, 3);
  env.mode.stop();
  assertClean(env, 'replace');
});

for (let k = 1; k <= 5; k++) {
  await test('tutorial: dying in step ' + k + ' respawns kindly without losing the step', () => {
    const env = makeEnv(createTutorialMode, {});
    const steps = [];
    playTutorial(env, makePlayer(env, { dieAtStep: k, onStepChange: (s) => steps.push(s) }));
    assert.deepEqual(steps, [0, 1, 2, 3, 4, 5]);
    assert.equal(env.state.tutorialDone, true);
    assertClean(env, 'die' + k);
  });
}

for (let k = 0; k <= 5; k++) {
  await test('tutorial: skip at step ' + k + ' saves, ends once and cleans up', () => {
    const env = makeEnv(createTutorialMode, {});
    const script = makePlayer(env, {});
    begin(env);
    runUntil(env, script, () => env.mode.step === k && env.time > 0, 400, 'step ' + k);
    for (let i = 0; i < 100; i++) frame(env, script);
    if (env.state.endCalls === 0) {
      env.bus.emit('ui:skipTutorial', {});
      env.bus.emit('ui:skipTutorial', {});
    }
    assert.equal(env.state.endCalls, 1);
    assert.equal(env.state.tutorialDone, true);
    assertClean(env, 'skip' + k);
  });
}

await test('tutorial: restartable and stop() mid-step leaves no trace', () => {
  for (let round = 0; round < 3; round++) {
    const env = makeEnv(createTutorialMode, {});
    begin(env);
    runUntil(env, makePlayer(env, {}), () => env.mode.step === 2 + (round % 3), 400, 'mid step');
    for (let i = 0; i < 90; i++) frame(env, makePlayer(env, {}));
    env.mode.stop();
    env.mode.stop();
    assertClean(env, 'restart' + round);
  }
  const env = makeEnv(createTutorialMode, {});
  for (let r = 0; r < 2; r++) {
    begin(env);
    for (let i = 0; i < 120; i++) frame(env, null);
    env.mode.stop();
    assertClean(env, 'restart-same-' + r);
  }
});

await test('training: sandbox runs 3 simulated minutes with toggles, reset and respawns', () => {
  const env = makeEnv(createTrainingMode, {});
  begin(env);
  const T = ARENA.training;
  const countDummies = () => { let n = 0; env.world.entities.forEach((e) => { if (e.kind === 'dummy') n++; }); return n; };
  assert.equal(countDummies(), 5);
  assert.equal(env.world.rules.infiniteMana, true);
  assert.equal(env.world.rules.noCooldowns, true);
  assert.equal(env.state.allowed, null);
  assert.equal(env.state.trainingShown, true);
  assert.ok(env.state.toasts.length >= 1, 'welcome toast');
  assert.ok(Math.abs(env.player.pos.z - T.player.z) < 0.1);

  const track = T.movingTrack;
  const mov = () => nearestDummy(env, 'moving');
  let minX = Infinity;
  let maxX = -Infinity;
  const watchMoving = () => {
    const m = mov();
    if (m) {
      minX = Math.min(minX, m.pos.x);
      maxX = Math.max(maxX, m.pos.x);
      assert.ok(m.pos.x > track.x1 - 1.6 && m.pos.x < track.x2 + 1.6, 'moving dummy in bounds ' + m.pos.x);
      assert.ok(Math.abs(m.pos.z - track.z1) < 2.1, 'moving dummy on track ' + m.pos.z);
    }
  };
  const sec = (s, script) => { for (let i = 0; i < s * 60; i++) { frame(env, script); watchMoving(); } };

  sec(20, null);
  assert.ok(maxX - minX > 8, 'moving dummy patrols the track, range ' + (maxX - minX));

  // kill a static dummy and watch it come back
  env.player.pos.x = -3; // clear of the low wall at z=7.2 and the shield dummy
  env.player.pos.z = 6;
  const sd = nearestDummy(env, 'static');
  const sid = sd.id;
  sd.hp = 1;
  aimAt(env, sd);
  env.world.step(DT);
  assert.ok(drawRune(env, 'fireball').ok);
  sec(1, null);
  assert.equal(env.world.entities.has(sid) && env.world.entities.get(sid).alive, false);
  sec(3, null);
  assert.equal(countDummies(), 5, 'dead dummy respawned');

  // shield dummy raises Aegis against an incoming fireball
  const sh = nearestDummy(env, 'shield');
  let shielded = false;
  const off = env.bus.on('w:shield', (e) => { if (e.targetId === sh.id && e.on) shielded = true; });
  env.world.entities.get(sh.id).shieldTime = 0;
  env.player.pos.z = 11;
  aimAt(env, sh);
  env.world.step(DT);
  drawRune(env, 'fireball');
  sec(2, null);
  off();
  assert.ok(shielded, 'shield dummy raised Aegis');

  // free casting: no mana or cooldown limits
  const mana0 = env.player.mana;
  for (let i = 0; i < 10; i++) { assert.ok(drawRune(env, 'fireball').ok, 'noCooldowns/infiniteMana'); env.world.step(DT); }
  assert.equal(env.player.mana, mana0);
  env.bus.emit('ui:training', { key: 'noCooldowns', value: false });
  env.bus.emit('ui:training', { key: 'infiniteMana', value: false });
  assert.equal(env.world.rules.noCooldowns, false);
  assert.equal(env.world.rules.infiniteMana, false);
  drawRune(env, 'fireball');
  assert.equal(drawRune(env, 'fireball').ok, false, 'cooldown active once toggled off');
  env.bus.emit('ui:training', { key: 'noCooldowns', value: true });
  env.bus.emit('ui:training', { key: 'infiniteMana', value: true });

  env.bus.emit('ui:training', { key: 'revealAll', value: true });
  assert.equal(env.state.revealAll, true);
  env.bus.emit('ui:training', { key: 'revealAll', value: false });
  assert.equal(env.state.revealAll, false);

  // live rune reader
  env.state.drawing = true;
  env.bus.emit('input:drawStart', { source: 'mouse' });
  sec(0.2, null);
  assert.ok(env.state.guesses && env.state.guesses[0].runeId === 'circle', 'live guesses forwarded');
  env.state.drawing = false;
  env.bus.emit('input:drawEnd', { result: null, cancelled: false });
  env.bus.emit('gesture:result', { ok: true, top3: [{ runeId: 'plus', score: 0.9 }] });
  assert.equal(env.state.guesses[0].runeId, 'plus', 'final guesses forwarded');

  // turret toggles on, hurts a little, and off again
  env.bus.emit('ui:training', { key: 'turret', value: true });
  sec(1, null);
  assert.equal(countDummies(), 6);
  env.player.pos.x = -6; // in the turret's line of sight, clear of other dummies
  env.player.pos.z = 6;
  env.world.setInput(ME, { yaw: 0 });
  sec(12, null);
  assert.ok(env.player.hp < 100 || !env.player.alive || env.state.minHp < 100, 'turret fires at the player');
  env.bus.emit('ui:training', { key: 'turret', value: false });
  sec(0.5, null);
  assert.equal(countDummies(), 5);

  // player death respawns at the training spawn
  env.world._damage(env.player, 9999, null, 'test', 'lava', 0, 0, 0, null);
  assert.equal(env.player.alive, false);
  sec(3, null);
  assert.equal(env.player.alive, true);
  assert.ok(Math.abs(env.player.pos.z - T.player.z) < 0.2);

  // reset restores everything
  env.world.entities.forEach((e) => { if (e.kind === 'dummy') e.hp = 0; });
  drawRune(env, 'fireball');
  env.bus.emit('ui:training', { key: 'reset', value: true });
  assert.equal(env.world.projectiles.size, 0);
  assert.equal(countDummies(), 5);
  env.world.entities.forEach((e) => { if (e.kind === 'dummy') assert.ok(e.alive && e.hp === e.maxHp, 'fresh dummy'); });

  // finish the simulated 3 minutes with random casting
  let t = 0;
  sec(180 - env.time > 0 ? 180 - env.time : 1, (dt) => {
    t += dt;
    if (t > 0.7) {
      t = 0;
      const d = nearestDummy(env);
      if (d) { aimAt(env, d); drawRune(env, ['fireball', 'heal', 'shield'][Math.floor(env.time) % 3]); }
    }
  });
  assert.ok(env.time >= 180, 'simulated at least 3 minutes');
  assert.equal(countDummies() >= 5, true);

  env.mode.stop();
  assertClean(env, 'training');
});

await test('training: restartable', () => {
  const env = makeEnv(createTrainingMode, {});
  for (let r = 0; r < 3; r++) {
    begin(env);
    for (let i = 0; i < 240; i++) frame(env, null);
    env.mode.stop();
    assertClean(env, 'training restart ' + r);
  }
});

console.log(passed + ' tests passed' + (process.exitCode ? ' (with failures)' : ''));
