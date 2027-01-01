// Plays the whole tutorial in the real game (held Q + mousemove strokes, aimed with input.setLook), then checks that
// wobbly / rotated / off-size runes still cast the right spell in Training.
// Usage: node scripts/e2e-tutorial.mjs [--shots dir]   Exit code 1 on any failed check. Slow by design (SwiftShader).
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';
import { startServer } from '../server.js';

const args = process.argv.slice(2);
const shotDir = args.includes('--shots') ? args[args.indexOf('--shots') + 1] : '.shots';
mkdirSync(shotDir, { recursive: true });

const server = await startServer({ port: 0 });
const base = 'http://127.0.0.1:' + server.port;
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME || '/usr/local/bin/google-chrome',
  headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--window-size=1280,720'],
});
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: 1 });

const consoleProblems = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') consoleProblems.push(m.type() + ': ' + m.text()); });
page.on('pageerror', (e) => consoleProblems.push('pageerror: ' + (e.stack || e.message)));

let failed = 0;
function check(name, ok, detail) {
  console.log((ok ? '  ok   ' : '  FAIL ') + name + (detail !== undefined ? '  ' + JSON.stringify(detail) : ''));
  if (!ok) failed++;
}
const run = (fn, ...a) => page.evaluate(fn, ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = (expr, ms = 90000) => page.waitForFunction(expr, { timeout: ms, polling: 200 }).then(() => true, () => false);
// Software WebGL makes a frame cost seconds and the game clamps dt to 0.1s, so game time crawls. Rendering is switched
// off between screenshots; game logic, input and the UI run unchanged.
let renderOff = false;
const setRender = (off) => run((o) => {
  const g = window.__rd.gfx;
  if (!window.__gfxRender) window.__gfxRender = g.render;
  g.render = o ? () => {} : window.__gfxRender;
}, off);
async function shot(name) {
  await setRender(false);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  await page.screenshot({ path: shotDir + '/tut-' + name + '.png' });
  if (renderOff) await setRender(true);
}
const step = () => run(() => (window.__rd.game.mode ? window.__rd.game.mode.step : -1));

async function drawWithMouse(strokes) {
  await page.keyboard.down('KeyQ');
  await sleep(80);
  for (let s = 0; s < strokes.length; s++) {
    const pts = strokes[s];
    for (let i = 0; i < pts.length; i++) {
      await page.evaluate((dx, dy) => window.dispatchEvent(new MouseEvent('mousemove', { movementX: dx, movementY: dy })), pts[i][0], pts[i][1]);
    }
    if (s < strokes.length - 1) await page.evaluate(() => window.__rd.gesture.penUp());
  }
  await sleep(80);
  await page.keyboard.up('KeyQ');
  await sleep(500);
}

// ---- stroke generators: absolute points -> rounded movement deltas
function toDeltas(abs, from = [0, 0]) {
  const out = [];
  let px = from[0];
  let py = from[1];
  for (const [x, y] of abs) {
    const rx = Math.round(x);
    const ry = Math.round(y);
    out.push([rx - px, ry - py]);
    px = rx;
    py = ry;
  }
  return out;
}
const rot = (pts, a) => pts.map(([x, y]) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)]);
let seed = 7;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

function circleAbs(R, o = {}) {
  const { wobble = 0, ratio = 1, rotation = 0, start = 0, dir = 1, turns = 1.08, n = 40 } = o;
  const pts = [];
  const steps = Math.round(n * turns);
  for (let i = 0; i <= steps; i++) {
    const a = start + dir * (i / n) * Math.PI * 2;
    const r = R * (1 + wobble * Math.sin(i * 0.9 + rnd() * 2) + wobble * 0.4 * (rnd() - 0.5));
    pts.push([r * Math.sin(a) * ratio, -r * Math.cos(a)]);
  }
  return toDeltas(rot(pts, rotation));
}
const seg = (x0, y0, x1, y1, n, jitter) => Array.from({ length: n + 1 }, (_, i) => [
  x0 + ((x1 - x0) * i) / n + (rnd() - 0.5) * jitter, y0 + ((y1 - y0) * i) / n + (rnd() - 0.5) * jitter]);
const plusTwo = (S, tilt, jitter) => {
  const a = rot(seg(0, -S, 0, S, 16, jitter), tilt);
  const b = rot(seg(-S, 0, S, 0, 16, jitter), tilt);
  const end = a[a.length - 1];
  return [toDeltas(a), toDeltas(b, [Math.round(end[0]), Math.round(end[1])])];
};
const plusOne = (S, tilt, jitter) => [toDeltas(rot([
  ...seg(0, -S, 0, S, 14, jitter), ...seg(0, S, 0, 0, 7, jitter).slice(1), ...seg(0, 0, -S, 0, 7, jitter).slice(1), ...seg(-S, 0, S, 0, 14, jitter).slice(1)], tilt))];
