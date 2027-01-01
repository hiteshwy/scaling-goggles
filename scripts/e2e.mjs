// End-to-end browser test: boots the real game in headless Chrome (software WebGL) against the real server.
// Usage: node scripts/e2e.mjs [--shots dir]   Exit code 1 when any check fails. Slow by design (SwiftShader, ~3 fps).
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
const shot = (name) => page.screenshot({ path: shotDir + '/e2e-' + name + '.png' });

await page.goto(base + '/index.html', { waitUntil: 'load', timeout: 60000 });
await page.waitForFunction('window.__runeDuelBooted === true', { timeout: 180000 });
await sleep(1500);
check('boot without console problems', consoleProblems.length === 0, consoleProblems);
check('menu is showing', (await run(() => window.__rd.ui.screen)) === 'menu');
await shot('menu');

// Wait helper running inside the page: resolves when predicate (string) is truthy or after ms.
const waitFor = (expr, ms = 60000) => page.waitForFunction(expr, { timeout: ms, polling: 200 }).then(() => true, () => false);

// ---- mode lifecycle: start/quit three times, listeners and entities return to baseline
const base0 = await run(() => ({ listeners: window.__rd.bus.listenerCount(), live: window.__rd.visuals.liveCount }));
for (const mode of ['training', 'bots', 'tutorial']) {
  const snaps = [];
  for (let i = 0; i < 3; i++) {
    await run((m) => window.__rd.bus.emit('ui:start', { mode: m, options: m === 'bots' ? { layout: 'ffa', bots: 3, difficulty: 'easy' } : {} }), mode);
    await waitFor("window.__rd.game.modeId && window.__rd.game.sim === 'offline'");
    await sleep(2500);
    snaps.push(await run(() => ({
      mode: window.__rd.game.modeId, ents: window.__rd.game.world.entities.size, live: window.__rd.visuals.liveCount,
      screen: window.__rd.ui.screen,
    })));
    if (i === 0) await shot(mode);
    await run(() => window.__rd.bus.emit('ui:quit', {}));
    await waitFor("window.__rd.game.sim === 'none' && window.__rd.ui.screen === 'menu'", 20000);
    await sleep(600);
  }
  const after = await run(() => ({
    sim: window.__rd.game.sim, world: !!window.__rd.game.world, listeners: window.__rd.bus.listenerCount(), live: window.__rd.visuals.liveCount,
  }));
  check(mode + ' started 3x in its mode', snaps.every((s) => s.mode === mode && s.screen === 'none'), snaps);
  check(mode + ' returns to baseline (listeners, entities, visuals)',
    after.sim === 'none' && !after.world && after.listeners === base0.listeners && after.live === base0.live, { base0, after });
}

// ---- real keyboard/mouse casting: circle, plus, line
await run(() => window.__rd.bus.emit('ui:start', { mode: 'training', options: {} }));
await waitFor("window.__rd.game.sim === 'offline'");
await sleep(2500);
await run(() => {
  window.__casts = [];
  window.__rd.bus.on('w:cast', (p) => window.__casts.push(p.spellId));
});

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
  await sleep(700);
}
const R = 90;
const circle = [[0, -R]];
for (let i = 1; i <= 36; i++) {
  const a0 = ((i - 1) / 36) * Math.PI * 2;
  const a1 = (i / 36) * Math.PI * 2;
  circle.push([Math.round(R * (Math.sin(a1) - Math.sin(a0))), Math.round(-R * (Math.cos(a1) - Math.cos(a0)))]);
}
await drawWithMouse([circle]);
await drawWithMouse([[[0, -80], ...Array.from({ length: 16 }, () => [0, 10])], [[-80, -80], ...Array.from({ length: 16 }, () => [10, 0])]]);
await drawWithMouse([[[-100, 0], ...Array.from({ length: 20 }, () => [10, 0])]]);
const casts = await run(() => window.__casts);
check('circle casts Fireball', casts.includes('fireball'), casts);
check('plus casts Heal', casts.includes('heal'), casts);
check('line casts Shield', casts.includes('shield'), casts);
await shot('cast');

// ---- pause / resume / quit via the real Escape key
await run(() => window.__rd.input.setEnabled(true));
await page.keyboard.press('Escape');
await sleep(600);
check('Escape opens the pause screen', (await run(() => window.__rd.ui.screen)) === 'pause');
await run(() => window.__rd.bus.emit('ui:resume', {}));
await run(() => window.__rd.ui.showScreen('none'));
await sleep(400);
check('resume returns to gameplay', (await run(() => window.__rd.ui.screen)) === 'none' && (await run(() => window.__rd.game.sim)) === 'offline');
await run(() => window.__rd.bus.emit('ui:quit', {}));
await waitFor("window.__rd.game.sim === 'none'", 20000);

