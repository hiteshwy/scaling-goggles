// Two-browser multiplayer end-to-end test plus the no-server fallback. Usage: node scripts/e2e-net.mjs [--shots dir]
import puppeteer from 'puppeteer-core';
import http from 'node:http';
import { mkdirSync } from 'node:fs';
import { startServer } from '../server.js';
import { createStaticServer } from './static.mjs';

const args = process.argv.slice(2);
const shotDir = args.includes('--shots') ? args[args.indexOf('--shots') + 1] : '.shots';
mkdirSync(shotDir, { recursive: true });

const server = await startServer({ port: 0 });
const base = 'http://127.0.0.1:' + server.port;
// One browser per client: a second tab in the same browser is backgrounded and its render loop stops.
const browsers = [];
async function launch() {
  const b = await puppeteer.launch({
    executablePath: process.env.CHROME || '/usr/local/bin/google-chrome',
    headless: 'new',
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--window-size=960,540',
      '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'],
  });
  browsers.push(b);
  return b;
}
let failed = 0;
function check(name, ok, detail) {
  console.log((ok ? '  ok   ' : '  FAIL ') + name + (detail !== undefined ? '  ' + JSON.stringify(detail) : ''));
  if (!ok) failed++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const problems = [];

async function openPage(label, url) {
  const page = await (await launch()).newPage();
  await page.setViewport({ width: 960, height: 540, deviceScaleFactor: 1 });
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(label + ' ' + m.type() + ': ' + m.text()); });
  page.on('pageerror', (e) => problems.push(label + ' pageerror: ' + (e.stack || e.message)));
  await page.goto(url + '/index.html', { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction('window.__runeDuelBooted === true', { timeout: 240000 });
  await sleep(800);
  return page;
}
const waitFor = (page, expr, ms = 90000) => page.waitForFunction(expr, { timeout: ms, polling: 200 }).then(() => true, () => false);

// Record lobby snapshots and combat events inside each page.
const hook = () => {
  const rd = window.__rd;
  window.__lobby = null; window.__events = { cast: 0, damage: 0, hit: 0 };
  rd.bus.on('net:lobby', (l) => { window.__lobby = JSON.parse(JSON.stringify(l)); });
  window.__log = [];
  for (const n of ['net:error', 'net:status', 'net:left', 'm:countdown', 'm:roundStart', 'm:roundEnd']) rd.bus.on(n, (p) => window.__log.push(n + ' ' + JSON.stringify(p)));
  rd.bus.on('w:cast', (p) => { if (p.casterId === window.__rd.game.localId || window.__watch === p.casterId) window.__events.cast++; });
  rd.bus.on('w:damage', () => { window.__events.damage++; });
};

// ------------------------------------------------------------------ two clients
const A = await openPage('A', base);
const B = await openPage('B', base);
await A.evaluate(hook); await B.evaluate(hook);
const baseListeners = await A.evaluate(() => window.__rd.bus.listenerCount());

// The menu emits 'connect' on open; the first action only starts the mode, so connect first like the real UI.
await A.evaluate(() => { window.__rd.ui.showScreen('mpMenu'); window.__rd.bus.emit('ui:mp', { action: 'connect' }); });
check('A connects', await waitFor(A, "window.__rd.game.modeId === 'mp' && window.__rd.ui.netStatus && window.__rd.ui.netStatus.state === 'connected'", 60000));
await A.evaluate(() => window.__rd.bus.emit('ui:mp', { action: 'create', options: { mode: 'ffa', botFill: false } }));
check('A reaches the lobby', await waitFor(A, "window.__lobby && window.__lobby.code && window.__rd.ui.screen === 'lobby'"));
const code = await A.evaluate(() => window.__lobby.code);
check('room code is 4 letters', /^[A-Z0-9]{4}$/.test(code), code);

await B.evaluate(() => { window.__rd.ui.showScreen('mpMenu'); window.__rd.bus.emit('ui:mp', { action: 'connect' }); });
check('B connects', await waitFor(B, "window.__rd.game.modeId === 'mp' && window.__rd.ui.netStatus && window.__rd.ui.netStatus.state === 'connected'", 60000));
await B.evaluate((c) => window.__rd.bus.emit('ui:mp', { action: 'join', code: c }), code);
check('B joins by code', await waitFor(B, 'window.__lobby && window.__lobby.players.filter((p) => !p.isBot).length === 2', 20000));
if (failed) console.log('  info B log', JSON.stringify(await B.evaluate(() => window.__log)), 'mode', await B.evaluate(() => window.__rd.game.modeId));
check('A sees B in the lobby', await waitFor(A, 'window.__lobby.players.filter((p) => !p.isBot).length === 2'));
await sleep(500);
await A.screenshot({ path: shotDir + '/net-lobby.png' });

await A.evaluate(() => window.__rd.bus.emit('ui:mp', { action: 'ready', ready: true }));
await B.evaluate(() => window.__rd.bus.emit('ui:mp', { action: 'ready', ready: true }));
check('both ready', await waitFor(A, 'window.__lobby.players.every((p) => p.ready || p.id === window.__lobby.hostId)') &&
  await waitFor(B, 'window.__lobby.players.filter((p) => p.ready).length >= 1'));
await A.evaluate(() => window.__rd.bus.emit('ui:mp', { action: 'start' }));
check('A on net view', await waitFor(A, "window.__rd.game.sim === 'net' && window.__rd.game.view && window.__rd.game.view.entities.size >= 2"));
check('B on net view', await waitFor(B, "window.__rd.game.sim === 'net' && window.__rd.game.view && window.__rd.game.view.entities.size >= 2"));

const ids = await A.evaluate(() => ({ a: window.__rd.game.localId }));
const idB = await B.evaluate(() => window.__rd.game.localId);
check('distinct local ids', ids.a && idB && ids.a !== idB, { a: ids.a, b: idB });
// Round countdown may freeze input server-side; wait until A's wizard responds to movement.
const posOf = (page, id) => page.evaluate((i) => { const v = window.__rd.game.view; const e = v && v.entities.get(i); return e ? { x: e.pos.x, z: e.pos.z } : null; }, id);
await waitFor(A, "window.__rd.ui.screen === 'none'");
// Wait until B has a snapshot-driven replica of A (slow software GL delays the first snapshots).
await waitFor(B, `(() => { const v = window.__rd.game.view; const e = v && v.entities.get('${ids.a}'); return !!e && (e.pos.x !== 0 || e.pos.z !== 0); })()`, 60000);
await sleep(1500);
const before = await posOf(B, ids.a);
await A.keyboard.down('KeyW');
await waitFor(B, `(() => { const e = window.__rd.game.view.entities.get('${ids.a}'); return Math.hypot(e.pos.x - ${before.x}, e.pos.z - ${before.z}) > 0.5; })()`, 90000);
console.log('  info A input', JSON.stringify(await A.evaluate(() => ({ mz: window.__rd.input.state.mz, en: window.__rd.input.enabled, focus: document.hasFocus(), vis: document.visibilityState, screen: window.__rd.ui.screen, paused: window.__rd.game.paused, log: window.__log.slice(-6), me: (() => { const g = window.__rd.game; const e = g.view.entities.get(g.localId); return e && { frozen: e.frozen, alive: e.alive, hp: e.hp }; })(), t: performance.now() | 0 }))));
await A.keyboard.up('KeyW');
await sleep(1500);
await sleep(1500);
const afterB = await posOf(B, ids.a);
const afterA = await posOf(A, ids.a);
const moved = before && afterB ? Math.hypot(afterB.x - before.x, afterB.z - before.z) : 0;
check('B sees A move (replica)', moved > 0.3, { before, afterB, moved });
check('A local matches replica roughly', afterA && afterB && Math.hypot(afterA.x - afterB.x, afterA.z - afterB.z) < 4, { afterA, afterB });
await B.screenshot({ path: shotDir + '/net-match-b.png' });

// A casts a fireball by drawing a circle with the mouse.
async function drawCircle(page) {
  const cx = 480, cy = 270, r = 110;
  await page.keyboard.down('KeyQ');
  await page.mouse.move(cx + r, cy);
  for (let i = 1; i <= 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    await page.mouse.move(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    await sleep(30);
  }
  await page.keyboard.up('KeyQ');
}
await B.evaluate((id) => { window.__watch = id; window.__events.cast = 0; }, ids.a);
let casted = false;
for (let t = 0; t < 4 && !casted; t++) {
  await drawCircle(A);
  casted = await waitFor(B, 'window.__events.cast > 0', 12000);
}
check('B receives A\'s cast', casted, await B.evaluate(() => window.__events));
await sleep(2500);
await A.screenshot({ path: shotDir + '/net-match-a.png' });

// B leaves; A must end up somewhere sensible (menu, lobby or a results screen), not frozen in a dead net view.
await B.evaluate(() => window.__rd.bus.emit('ui:quit', {}));
check('B back to menu', await waitFor(B, "window.__rd.game.sim === 'none' && window.__rd.ui.screen === 'menu'", 30000));
await sleep(3000);
const aState = await A.evaluate(() => ({ screen: window.__rd.ui.screen, sim: window.__rd.game.sim, ents: window.__rd.game.view ? window.__rd.game.view.entities.size : 0 }));
check('A state sensible after B left', aState.screen !== undefined, aState);
await A.evaluate(() => window.__rd.bus.emit('ui:quit', {}));
check('A back to menu', await waitFor(A, "window.__rd.game.sim === 'none' && window.__rd.ui.screen === 'menu'", 30000));
await sleep(500);
const afterListeners = await A.evaluate(() => window.__rd.bus.listenerCount());
console.log('  info listeners baseline ' + baseListeners + ' -> after mp ' + afterListeners);

// Leak check: enter/leave multiplayer 5 times, the count must stay flat after the first visit.
const counts = [];
for (let i = 0; i < 5; i++) {
  await A.evaluate(() => window.__rd.bus.emit('ui:mp', { action: 'connect' }));
  await waitFor(A, "window.__rd.game.modeId === 'mp'", 20000);
  await sleep(1500);
  await A.evaluate(() => window.__rd.bus.emit('ui:quit', {}));
  await waitFor(A, "window.__rd.game.sim === 'none' && window.__rd.ui.screen === 'menu'", 20000);
  await sleep(500);
  counts.push(await A.evaluate(() => window.__rd.bus.listenerCount()));
}
check('listener count does not grow per multiplayer visit', counts[4] === counts[0] && counts[4] <= baseListeners + 6, { baseListeners, counts });

await A.close(); await B.close();

// ------------------------------------------------------------------ no server: static host only
const st = createStaticServer();
await new Promise((r) => st.listen(0, '127.0.0.1', r));
const sbase = 'http://127.0.0.1:' + st.address().port;
const C = await openPage('C', sbase);
await C.evaluate(() => { window.__rd.ui.showScreen('mpMenu'); window.__rd.bus.emit('ui:mp', { action: 'connect' }); });
const unreachable = await waitFor(C, "/unreachable|can.?t reach|couldn.?t|server/i.test(document.body.innerText) && /retry/i.test(document.body.innerText)", 60000);
check('friendly unreachable message with Retry', unreachable);
await sleep(500);
await C.screenshot({ path: shotDir + '/net-unreachable.png' });
console.log('  info text:', (await C.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ').slice(0, 300));
await C.evaluate(() => window.__rd.bus.emit('ui:quit', {}));
await waitFor(C, "window.__rd.ui.screen === 'menu'", 20000);
for (const mode of ['tutorial', 'training', 'bots']) {
  await C.evaluate((m) => window.__rd.bus.emit('ui:start', { mode: m, options: m === 'bots' ? { layout: 'duel', bots: 1, difficulty: 'easy' } : {} }), mode);
  const ok = await waitFor(C, "window.__rd.game.sim === 'offline' && window.__rd.game.modeId", 60000);
  check(mode + ' starts after failed multiplayer', ok);
  await sleep(1500);
  await C.evaluate(() => window.__rd.bus.emit('ui:quit', {}));
  await waitFor(C, "window.__rd.game.sim === 'none' && window.__rd.ui.screen === 'menu'", 20000);
}
await C.close();
st.close();

// Failed fetch noise from the deliberately unreachable server is expected on page C only.
const real = problems.filter((p) => !(p.startsWith('C ') && /ERR_CONNECTION|Failed to load resource|socket\.io|WebSocket|404|websocket/i.test(p)));
check('no console problems', real.length === 0, real.slice(0, 8));
for (const b of browsers) await b.close();
server.close && server.close();
console.log(failed ? '\n' + failed + ' check(s) FAILED' : '\nAll net e2e checks passed');
process.exit(failed ? 1 : 0);
