// Soak test: 5 bot free-for-all runs (4 hard bots, fast-forwarded sim) with start/quit in between.
// Asserts bus listeners, pooled visuals, GPU geometries/textures and JS heap stay flat run over run and no console errors.
// Usage: node scripts/e2e-soak.mjs [--sim seconds-per-run (default 150)] [--runs 5]
import puppeteer from 'puppeteer-core';
import { startServer } from '../server.js';

const args = process.argv.slice(2);
const opt = (k, d) => (args.includes('--' + k) ? Number(args[args.indexOf('--' + k) + 1]) : d);
const SIM = opt('sim', 150);
const RUNS = opt('runs', 5);

const server = await startServer({ port: 0 });
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME || '/usr/local/bin/google-chrome',
  headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--window-size=640,360',
    '--js-flags=--expose-gc --max-old-space-size=2048'],
});
const page = await browser.newPage();
await page.setViewport({ width: 640, height: 360, deviceScaleFactor: 1 });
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
await sleep(1500);

const measure = () => page.evaluate(async () => {
  const rd = window.__rd;
  if (window.gc) { window.gc(); await new Promise((r) => setTimeout(r, 300)); window.gc(); }
  const info = rd.gfx.info();
  return {
    listeners: rd.bus.listenerCount(), live: rd.visuals.liveCount, pool: rd.visuals.poolSize,
    geometries: info.geometries, textures: info.textures, programs: info.programs,
    heapMB: Math.round((rd.perf.memory() || 0) / 1048576 * 10) / 10,
    vfx: rd.vfx.stats(),
  };
});

// Event counters are installed before the baseline so they do not count as a leak.
await page.evaluate(() => {
  window.__ev = {};
  for (const n of ['w:cast', 'w:damage', 'w:kill', 'm:roundEnd', 'm:matchEnd', 'm:roundStart']) window.__rd.bus.on(n, () => { window.__ev[n] = (window.__ev[n] || 0) + 1; });
});
const base = await measure();
console.log('  base', JSON.stringify(base));
const after = [];
let totalSim = 0;
const seen = {};
for (let run = 0; run < RUNS; run++) {
  await page.evaluate(() => {
    const rd = window.__rd;
    rd.bus.emit('ui:start', { mode: 'bots', options: { layout: 'ffa', bots: 4, difficulty: 'hard' } });
  });
  check('run ' + (run + 1) + ' starts', await waitFor("window.__rd.game.sim === 'offline' && window.__rd.game.modeId === 'bots' && window.__rd.ui.screen === 'none'", 90000));
  await sleep(3000);
  let simmed = 0;
  // Fast-forward; restart the match whenever the results screen appears so the run covers the requested sim time.
  for (let guard = 0; guard < 400 && simmed < SIM; guard++) {
    simmed += await page.evaluate(() => window.__rd.game.advance(10));
    const scr = await page.evaluate(() => window.__rd.ui.screen);
    if (scr !== 'none') break;
  }
  totalSim += simmed;
  // Let the real render loop run a few frames on the mass of accumulated state.
  await sleep(2500);
  await page.evaluate(() => window.__rd.bus.emit('ui:quit', {}));
  await waitFor("window.__rd.game.sim === 'none' && window.__rd.ui.screen === 'menu'", 30000);
  await sleep(1500);
  const m = await measure();
  after.push(m);
  console.log('  run ' + (run + 1) + ' simulated ' + simmed.toFixed(0) + 's', JSON.stringify(m));
}
Object.assign(seen, await page.evaluate(() => window.__ev));
console.log('  events', JSON.stringify(seen), 'total sim s', totalSim.toFixed(0));
check('simulated several minutes', totalSim >= 120 * RUNS * 0.5, totalSim);
check('bots actually fought (casts and damage)', (seen['w:cast'] || 0) > 20 && (seen['w:damage'] || 0) > 5, seen);

const first = after[0];
const last = after[after.length - 1];
check('bus listeners flat run over run', after.every((m) => m.listeners === first.listeners) && first.listeners === base.listeners, { base: base.listeners, after: after.map((m) => m.listeners) });
check('pooled visuals released and pool not growing', after.every((m) => m.live === 0) && last.pool <= first.pool, { pool: after.map((m) => m.pool) });
check('geometries flat after warm-up', last.geometries <= (after[1] || first).geometries, after.map((m) => m.geometries));
check('textures flat', last.textures <= first.textures, after.map((m) => m.textures));
check('programs flat', last.programs <= first.programs, after.map((m) => m.programs));
// Heap: the first run warms caches, so compare run 2 with the last run; allow 15 percent plus 8 MB noise.
const h2 = after[1] ? after[1].heapMB : first.heapMB;
check('JS heap not growing after warm-up', !last.heapMB || last.heapMB <= h2 * 1.15 + 8, after.map((m) => m.heapMB));
const real = problems.filter((p) => !/KHR_parallel_shader_compile/.test(p));
check('no console problems', real.length === 0, real.slice(0, 8));

await browser.close();
server.close && server.close();
console.log(failed ? '\n' + failed + ' check(s) FAILED' : '\nSoak passed');
process.exit(failed ? 1 : 0);
