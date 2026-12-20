// Runs every scripts/test-*.mjs sequentially in child processes and reports pass/fail.
// Usage: node scripts/test-all.mjs        (browser end-to-end: node scripts/e2e.mjs)
import { spawn } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const files = readdirSync(dir)
  .filter((f) => /^test-.+\.mjs$/.test(f) && f !== 'test-all.mjs')
  .sort();

function runOne(file) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(process.execPath, [join(dir, file)], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('close', (code) => resolve({ file, code, out, ms: Date.now() - started }));
  });
}

const results = [];
for (const f of files) {
  process.stdout.write('running ' + f + ' ... ');
  const r = await runOne(f);
  results.push(r);
  console.log(r.code === 0 ? 'pass' : 'FAIL (exit ' + r.code + ')', '(' + (r.ms / 1000).toFixed(1) + 's)');
  if (r.code !== 0) console.log(r.out.split('\n').map((l) => '    ' + l).join('\n'));
}

const failed = results.filter((r) => r.code !== 0);
console.log('\n' + (results.length - failed.length) + '/' + results.length + ' test files passed');
process.exit(failed.length ? 1 : 0);
