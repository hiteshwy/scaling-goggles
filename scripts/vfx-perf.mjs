// Draw calls / triangles per quality in training and a 4-bot FFA, plus console problems. Usage: node scripts/vfx-perf.mjs
import puppeteer from 'puppeteer-core';
import { startServer } from '../server.js';

const server = await startServer({ port: 0 });
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME || '/usr/local/bin/google-chrome', headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--window-size=1280,720'],
});
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 720 });
const problems = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.type() + ': ' + m.text()); });
page.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await page.goto('http://127.0.0.1:' + server.port + '/index.html', { waitUntil: 'load', timeout: 60000 });
await page.waitForFunction('window.__runeDuelBooted === true', { timeout: 180000 });
for (const q of ['low', 'medium', 'high']) {
  for (const mode of ['training', 'bots']) {
    await page.evaluate((qq) => window.__rd.save.setSetting('quality', qq), q);
    await page.evaluate((m) => window.__rd.bus.emit('ui:start', { mode: m, options: m === 'bots' ? { layout: 'ffa', bots: 3, difficulty: 'easy' } : {} }), mode);
    await page.waitForFunction('window.__rd.game.world && window.__rd.game.localEntity()', { timeout: 120000 });
    await sleep(6000);
    await page.evaluate(() => { const w = window.__rd.game.world; w.rules.noCooldowns = true; w.rules.infiniteMana = true; for (const s of ['fireball', 'lightning', 'meteor', 'poisonnova', 'shield']) w.castSpell(window.__rd.game.localEntity().id, s); });
    await sleep(2500);
    const info = await page.evaluate(() => window.__rd.gfx.info());
    console.log(q, mode, JSON.stringify(info));
    await page.evaluate(() => window.__rd.bus.emit('ui:quit', {}));
    await sleep(1500);
  }
}
console.log('console problems:', problems.length, problems.slice(0, 5));
await browser.close();
await server.close();