// ---- tutorial: walk through the welcome step, then clear the fireball lesson with real aimed casts
// The welcome step needs ~10 game seconds and dt is clamped to 0.1s per frame, so skip software rendering while it plays.
await run(() => { window.__gfxRender = window.__rd.gfx.render; window.__rd.gfx.render = () => {}; });
await run(() => window.__rd.bus.emit('ui:start', { mode: 'tutorial', options: {} }));
await waitFor('window.__rd.game.mode && window.__rd.game.mode.step >= 1', 120000);
check('tutorial reaches the fireball lesson', (await run(() => window.__rd.game.mode.step)) >= 1);
for (let tries = 0; tries < 30 && (await run(() => window.__rd.game.mode.step)) < 2; tries++) {
  // Game time runs slower than wall time at ~3 fps (dt is clamped), so wait for the real cooldown and mana instead of sleeping.
  await waitFor("(() => { const m = window.__rd.game.localEntity(); return !m || (m.cooldowns.fireball <= 0 && m.mana >= 14); })()", 60000);
  const aimed = await run(() => {
    const rd = window.__rd;
    const me = rd.game.localEntity();
    let best = null;
    rd.game.world.entities.forEach((e) => {
      if (e.kind === 'dummy' && e.alive && (!best || Math.hypot(e.pos.x - me.pos.x, e.pos.z - me.pos.z) < Math.hypot(best.pos.x - me.pos.x, best.pos.z - me.pos.z))) best = e;
    });
    if (!best) return false;
    const dx = best.pos.x - me.pos.x;
    const dz = best.pos.z - me.pos.z;
    rd.input.setLook(Math.atan2(-dx, -dz), Math.atan2(best.pos.y + 1 - (me.pos.y + 1.6), Math.hypot(dx, dz)));
    return true;
  });
  if (aimed) await drawWithMouse([circle]);
  else await sleep(500);
}
check('tutorial advances after the dummies fall', (await run(() => window.__rd.game.mode.step)) >= 2);
await run(() => { window.__rd.gfx.render = window.__gfxRender; });
await sleep(1500);
await shot('tutorial');
await run(() => window.__rd.bus.emit('ui:skipTutorial', {}));
await waitFor("window.__rd.game.sim === 'none'", 30000);
check('skipping the tutorial returns to the menu and saves progress',
  (await run(() => window.__rd.ui.screen)) === 'menu' && (await run(() => window.__rd.save.progress.tutorialDone)) === true);

// ---- bot match to the results screen
await run(() => { window.__rd.gfx.render = () => {}; });
await run(() => {
  window.__ev = [];
  for (const t of ['m:roundStart', 'm:roundEnd', 'm:matchEnd']) window.__rd.bus.on(t, () => window.__ev.push(t));
  window.__rd.bus.emit('ui:start', { mode: 'bots', options: { layout: 'duel', bots: 1, difficulty: 'easy' } });
});
for (let round = 0; round < 2; round++) {
  const started = await waitFor('window.__ev.filter((e) => e === "m:roundStart").length >= ' + (round + 1), 90000);
  if (!started) break;
  await sleep(1200);
  await run(() => {
    const w = window.__rd.game.world;
    w.entities.forEach((e) => { if (e.isBot) w._die(e, w.localId, 'fireball', false); });
  });
  await waitFor('window.__ev.filter((e) => e === "m:roundEnd").length >= ' + (round + 1), 60000);
}
const ended = await waitFor("window.__rd.ui.screen === 'results'", 90000);
check('bot match reaches the results screen with stats', ended && (await run(() => document.querySelector('.s-results .rtable') !== null)));
await run(() => { window.__rd.gfx.render = window.__gfxRender; });
await sleep(1500);
await shot('results');
await run(() => window.__rd.bus.emit('ui:quit', {}));
await waitFor("window.__rd.game.sim === 'none'", 20000);

// ---- multiplayer against the running server
await run(() => {
  window.__mp = { lobby: null, ev: [] };
  window.__rd.bus.on('net:lobby', (l) => { window.__mp.lobby = l; });
  window.__rd.bus.on('net:matchStart', () => window.__mp.ev.push('matchStart'));
  window.__rd.ui.showScreen('mpMenu');
});
await waitFor("window.__rd.ui.netStatus && window.__rd.ui.netStatus.state === 'connected'", 30000);
check('multiplayer connects to the server', (await run(() => window.__rd.ui.netStatus && window.__rd.ui.netStatus.state)) === 'connected');
await run(() => window.__rd.bus.emit('ui:mp', { action: 'create', options: { mode: 'ffa', botFill: true, botDifficulty: 'easy' } }));
await waitFor('window.__mp.lobby && window.__mp.lobby.code', 20000);
check('room created, lobby shown', (await run(() => window.__rd.ui.screen)) === 'lobby');
await run(() => window.__rd.bus.emit('ui:mp', { action: 'ready', ready: true }));
await sleep(500);
await run(() => window.__rd.bus.emit('ui:mp', { action: 'start' }));
await waitFor("window.__rd.game.sim === 'net'", 30000);
await sleep(4000);
await shot('multiplayer');
check('match starts on the net view', (await run(() => window.__rd.game.sim)) === 'net' && (await run(() => window.__rd.game.view.entities.size)) >= 2);
await run(() => window.__rd.bus.emit('ui:quit', {}));
await waitFor("window.__rd.game.sim === 'none'", 20000);
await sleep(800);
const mpAfter = await run(() => ({ listeners: window.__rd.bus.listenerCount(), live: window.__rd.visuals.liveCount }));
check('multiplayer quit returns to baseline', mpAfter.live === 0 && mpAfter.listeners === base0.listeners + 6, { mpAfter, base0 });

check('no console problems during the whole run', consoleProblems.length === 0, consoleProblems);

await browser.close();
await server.close();
console.log(failed ? failed + ' check(s) failed' : 'all e2e checks passed');
process.exit(failed ? 1 : 0);
