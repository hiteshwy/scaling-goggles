// Page-eval script for scripts/shot.mjs --eval-file: drives the PC input path with synthetic mouse events.
const out = [];
const canvas = document.getElementById('game');
const results = [];
window.bus.on('input:drawEnd', (p) => results.push({ ok: p.result.ok, rune: p.result.runeId, score: +p.result.score.toFixed(2), cancelled: !!p.cancelled }));
window.bus.on('input:drawStart', (p) => out.push('drawStart ' + p.source));
const mm = (dx, dy) => window.dispatchEvent(new MouseEvent('mousemove', { movementX: dx, movementY: dy, bubbles: true }));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function drawPath(pts, btn) {
  canvas.dispatchEvent(new MouseEvent('mousedown', { button: btn, bubbles: true, cancelable: true }));
  await wait(30);
  let px = 0; let py = 0;
  for (const [x, y] of pts) { mm(x - px, y - py); px = x; py = y; await wait(8); }
  window.dispatchEvent(new MouseEvent('mouseup', { button: btn, bubbles: true }));
  await wait(60);
}

// settings.sensitivity default 1 -> gain 1.35; scale deltas down so on-screen size is ~220px
const g = 1 / 1.35;
const circle = [];
for (let i = 0; i <= 44; i++) { const a = Math.PI + (i / 40) * Math.PI * 2; circle.push([(110 + 110 * Math.cos(a)) * g, (110 * Math.sin(a)) * g]); }
const yawBefore = window.input.state.yaw;
await drawPath(circle, 2);
out.push('circle(rmb) -> ' + JSON.stringify(results[results.length - 1]));
out.push('yaw unchanged while drawing: ' + (window.input.state.yaw === yawBefore));

const line = [];
for (let i = 0; i <= 30; i++) line.push([i * 8 * g, (Math.sin(i * 0.4) * 3) * g]);
await drawPath(line, 2);
out.push('line(rmb) -> ' + JSON.stringify(results[results.length - 1]));

// Q key draw: plus as one continuous stroke (down, up, across)
window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyQ', bubbles: true }));
await wait(30);
let px = 0; let py = 0;
const plus = [];
for (let i = 0; i <= 20; i++) plus.push([0, -100 + i * 10]);
for (let i = 0; i <= 10; i++) plus.push([0, 100 - i * 10]);
for (let i = 0; i <= 20; i++) plus.push([-100 + i * 10, 0]);
for (const [x, y] of plus) { mm((x - px) * g, (y - py) * g); px = x; py = y; await wait(6); }
window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyQ', bubbles: true }));
await wait(60);
out.push('plus(Q) -> ' + JSON.stringify(results[results.length - 1]));

// movement keys
window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', bubbles: true }));
window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyD', bubbles: true }));
await wait(50);
out.push('move WD -> ' + window.input.state.mx.toFixed(3) + ',' + window.input.state.mz.toFixed(3));
window.dispatchEvent(new Event('blur'));
await wait(30);
out.push('after blur -> ' + window.input.state.mx + ',' + window.input.state.mz);

// disable cancels an in-progress draw and zeroes movement
canvas.dispatchEvent(new MouseEvent('mousedown', { button: 2, bubbles: true, cancelable: true }));
await wait(20);
out.push('drawing=' + window.input.state.drawing);
window.input.setEnabled(false);
out.push('after disable drawing=' + window.input.state.drawing + ' last=' + JSON.stringify(results[results.length - 1]));
window.input.setEnabled(true);
return out.join('\n');
