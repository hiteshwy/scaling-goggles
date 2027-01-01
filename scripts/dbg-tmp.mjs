import puppeteer from 'puppeteer-core';
import { startServer } from '../server.js';
const server = await startServer({ port: 0 });
const browser = await puppeteer.launch({ executablePath: '/usr/local/bin/google-chrome', headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 720 }); await page.evaluateOnNewDocument(() => localStorage.setItem('runeduel.v1', JSON.stringify({ settings: { quality: 'low' } })));
await page.goto('http://127.0.0.1:' + server.port + '/index.html');
await page.waitForFunction('window.__runeDuelBooted === true', { timeout: 180000 });
await page.evaluate(() => { window.__f = 0; window.__rd.gfx.render = () => {}; const l = () => { window.__f++; requestAnimationFrame(l); }; l(); window.__rd.bus.emit('ui:start', { mode: 'tutorial', options: {} }); });
for (let i = 0; i < 8; i++) {
  await new Promise((r) => setTimeout(r, 5000));
  console.log(JSON.stringify(await page.evaluate(() => ({ step: window.__rd.game.mode.step, screen: window.__rd.ui.screen, ts: window.__rd.game.timeScale, frames: window.__f }))));
}
await browser.close(); await server.close(); process.exit(0);