const line = (L, tilt, jitter) => [toDeltas(rot(seg(-L / 2, 0, L / 2, 0, 20, jitter), tilt))];
const circlePlain = circleAbs(90);

await page.goto(base + '/index.html', { waitUntil: 'load', timeout: 60000 });
await page.waitForFunction('window.__runeDuelBooted === true', { timeout: 180000 });
await sleep(1500);
renderOff = true;
await setRender(true);
check('boot without console problems', consoleProblems.length === 0, consoleProblems);

// ============================================================ the whole tutorial
await run(() => {
  const g = window.__rd.ui.guide;
  const orig = g.show.bind(g);
  window.__guide = [];
  g.show = (t, o) => { if (window.__guide[window.__guide.length - 1] !== t) window.__guide.push(t); return orig(t, o); };
  window.__casts = [];
  window.__rd.bus.on('w:cast', (p) => { if (p.casterId === window.__rd.game.localId) window.__casts.push(p.spellId); });
  window.__blocks = 0;
  window.__rd.bus.on('w:shieldHit', (p) => { if (p.targetId === window.__rd.game.localId) window.__blocks++; });
  window.__rd.bus.emit('ui:start', { mode: 'tutorial', options: {} });
});
check('tutorial starts in the welcome step', await waitFor('window.__rd.game.mode && window.__rd.game.mode.step === 0', 120000));
await sleep(800);
await shot('0-welcome');
// move and look like a player would
await page.keyboard.down('KeyW');
await sleep(1500);
await page.keyboard.up('KeyW');
await run(() => window.__rd.input.setLook(window.__rd.input.state.yaw + 0.9, 0));
check('welcome advances to the fireball lesson', await waitFor('window.__rd.game.mode.step >= 1', 120000));
await sleep(500);
await shot('1-fireball-start');

const readyFor = (spell, mana) => waitFor(
  '(() => { const m = window.__rd.game.localEntity(); return !m || (m.alive && m.cooldowns.' + spell + ' <= 0 && m.mana >= ' + mana + '); })()', 90000);

function aimAt(kind) {
  return run((k) => {
    const rd = window.__rd;
    const me = rd.game.localEntity();
    let best = null;
    rd.game.world.entities.forEach((e) => {
      const match = k === 'bot' ? e.isBot : e.kind === k;
      if (match && e.alive && (!best || Math.hypot(e.pos.x - me.pos.x, e.pos.z - me.pos.z) < Math.hypot(best.pos.x - me.pos.x, best.pos.z - me.pos.z))) best = e;
    });
    if (!best) return false;
    const dx = best.pos.x - me.pos.x;
    const dz = best.pos.z - me.pos.z;
    rd.input.setLook(Math.atan2(-dx, -dz), Math.atan2(best.pos.y + 1 - (me.pos.y + 1.6), Math.hypot(dx, dz)));
    return true;
  }, kind);
}

let kills = 0;
for (let tries = 0; tries < 40 && (await step()) === 1; tries++) {
  await readyFor('fireball', 14);
  if (await aimAt('dummy')) await drawWithMouse([circlePlain]);
  else await sleep(500);
  const k = await run(() => window.__casts.filter((c) => c === 'fireball').length);
  if (k >= 1 && kills === 0) { kills = 1; await shot('1-fireball-first-cast'); }
}
check('fireball lesson completes (3 dummies)', (await step()) >= 2);
await shot('2-fireball-done');

// ---- Mending Light: the turret hurts us, then the guide asks for a plus
check('heal lesson reaches the teaching phase (plus ghost)', await waitFor('window.__guide.some((t) => t.indexOf("Draw a plus") >= 0)', 180000));
await shot('2-heal-start');
for (let tries = 0; tries < 6 && (await step()) === 2; tries++) {
  await readyFor('heal', 25);
  await drawWithMouse(plusTwo(90, 0, 3));
}
check('heal lesson completes', await waitFor('window.__rd.game.mode.step >= 3', 60000));
await shot('3-shield-start');

