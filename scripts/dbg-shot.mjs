import puppeteer from 'puppeteer-core';
import { startServer } from '../server.js';
const server = await startServer({ port: 0 });
const browser = await puppeteer.launch({ executablePath: '/usr/local/bin/google-chrome', headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const A = await browser.newPage();
await A.setViewport({ width: 960, height: 540 });
await A.goto('http://127.0.0.1:' + server.port + '/index.html');
await A.waitForFunction('window.__runeDuelBooted === true', { timeout: 240000 });
await A.evaluate(() => window.__rd.bus.emit('ui:start', { mode: 'bots', options: { layout: 'duel', bots: 1, difficulty: 'easy' } }));
await A.waitForFunction("window.__rd.game.sim === 'offline' && window.__rd.ui.screen === 'none'", { timeout: 90000 });
await new Promise((r) => setTimeout(r, 2500));
await A.evaluate(() => window.__rd.game.advance(3.5));
const aim = () => A.evaluate(() => {
  const rd = window.__rd; const g = rd.game; const w = g.world; const me = g.localEntity(); let foe = null;
  w.entities.forEach((e) => { if (e.kind === 'wizard' && e.id !== g.localId && e.alive) foe = e; });
  const dx = foe.pos.x - me.pos.x, dy = (foe.pos.y + 1.0) - (me.pos.y + 1.2), dz = foe.pos.z - me.pos.z;
  const l = Math.hypot(dx, dy, dz);
  rd.input.setLook(Math.atan2(-dx, -dz), Math.asin(dy / l));
  return { d: l, dir: { x: dx / l, y: dy / l, z: dz / l } };
});
await aim();
await new Promise((r) => setTimeout(r, 1200));
const a = await aim();
await A.evaluate((dir) => { const g = window.__rd.game; g.world.castSpell(g.localId, 'fireball', { dir }); window.__rd.ui.hud.showRune && window.__rd.ui.hud.showRune('circle', 'Fireball', true); }, a.dir);
await new Promise((r) => setTimeout(r, 350));
await A.screenshot({ path: '.shots/botmatch.png' });
console.log('dist', a.d);
await browser.close(); server.close && server.close(); process.exit(0);
