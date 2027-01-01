// Headless smoke/screenshot tool. Starts its own static server on a free port.
// Usage: node scripts/shot.mjs <path e.g. /index.html?x=1> <out.png> [--wait ms] [--w 1280] [--h 720]
//        [--mobile] [--verbose] [--eval "js run in page after wait (may use await; return value is printed)"]
//        [--eval-file file.js] [--base http://host:port  (use an already running server instead)]
// Prints console errors/warnings and page errors; exit code 2 when errors occurred.
import puppeteer from 'puppeteer-core';
import { readFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { createStaticServer } from './static.mjs';

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : d; };
const flag = (n) => args.includes('--' + n);
const path = args[0] || '/index.html';
const out = args[1] && !args[1].startsWith('--') ? args[1] : '.shots/shot.png';
const wait = Number(opt('wait', 4000));
const W = Number(opt('w', 1280));
const H = Number(opt('h', 720));

let base = opt('base', null);
let server = null;
if (!base) {
  server = createStaticServer();
  await new Promise((r) => server.listen(0, r));
  base = 'http://127.0.0.1:' + server.address().port;
}

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME || '/usr/local/bin/google-chrome',
  headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--window-size=' + W + ',' + H],
});
const page = await browser.newPage();
await page.setViewport({ width: W, height: H, deviceScaleFactor: 1, isMobile: flag('mobile'), hasTouch: flag('mobile'), isLandscape: W > H });

let errors = 0;
page.on('console', (m) => {
  const t = m.type();
  if (t === 'error' || t === 'warning' || flag('verbose')) console.log('[console.' + t + ']', m.text());
  if (t === 'error') errors++;
});
page.on('pageerror', (e) => { errors++; console.log('[pageerror]', e.stack || e.message); });
page.on('requestfailed', (r) => console.log('[requestfailed]', r.url(), r.failure() && r.failure().errorText));
page.on('response', (r) => { if (r.status() >= 400) console.log('[http ' + r.status() + ']', r.url()); });

await page.goto(base + path, { waitUntil: 'load', timeout: 60000 });
await new Promise((r) => setTimeout(r, wait));

let code = opt('eval', null);
const ef = opt('eval-file', null);
if (ef) code = readFileSync(ef, 'utf8');
if (code) {
  try {
    const r = await page.evaluate('(async()=>{' + code + '})()');
    console.log('[eval]', typeof r === 'string' ? r : JSON.stringify(r));
  } catch (e) {
    errors++;
    console.log('[eval error]', e.message);
  }
}
mkdirSync(dirname(out), { recursive: true });
await page.screenshot({ path: out });
console.log('[shot]', out, 'errors:', errors);
await browser.close();
if (server) server.close();
process.exit(errors ? 2 : 0);