// ---- Aegis: draw the line when the guide shouts "Incoming!" and block three practice fireballs
for (let tries = 0; tries < 60 && (await step()) === 3 && (await run(() => window.__blocks)) < 3; tries++) {
  const incoming = await waitFor('window.__guide.length && window.__guide[window.__guide.length - 1].indexOf("Incoming") >= 0', 20000);
  if (!incoming) continue;
  if (await readyFor('shield', 18)) {
    await drawWithMouse(line(200, 0, 2));
    if (tries < 2) await shot('3-shield-block-' + tries);
  }
  // wait for the flash to pass before looking for the next one
  await waitFor('window.__guide[window.__guide.length - 1].indexOf("Incoming") < 0 || window.__rd.game.mode.step !== 3', 20000);
  await sleep(1500);
}
check('shield lesson completes (3 blocks)', await waitFor('window.__rd.game.mode.step >= 4', 90000), await run(() => window.__blocks));
await shot('4-duel-intro');

// ---- duel with Pip: circle to attack, plus when hurt, line when mana allows
check('Pip appears', await waitFor('(() => { let b = false; window.__rd.game.world.entities.forEach((e) => { if (e.isBot) b = true; }); return b; })()', 120000));
await shot('4-duel-pip');
let duelShot = false;
for (let tries = 0; tries < 150 && (await step()) === 4; tries++) {
  const low = await run(() => { const m = window.__rd.game.localEntity(); return m && m.alive && m.hp < m.maxHp * 0.45; });
  if (low && (await readyFor('heal', 25).catch(() => false))) {
    await drawWithMouse(plusTwo(90, 0, 2));
    continue;
  }
  await readyFor('fireball', 14);
  if (await aimAt('bot')) await drawWithMouse([circlePlain]);
  else await sleep(500);
  if (!duelShot && tries > 3) { duelShot = true; await shot('4-duel-fight'); }
}
check('duel victory advances to the finale', await waitFor('window.__rd.game.mode.step >= 5 || window.__rd.game.sim === "none"', 120000));
await sleep(1500);
await shot('5-finale');
check('tutorial progress saved at the finale', (await run(() => window.__rd.save.progress.tutorialDone)) === true);
check('finale returns to the main menu automatically', await waitFor("window.__rd.game.sim === 'none' && window.__rd.ui.screen === 'menu'", 120000));
await sleep(800);
await shot('6-menu-after');
check('tutorialDone is saved', (await run(() => window.__rd.save.progress.tutorialDone)) === true);
console.log('  guide lines seen:', JSON.stringify(await run(() => window.__guide)));
check('no console problems during the tutorial', consoleProblems.length === 0, consoleProblems);

// ============================================================ sloppy strokes in Training
await run(() => { window.__rd.bus.emit('ui:start', { mode: 'training', options: {} }); });
await waitFor("window.__rd.game.sim === 'offline' && window.__rd.game.modeId === 'training'");
await sleep(2500);
await run(() => { window.__casts = []; });

const variants = {
  fireball: [
    ['wobbly r=70', [circleAbs(70, { wobble: 0.06 })]],
    ['ellipse r=110 rot 30deg', [circleAbs(110, { ratio: 0.7, rotation: 0.52, wobble: 0.04 })]],
    ['small r=45 ccw start left', [circleAbs(45, { dir: -1, start: -Math.PI / 2, wobble: 0.03 })]],
    ['big r=160 overshoot', [circleAbs(160, { turns: 1.2, wobble: 0.05 })]],
    ['gap start bottom r=90', [circleAbs(90, { start: Math.PI, turns: 1.0, wobble: 0.08 })]],
  ],
  heal: [
    ['two strokes plain', plusTwo(90, 0, 0)],
    ['two strokes tilted 12deg sloppy', plusTwo(80, 0.21, 6)],
    ['two strokes small', plusTwo(45, -0.15, 3)],
    ['one stroke plain', plusOne(90, 0, 0)],
    ['one stroke tilted sloppy', plusOne(100, 0.17, 5)],
  ],
  shield: [
    ['flat', line(200, 0, 0)],
    ['tilted 10deg wobbly', line(180, 0.17, 6)],
    ['short 90px', line(90, 0, 2)],
    ['long 400px', line(400, -0.1, 8)],
    ['tilted -8deg', line(150, -0.14, 4)],
  ],
};

for (const [spell, list] of Object.entries(variants)) {
  for (const [name, strokes] of list) {
    const before = await run(() => window.__casts.length);
    await drawWithMouse(strokes);
    await waitFor('window.__casts.length > ' + before, 8000);
    const got = await run((b) => window.__casts.slice(b), before);
    check(spell + ' variant: ' + name, got.length === 1 && got[0] === spell, got);
  }
}
await shot('training-after-strokes');
check('no console problems in sloppy-stroke tests', consoleProblems.length === 0, consoleProblems);

await browser.close();
await server.close();
console.log(failed ? failed + ' check(s) failed' : 'all tutorial e2e checks passed');
process.exit(failed ? 1 : 0);
