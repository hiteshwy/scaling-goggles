// Spell screenshot round: every spell cast by the local player at a dummy and by a foe at the player.
// Usage: node scripts/shots-spells.mjs [--out .shots] [--only id,id] [--quality low|medium|high] [--size 1280x720]
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';
import { startServer } from '../server.js';

const args = process.argv.slice(2);
const opt = (k, d) => (args.includes('--' + k) ? args[args.indexOf('--' + k) + 1] : d);
const out = opt('out', '.shots');
const only = opt('only', '') ? opt('only', '').split(',') : null;
const quality = opt('quality', 'medium');
const [W, H] = opt('size', '1280x720').split('x').map(Number);
mkdirSync(out, { recursive: true });

const server = await startServer({ port: 0 });
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME || '/usr/local/bin/google-chrome',
  headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', `--window-size=${W},${H}`],
});
const page = await browser.newPage();
await page.setViewport({ width: W, height: H, deviceScaleFactor: 1 });
const problems = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.type() + ': ' + m.text()); });
page.on('pageerror', (e) => problems.push('pageerror: ' + (e.stack || e.message)));
const run = (fn, ...a) => page.evaluate(fn, ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

await page.goto('http://127.0.0.1:' + server.port + '/index.html', { waitUntil: 'load', timeout: 60000 });
await page.waitForFunction('window.__runeDuelBooted === true', { timeout: 180000 });
await run((q) => { window.__rd.save.setSetting('quality', q); }, quality);
await run(() => window.__rd.bus.emit('ui:start', { mode: 'training', options: {} }));
await page.waitForFunction('window.__rd.game.world && window.__rd.game.localEntity()', { timeout: 120000 });
await sleep(3000);

// free casting, a foe wizard 9 m ahead facing the player
const setup = await run(() => {
  const { game } = window.__rd;
  const w = game.world;
  w.rules.noCooldowns = true; w.rules.infiniteMana = true;
  const me = game.localEntity();
  window.__me = me.id;
  const foe = w.addEntity({ id: 'foe', name: 'Foe', kind: 'wizard', isBot: false, team: 2, color: '#c0392b',
    pos: { x: me.pos.x, y: 0, z: me.pos.z - 9 }, yaw: Math.PI });
  foe.noRegen = true;
  window.__foe = foe.id;
  return { me: me.pos, foe: foe.pos };
});
console.log('setup', JSON.stringify(setup));

const ids = ['fireball', 'heal', 'shield', 'icewall', 'lightning', 'blink', 'meteor', 'drain', 'poisonnova', 'windpush', 'mirror'];
const list = only ? ids.filter((i) => only.includes(i)) : ids;

async function reset() {
  await run(() => {
    const w = window.__rd.game.world;
    for (const e of w.entities.values()) {
      e.hp = e.maxHp; e.alive = true; e.shieldHp = 0; e.shieldTime = 0; e.mirrorTime = 0; e.burnTime = 0; e.poisonTime = 0; e.healTime = 0;
    }
    const me = w.entities.get(window.__me);
    const foe = w.entities.get(window.__foe);
    me.pos.x = 0; me.pos.z = 0; me.vel.x = 0; me.vel.z = 0; foe.pos.x = 4; foe.pos.z = -8; foe.yaw = Math.PI - Math.atan(0.5); w.zones.clear(); foe.pos.y = 0;
    window.__rd.input.setLook(0, 0);
  });
  await sleep(3500);
  await run(() => { const w = window.__rd.game.world; for (const e of w.entities.values()) { e.hp = e.maxHp; e.burnTime = 0; e.poisonTime = 0; } window.__rd.vfx.clear(); });
  await sleep(500);
}
const shot = async (name) => {
  for (let i = 0; i < 3; i++) {
    try { return await page.screenshot({ path: `${out}/${name}.png`, timeout: 120000 }); } catch (e) { console.log('retry shot', name, e.message); }
  }
};

for (const id of list) {
  // local player casts at the foe (pitch slightly down so ground hits show)
  await reset();
  const r = await run((sid) => {
    const w = window.__rd.game.world;
    window.__rd.input.setLook(0, -0.05);
    return w.castSpell(window.__me, sid);
  }, id);
  await sleep(500); await shot(`spell-${id}-a`);
  await sleep(1400); await shot(`spell-${id}-b`);
  console.log(id, 'local cast', JSON.stringify(r));

  // foe casts at the player (self spells land on the foe; fireball/nova etc. hit the player)
  await reset();
  await run((sid) => {
    const w = window.__rd.game.world;
    w.castSpell(window.__foe, sid, { dir: { x: -0.447, y: 0, z: 0.894 } });
  }, id);
  await sleep(500); await shot(`incoming-${id}-a`);
  await sleep(1400); await shot(`incoming-${id}-b`);
}

// first-person status views on the local player
if (!only) {
  for (const k of ['heal', 'burn', 'poison']) {
    await reset();
    await run((key) => {
      const e = window.__rd.game.world.entities.get(window.__me);
      if (key === 'heal') { e.healTime = 3; e.healRate = 10; e.hp = 40; }
      if (key === 'burn') { e.burnTime = 4; e.burnDps = 3; }
      if (key === 'poison') { e.poisonTime = 4; e.poisonDps = 3; }
    }, k);
    await sleep(900); await shot(`status-${k}`);
  }
  // stacked: heal + shield + mirror on the player
  await reset();
  await run(() => {
    const w = window.__rd.game.world;
    for (const s of ['heal', 'shield', 'mirror']) w.castSpell(window.__me, s);
  });
  await sleep(900); await shot('stack-heal-shield-mirror');
}

console.log('console problems:', problems.length, problems.slice(0, 5));
console.log('gfx.info', JSON.stringify(await run(() => window.__rd.gfx.info())));
await browser.close();
await server.close();
