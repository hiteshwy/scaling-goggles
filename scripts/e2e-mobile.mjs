// Mobile layout + touch-flow e2e against the real game (headless Chrome, software WebGL, touch emulation).
// Usage: node scripts/e2e-mobile.mjs [--sizes 667x375,640x360,568x320] [--no-touch]   Screenshots: .shots/mobile-*.png
// Asserts: no visible HUD/touch/guide boxes overlap, nothing leaves the viewport, rotate hint in portrait, touch casting works.
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';
import { createStaticServer } from './static.mjs';

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : d; };
const SIZES = opt('sizes', '667x375,640x360,568x320').split(',').filter((s) => /x/.test(s)).map((s) => s.split('x').map(Number));
mkdirSync('.shots', { recursive: true });

const server = createStaticServer();
await new Promise((r) => server.listen(0, r));
const base = 'http://127.0.0.1:' + server.address().port;
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME || '/usr/local/bin/google-chrome',
  headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
});

let failed = 0;
const problems = [];
function check(name, ok, detail) {
  console.log((ok ? '  ok   ' : '  FAIL ') + name + (!ok && detail !== undefined ? '  ' + JSON.stringify(detail) : ''));
  if (!ok) failed++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Runs in the page. Returns overlaps between visible layout boxes and boxes outside the viewport.
function audit(mode) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const HUD = ['.hud-tl > *', '.hud-top .score-row', '.hud-top .timer', '.hud-bar .orb', '.hud-bar .hot-wrap', '.chips', '.feed > *',
    '.rd-joy-hint', '.rd-cast', '.rd-jump', '.guide .lumen', '.guide .g-scroll', '.guide .g-top button', '.training .tr-panel',
    '.training button', '.xhair'];
  const SCREEN = ['.screen .panel', '.screen .btn', '.screen .ibtn', '.screen h1', '.screen h2'];
  const sels = mode === 'screen' ? SCREEN : HUD;
  const items = [];
  const seen = new Set();
  for (const s of sels) {
    document.querySelectorAll(s).forEach((el) => {
      if (seen.has(el)) return;
      seen.add(el);
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) < 0.05 || el.closest('.gone, .hidden, [hidden]')) return;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return;
      // ancestors with opacity 0 (screens fading, layers hidden)
      for (let p = el.parentElement; p; p = p.parentElement) {
        const c = getComputedStyle(p);
        if (c.display === 'none' || c.visibility === 'hidden' || Number(c.opacity) < 0.05) return;
      }
      items.push({ name: s + (el.className && typeof el.className === 'string' ? '.' + el.className.split(' ')[0] : '') + (el.textContent ? '[' + el.textContent.trim().slice(0, 14) + ']' : ''), el, r });
    });
  }
  const out = { overlaps: [], clipped: [], small: [], count: items.length };
  for (const a of items) {
    const r = a.r;
    if (r.left < -1 || r.top < -1 || r.right > vw + 1 || r.bottom > vh + 1) {
      // scrollable containers may extend past the viewport legitimately
      let scroll = false;
      for (let p = a.el.parentElement; p; p = p.parentElement) {
        const o = getComputedStyle(p).overflowY;
        if ((o === 'auto' || o === 'scroll') && p.scrollHeight > p.clientHeight) { scroll = true; break; }
      }
      if (!scroll) out.clipped.push({ n: a.name, r: [r.left, r.top, r.right, r.bottom].map(Math.round) });
    }
    if ((a.el.matches('button,.btn,.ibtn,.rd-btn')) && (r.width < 30 || r.height < 30)) out.small.push({ n: a.name, w: Math.round(r.width), h: Math.round(r.height) });
  }
  if (mode !== 'screen') {
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const a = items[i]; const b = items[j];
        if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
        if (a.el.matches('.xhair') || b.el.matches('.xhair')) continue;
        const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
        const hh = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
        if (w > 2 && hh > 2) out.overlaps.push(a.name + ' x ' + b.name + ' (' + Math.round(w) + 'x' + Math.round(hh) + ')');
      }
    }
  }
  return out;
}

