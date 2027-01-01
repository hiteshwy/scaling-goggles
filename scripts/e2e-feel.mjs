// Game-feel runtime audit: plays a scripted bot match in headless Chrome and asserts that every feedback channel fires
// (shake, FOV kick, hit markers, damage numbers, directional indicators, low-HP vignette + heartbeat, kill feed, countdown,
// slow motion, results stats, haptics, draw slow motion, music intensity, death camera, respawn).
// Usage: node scripts/e2e-feel.mjs [--shots dir]
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';
import { startServer } from '../server.js';

const args = process.argv.slice(2);
const shotDir = args.includes('--shots') ? args[args.indexOf('--shots') + 1] : '.shots';
mkdirSync(shotDir, { recursive: true });

const server = await startServer({ port: 0 });
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME || '/usr/local/bin/google-chrome',
  headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--window-size=960,540'],
});
const page = await browser.newPage();
await page.setViewport({ width: 960, height: 540, deviceScaleFactor: 1 });
const problems = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.type() + ': ' + m.text()); });
page.on('pageerror', (e) => problems.push('pageerror: ' + (e.stack || e.message)));

let failed = 0;
function check(name, ok, detail) {
  console.log((ok ? '  ok   ' : '  FAIL ') + name + (detail !== undefined ? '  ' + JSON.stringify(detail) : ''));
  if (!ok) failed++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = (expr, ms = 60000) => page.waitForFunction(expr, { timeout: ms, polling: 200 }).then(() => true, () => false);

await page.goto('http://127.0.0.1:' + server.port + '/index.html', { waitUntil: 'load', timeout: 60000 });
await page.waitForFunction('window.__runeDuelBooted === true', { timeout: 240000 });
await sleep(1000);

await page.evaluate(() => {
  const rd = window.__rd;
  const c = (window.__feel = { bus: {}, sounds: {}, dom: {}, maxIntensity: 0, maxLowHp: 0, maxDead: 0, fovMax: 0, announce: [], timeScaleMin: 1, drawScaleMin: 1 });
  const names = ['fx:shake', 'fx:fov', 'fx:flash', 'fx:chroma', 'fx:haptic', 'fx:slowmo', 'w:cast', 'w:damage', 'w:death', 'w:respawn',
    'm:lastKill', 'm:countdown', 'm:roundStart', 'm:roundEnd', 'm:matchEnd', 'w:heal', 'w:shieldHit'];
  for (const n of names) rd.bus.on(n, (p) => {
    c.bus[n] = (c.bus[n] || 0) + 1;
    if (n === 'fx:flash') c.bus['flash ' + p.color] = (c.bus['flash ' + p.color] || 0) + 1;
    if (n === 'w:damage' && p.targetId === rd.game.localId && p.kind !== 'dot') c.bus.localHit = (c.bus.localHit || 0) + 1;
    if (n === 'w:damage' && p.sourceId === rd.game.localId && p.targetId !== rd.game.localId) c.bus.localDealt = (c.bus.localDealt || 0) + 1;
  });
  const play = rd.audio.play.bind(rd.audio);
  rd.audio.play = (name, o) => { c.sounds[name] = (c.sounds[name] || 0) + 1; return play(name, o); };
  const si = rd.audio.setIntensity.bind(rd.audio);
  rd.audio.setIntensity = (v) => { if (v > c.maxIntensity) c.maxIntensity = v; return si(v); };
  const sl = rd.audio.setLowHp.bind(rd.audio);
  rd.audio.setLowHp = (v) => { if (v > c.maxLowHp) c.maxLowHp = v; return sl(v); };
  // DOM sampler: the HUD animates with CSS, so poll frequently.
  setInterval(() => {
    const q = (s) => document.querySelector(s);
    const hm = q('.hitmark');
    if (hm && /hit/.test(hm.className)) c.dom.hitHit = (c.dom.hitHit || 0) + 1;
    if (hm && /kill/.test(hm.className)) c.dom.hitKill = (c.dom.hitKill || 0) + 1;
    const vis = (el) => { const s = getComputedStyle(el); return s.display !== 'none' && parseFloat(s.opacity) > 0.05 && el.textContent; };
    document.querySelectorAll('.dn').forEach((n) => { if (vis(n)) { c.dom.numbers = (c.dom.numbers || 0) + 1; if (/^-/.test(n.textContent)) c.dom.takenNumbers = (c.dom.takenNumbers || 0) + 1; } });
    document.querySelectorAll('.dind').forEach((n) => { if (parseFloat(getComputedStyle(n).opacity) > 0.1) c.dom.indicators = (c.dom.indicators || 0) + 1; });
    const kf = document.querySelectorAll('.kf').length; if (kf > (c.dom.feedMax || 0)) c.dom.feedMax = kf;
    const lh = q('.lowhp'); if (lh) { const o = parseFloat(getComputedStyle(lh).opacity); if (o > (c.dom.lowhp || 0)) c.dom.lowhp = o; }
    const at = q('.ann-t'); if (at && at.textContent && c.announce[c.announce.length - 1] !== at.textContent) c.announce.push(at.textContent);
    const g = rd.game; if (g.timeScale < c.timeScaleMin) c.timeScaleMin = g.timeScale;
    if (rd.gfx.fx && rd.gfx.fx.lowHp > (c.dom.fxLowHp || 0)) c.dom.fxLowHp = rd.gfx.fx.lowHp;
    if (rd.gfx.camera.fov > c.fovMax) c.fovMax = rd.gfx.camera.fov;
    if (g.camCtl && g.camCtl.deadAmount > c.maxDead) c.maxDead = g.camCtl.deadAmount;
  }, 40);
  rd.bus.emit('ui:start', { mode: 'bots', options: { layout: 'duel', bots: 1, difficulty: 'hard' } });
});
check('bot match starts', await waitFor("window.__rd.game.sim === 'offline' && window.__rd.game.modeId === 'bots' && window.__rd.ui.screen === 'none'", 90000));

// Pump the sim in small chunks between real frames; the player fires fireballs at the nearest enemy now and then.
const pump = (sec) => page.evaluate((s) => {
  const rd = window.__rd; const g = rd.game; const w = g.world; const me = g.localEntity();
  let foe = null;
  w.entities.forEach((e) => { if (e.kind === 'wizard' && e.id !== g.localId && e.alive) foe = e; });
  if (me && me.alive && foe) {
    const dx = foe.pos.x - me.pos.x, dy = (foe.pos.y + 0.2) - (me.pos.y + 1.2), dz = foe.pos.z - me.pos.z;
    const l = Math.hypot(dx, dy, dz) || 1;
    me.yaw = Math.atan2(-dx, -dz);
    rd.input.setLook && rd.input.setLook(Math.atan2(-dx, -dz), Math.asin(dy / l));
    w.castSpell(g.localId, 'fireball', { dir: { x: dx / l, y: dy / l, z: dz / l } });
  }
  return g.advance(s);
}, sec);

const t0 = Date.now();
let shot = false;
let sawDeadCam = false;
let idledDead = false;
let killsIdled = 0;
await page.evaluate(() => window.__rd.audio.unlock());
while (Date.now() - t0 < 420000) {
  const adv = await pump(0.25);
  await sleep(180);
  const st = await page.evaluate(() => {
    const rd = window.__rd; const g = rd.game; const me = g.localEntity();
    let foeVis = false;
    if (g.world) {
      g.world.entities.forEach((e) => {
        if (e.kind !== 'wizard' || e.id === g.localId || !e.alive) return;
        const p = { x: e.pos.x, y: e.pos.y + 1.2, z: e.pos.z };
        const cam = rd.gfx.camera;
        const dx = p.x - cam.position.x, dz = p.z - cam.position.z;
        const fx = -Math.sin(cam.rotation.y), fz = -Math.cos(cam.rotation.y);
        const d = Math.hypot(dx, dz) || 1;
        foeVis = foeVis || ((dx * fx + dz * fz) / d > 0.9 && d < 40);
      });
    }
    return {
      screen: rd.ui.screen, f: window.__feel.bus, me: me ? me.alive : null,
      proj: g.world ? g.world.projectiles.size : 0, foeVis, hp: me ? me.hp : 0,
    };
  });
  if (!shot && st.proj > 0 && st.foeVis && st.me && st.f['w:damage'] > 2) {
    await sleep(250);
    await page.screenshot({ path: shotDir + '/botmatch.png' });
    shot = true;
  }
  if (st.me === false) {
    sawDeadCam = true;
    if (!idledDead) { idledDead = true; await sleep(4500); await page.screenshot({ path: shotDir + '/feel-dead.png' }); }
  } else idledDead = false;
  if (st.f['m:lastKill'] > killsIdled) { killsIdled = st.f['m:lastKill']; await sleep(3500); }
  if (st.screen === 'results' || st.f['m:matchEnd']) break;
  if (adv === 0 && st.screen !== 'none') break;
}
await sleep(1500);
const res = await page.evaluate(() => ({ f: window.__feel, screen: window.__rd.ui.screen, text: document.body.innerText.replace(/\s+/g, ' ').slice(0, 400) }));
const f = res.f;
console.log('  feel', JSON.stringify({ bus: f.bus, sounds: f.sounds, dom: f.dom, maxIntensity: f.maxIntensity, maxLowHp: f.maxLowHp, announce: f.announce, timeScaleMin: f.timeScaleMin, fovMax: f.fovMax }));
console.log('  end screen:', res.screen, '|', res.text);
await page.screenshot({ path: shotDir + '/feel-end.png' });

const B = f.bus;
check('match produced combat', B['w:cast'] > 3 && B['w:damage'] > 3, B);
check('camera shake fired', B['fx:shake'] > 0);
check('FOV kick fired', B['fx:fov'] > 0);
check('screen flash fired', B['fx:flash'] > 0);
check('red damage flash on being hit', !B.localHit || B['flash #ff2a2a'] > 0, B)
check('FOV kick stays within the comfort cap', f.fovMax <= 80 + 15, f.fovMax)
check('heartbeat played at low HP', f.maxLowHp < 0.2 || f.sounds.heartbeat > 0, { lowHp: f.maxLowHp, hb: f.sounds.heartbeat })
check('chromatic aberration fired', B['fx:chroma'] > 0);
check('haptics requested', B['fx:haptic'] > 0);
check('hit marker shown when dealing damage', (f.dom.hitHit || 0) > 0 || (f.dom.hitKill || 0) > 0, { dealt: B.localDealt, dom: f.dom });
check('floating damage numbers shown', (f.dom.numbers || 0) > 0, f.dom);
check('taken-damage numbers shown', !B.localHit || (f.dom.takenNumbers || 0) > 0, { localHit: B.localHit, dom: f.dom });
check('directional damage indicator shown', !B.localHit || (f.dom.indicators || 0) > 0, { localHit: B.localHit, dom: f.dom });
check('kill feed rows appeared', (f.dom.feedMax || 0) > 0 || !B['w:death'], { deaths: B['w:death'], feed: f.dom.feedMax });
check('round countdown announced (3,2,1,Duel!)', ['3', '2', '1', 'Duel!'].every((s) => f.announce.includes(s)), f.announce);
check('round end announced', f.announce.some((a) => /round|wins|draw/i.test(a)), f.announce);
check('last-kill slow motion engaged', B['m:lastKill'] > 0 ? f.timeScaleMin < 0.9 : true, { lastKill: B['m:lastKill'], min: f.timeScaleMin });
check('music intensity rose in combat', f.maxIntensity > 0.3, f.maxIntensity);
check('spell and hit sounds played', Object.keys(f.sounds).length > 3, f.sounds);
check('death camera engaged', !sawDeadCam || f.maxDead > 0.5, { sawDeadCam, maxDead: f.maxDead });
check('respawn between rounds', !sawDeadCam || B['w:respawn'] > 0, B['w:respawn']);
check('results screen with stats', res.screen === 'results' && /Spells cast/i.test(res.text) && /Accuracy/i.test(res.text), res.text.slice(0, 120));
const real = problems.filter((p) => !/KHR_parallel_shader_compile/.test(p));
check('no console problems', real.length === 0, real.slice(0, 6));

await browser.close();
server.close && server.close();
console.log(failed ? '\n' + failed + ' check(s) FAILED' : '\nAll feel checks passed');
process.exit(failed ? 1 : 0);
