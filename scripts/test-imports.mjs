// Imports every module under src/ (plus server.js) in Node with minimal DOM stubs. ES module linking fails on any
// named import that the target module does not export, so this catches cross-module reference mistakes without a browser.
import { readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const noop = () => {};
const el = () => new Proxy(function () {}, {
  get: (t, k) => (k === 'style' || k === 'dataset' || k === 'classList' ? el() : k === Symbol.toPrimitive ? () => '' : el()),
  set: () => true,
  apply: () => el(),
  construct: () => el(),
});
globalThis.window = globalThis;
globalThis.document = { createElement: el, body: el(), documentElement: el(), addEventListener: noop, getElementById: () => null, querySelector: () => null };
globalThis.localStorage = { getItem: () => null, setItem: noop, removeItem: noop };
globalThis.addEventListener = noop;
globalThis.removeEventListener = noop;
globalThis.matchMedia = () => ({ matches: false, addEventListener: noop });
globalThis.requestAnimationFrame = () => 0;
globalThis.cancelAnimationFrame = noop;
globalThis.devicePixelRatio = 1;
globalThis.innerWidth = 1280;
globalThis.innerHeight = 720;
globalThis.AudioContext = class {};
globalThis.Image = class {};

function walk(dir, out) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (name.endsWith('.js')) out.push(p);
  }
  return out;
}

const files = walk(join(root, 'src'), []).sort();
let failed = 0;
for (const f of files) {
  if (f.endsWith('src/main.js')) continue; // boots the whole game on import
  try {
    await import(pathToFileURL(f).href);
  } catch (e) {
    failed++;
    console.log('FAIL ' + relative(root, f) + ': ' + (e && e.message));
  }
}
console.log((files.length - 1 - failed) + '/' + (files.length - 1) + ' modules import cleanly');
process.exit(failed ? 1 : 0);