async function openPage(w, h, touch = true) {
  const page = await browser.newPage();
  await page.setViewport({ width: w, height: h, deviceScaleFactor: 1, isMobile: touch, hasTouch: touch, isLandscape: w > h });
  // The static test server has no socket.io; the browser logs that 404 without a URL. Other 404s are caught by the response hook below.
  page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !/Failed to load resource.*404/.test(m.text())) problems.push(m.type() + ': ' + m.text()); });
  page.on('response', (r) => { if (r.status() >= 400 && !/favicon|socket\.io/.test(r.url())) problems.push('HTTP ' + r.status() + ' ' + r.url()); });
  page.on('pageerror', (e) => problems.push('pageerror: ' + (e.stack || e.message)));
  await page.goto(base + '/index.html', { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction('window.__runeDuelBooted === true', { timeout: 240000 });
  await sleep(1500);
  return page;
}

const waitFor = (page, expr, ms = 90000) => page.waitForFunction(expr, { timeout: ms, polling: 250 }).then(() => true, () => false);

async function layoutCheck(page, tag, mode) {
  await sleep(500);
  if (mode === 'screen') await page.waitForFunction("(() => { const s = document.querySelector('.screen.in'); return !s || Number(getComputedStyle(s).opacity) > 0.95; })()", { timeout: 15000, polling: 200 }).catch(() => {});
  const a = await page.evaluate(audit, mode);
  await page.screenshot({ path: '.shots/mobile-' + tag + '.png' });
  check(tag + ': no overlaps (' + a.count + ' boxes)', a.overlaps.length === 0, a.overlaps);
  check(tag + ': nothing clipped', a.clipped.length === 0, a.clipped);
  check(tag + ': tap targets >= 30px', a.small.length === 0, a.small);
}

for (const [w, h] of SIZES) {
  const sz = w + 'x' + h;
  console.log('== ' + sz);
  const page = await openPage(w, h);
  await layoutCheck(page, sz + '-menu', 'screen');
  const results = { victory: true, rows: [{ name: 'You', isLocal: true, kills: 3, deaths: 1, damage: 420, accuracy: 0.62 }, { name: 'Bot Bramble', kills: 1, deaths: 3, damage: 180, accuracy: 0.4 }, { name: 'Bot Fern', kills: 0, deaths: 2, damage: 90, accuracy: 0.3 }] };
  const screens = [['settings', {}], ['grimoire', {}], ['botSetup', {}], ['mpMenu', {}], ['results', results], ['pause', { restart: true }]];
  for (const [name, data] of screens) {
    await page.evaluate((n, d) => window.__rd.ui.showScreen(n, d), name, data);
    await layoutCheck(page, sz + '-' + name, 'screen');
  }
  await page.evaluate(() => window.__rd.ui.showScreen('menu'));

  const modes = [['training', {}], ['tutorial', {}], ['bots', { layout: 'duel', bots: 1, difficulty: 'easy' }]];
  for (const [mode, options] of modes) {
    await page.evaluate((m, o) => window.__rd.bus.emit('ui:start', { mode: m, options: o }), mode, options);
    const ok = await waitFor(page, "window.__rd.game.modeId && window.__rd.game.sim === 'offline' && window.__rd.ui.screen === 'none'");
    check(sz + '-' + mode + ': started', ok);
    await sleep(3000);
    await layoutCheck(page, sz + '-' + mode, 'hud');
    await page.evaluate(() => window.__rd.bus.emit('ui:quit', {}));
    await waitFor(page, "window.__rd.game.sim === 'none' && window.__rd.ui.screen === 'menu'", 30000);
    await sleep(500);
  }
  await page.close();
}

// ---- portrait rotate hint
{
  console.log('== 360x640 portrait');
  const page = await openPage(360, 640);
  await page.evaluate(() => window.__rd.bus.emit('ui:start', { mode: 'training', options: {} }));
  await waitFor(page, "window.__rd.game.sim === 'offline'");
  await sleep(2500);
  const vis = await page.evaluate(() => {
    const el = document.querySelector('.rotate-hint');
    if (!el) return { found: false };
    const cs = getComputedStyle(el); const r = el.getBoundingClientRect();
    return { found: true, display: cs.display, opacity: cs.opacity, w: r.width, h: r.height, text: el.textContent.trim().slice(0, 60) };
  });
  check('portrait: rotate hint visible', vis.found && vis.display !== 'none' && Number(vis.opacity) > 0.5 && vis.w > 200, vis);
  await page.screenshot({ path: '.shots/mobile-360x640-portrait.png' });
  await page.close();
}

// ---- touch flow (667x375 training)
if (!args.includes('--no-touch')) {
  console.log('== touch flow');
  const page = await openPage(667, 375);
  await page.evaluate(() => window.__rd.bus.emit('ui:start', { mode: 'training', options: {} }));
  await waitFor(page, "window.__rd.game.sim === 'offline' && window.__rd.ui.screen === 'none'");
  await sleep(2500);
  await page.evaluate(() => {
    window.__casts = [];
    window.__rd.bus.on('w:cast', (p) => window.__casts.push(p.spellId));
    window.__res = [];
    window.__rd.bus.on('gesture:result', (r) => window.__res.push({ ok: r.ok, rune: r.runeId || r.rune, score: r.score, strokes: r.strokes && r.strokes.length, reason: r.reason }));
  });
  const cdp = await page.createCDPSession();
  const tp = (x, y, i) => ({ x, y, id: i, radiusX: 4, radiusY: 4, force: 1 });
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
  const center = (sel) => page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }, sel);
  const wait = (expr) => waitFor(page, expr, 15000);

  // Each event lists only the changed finger (puppeteer convention).
  async function drawStroke(pts, fid) {
    await touch('touchStart', [tp(pts[0][0], pts[0][1], fid)]);
    for (let i = 1; i < pts.length; i++) { await touch('touchMove', [tp(pts[i][0], pts[i][1], fid)]); await sleep(35); }
    const e = pts[pts.length - 1];
    await touch('touchEnd', [tp(e[0], e[1], fid)]);
  }
  // tap: press and release Cast quickly, then draw with a finger; the cast fires after the last lift.
  async function castTap(strokes) {
    // Headless CDP round trips take >260 ms, which would read as a hold; dispatch the tap in one tick instead.
    await page.evaluate(() => {
      const b = document.querySelector(".rd-cast");
      const r = b.getBoundingClientRect();
      const t = new Touch({ identifier: 77, target: b, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 });
      for (const type of ["touchstart", "touchend"]) b.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, changedTouches: [t], touches: type === "touchstart" ? [t] : [], targetTouches: [] }));
    });
    await sleep(200);
    if (process.env.DBG) console.log("drawing after tap", await page.evaluate(() => [window.__rd.input.state.drawing, window.__rd.input.enabled]));
    for (const s of strokes) { await drawStroke(s, 1); if (process.env.DBG) console.log("after stroke", await page.evaluate(() => [window.__rd.input.state.drawing, window.__rd.gesture.strokeCount, window.__rd.gesture.inkLength])); await sleep(120); }
  }
  // hold: keep Cast pressed while a second finger draws, then release Cast to cast.
  async function castHold(strokes) {
    const [cx, cy] = await center('.rd-cast');
    await touch('touchStart', [tp(cx, cy, 9)]);
    await sleep(400);
    for (const s of strokes) { await drawStroke(s, 1); await sleep(150); }
    await touch('touchEnd', [tp(cx, cy, 9)]);
  }
  const circle = [];
  for (let k = 0; k <= 24; k++) { const a = k / 24 * Math.PI * 2; circle.push([333 + 70 * Math.cos(a), 170 + 70 * Math.sin(a)]); }
  const V = []; const Hh = [];
  for (let k = 0; k <= 10; k++) { V.push([333, 110 + 12 * k]); Hh.push([273 + 12 * k, 170]); }
  const dump = () => page.evaluate(() => ({ c: window.__casts, r: window.__res, drawing: window.__rd.input.state.drawing, strokes: window.__rd.gesture.strokeCount, ink: window.__rd.gesture.inkLength }));

  // The draw mode auto-cancels after 2.5 s without ink; slow headless CDP round trips can exceed that, so retry.
  let fire = false;
  for (let attempt = 0; attempt < 3 && !fire; attempt++) { await castTap([circle]); fire = await wait("window.__casts.includes('fireball')"); }
  check("touch: tap Cast + finger circle casts Fireball", fire, await dump());
  await page.screenshot({ path: '.shots/mobile-touch-fireball.png' });
  await sleep(2500);
  await page.evaluate(() => { window.__casts.length = 0; window.__res.length = 0; });
  await castHold([V, Hh]);
  check('touch: hold Cast + two-stroke plus casts Heal', await wait("window.__casts.includes('heal')"), await dump());
  await sleep(1500);

  const camPos = () => page.evaluate(() => { const g = window.__rd.game; const e = g.view && g.view.entities.get(g.localId); return e ? [e.x !== undefined ? e.x : e.pos.x, e.z !== undefined ? e.z : e.pos.z] : null; });
  const p0 = await camPos();
  await touch('touchStart', [tp(90, 290, 3)]);
  for (let k = 1; k <= 12; k++) { await touch('touchMove', [tp(90, 290 - k * 6, 3)]); await sleep(120); }
  await sleep(1500);
  const p1 = await camPos();
  await touch('touchEnd', [tp(90, 218, 3)]);
  const moved = p0 && p1 ? Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) : -1;
  check('touch: joystick moves the player', moved > 0.3, { p0, p1, moved });
  await page.close();
}

check('zero console errors/warnings', problems.length === 0, problems.slice(0, 8));
await browser.close();
server.close();
console.log(failed ? failed + ' check(s) FAILED' : 'all mobile checks passed');
process.exit(failed ? 1 : 0);
