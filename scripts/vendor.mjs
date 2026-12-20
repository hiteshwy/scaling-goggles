// Copies the pinned three.js build + the addons we use into /vendor so the client
// runs from any static host with no CDN and no bundler.
import { cpSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'node_modules/three');
const dst = join(root, 'vendor/three');
if (!existsSync(src)) { console.error('three not installed: run npm install'); process.exit(1); }
rmSync(dst, { recursive: true, force: true });
mkdirSync(join(dst, 'build'), { recursive: true });
cpSync(join(src, 'build/three.module.js'), join(dst, 'build/three.module.js'));
cpSync(join(src, 'LICENSE'), join(dst, 'LICENSE'));
const jsm = join(src, 'examples/jsm');
for (const p of ['postprocessing', 'shaders', 'utils', 'math',
  'loaders/GLTFLoader.js', 'loaders/DRACOLoader.js', 'libs/meshopt_decoder.module.js', 'libs/stats.module.js']) {
  cpSync(join(jsm, p), join(dst, 'addons', p), { recursive: true });
}
console.log('vendored three ->', dst);
