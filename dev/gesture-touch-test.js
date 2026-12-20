// Page-eval script for scripts/shot.mjs --eval-file --mobile: drives the touch input path with synthetic touches.
const out = [];
const canvas = document.getElementById('game');
const castBtn = document.querySelector('.rd-cast');
const jumpBtn = document.querySelector('.rd-jump');
const results = [];
window.bus.on('input:drawEnd', (p) => results.push({ ok: p.result.ok, rune: p.result.runeId, score: +p.result.score.toFixed(2), cancelled: !!p.cancelled, t: Math.round(performance.now()) }));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let nextId = 1;
function mk(target, id, x, y) {
  return new Touch({ identifier: id, target, clientX: x, clientY: y, pageX: x, pageY: y, screenX: x, screenY: y, radiusX: 4, radiusY: 4, force: 1 });
}
function fire(target, type, t) {
  const list = type === 'touchend' || type === 'touchcancel' ? [] : [t];
  target.dispatchEvent(new TouchEvent(type, { touches: list, targetTouches: list, changedTouches: [t], bubbles: true, cancelable: true }));
}
async function finger(target, pts, step) {
  const id = nextId++;
  fire(target, 'touchstart', mk(target, id, pts[0][0], pts[0][1]));
  for (let i = 1; i < pts.length; i++) { await wait(step || 8); fire(target, 'touchmove', mk(target, id, pts[i][0], pts[i][1])); }
  await wait(step || 8);
  fire(target, 'touchend', mk(target, id, pts[pts.length - 1][0], pts[pts.length - 1][1]));
}
const W = innerWidth; const H = innerHeight;
const circle = [];
for (let i = 0; i <= 44; i++) { const a = -Math.PI / 2 + (i / 40) * Math.PI * 2; circle.push([W / 2 + 90 * Math.cos(a), H * 0.45 + 90 * Math.sin(a)]); }

out.push('isTouch=' + window.input.isTouch + ' castBtn=' + !!castBtn + ' visible=' + (getComputedStyle(castBtn).display !== 'none'));

// 1) tap Cast, draw a circle with one finger, lift -> cast 350ms later
let id = nextId++;
fire(castBtn, 'touchstart', mk(castBtn, id, W - 50, H - 50));
await wait(60);
fire(castBtn, 'touchend', mk(castBtn, id, W - 50, H - 50));
out.push('after tap: drawing=' + window.input.state.drawing);
const t0 = performance.now();
await finger(canvas, circle);
const liftAt = performance.now();
await wait(200);
out.push('200ms after lift: results=' + results.length);
await wait(300);
out.push('500ms after lift: ' + JSON.stringify(results[results.length - 1]) + ' latency~' + Math.round(results[results.length - 1].t - liftAt) + 'ms');

// 2) hold Cast, draw plus as two strokes, release Cast -> immediate cast
id = nextId++;
fire(castBtn, 'touchstart', mk(castBtn, id, W - 50, H - 50));
await wait(30);
await finger(canvas, [[W / 2, H * 0.25], [W / 2, H * 0.4], [W / 2, H * 0.55], [W / 2, H * 0.7]]);
await finger(canvas, [[W / 2 - 90, H * 0.47], [W / 2 - 30, H * 0.47], [W / 2 + 30, H * 0.47], [W / 2 + 90, H * 0.47]]);
await wait(450);
out.push('cast still held, results=' + results.length + ' drawing=' + window.input.state.drawing);
const relAt = performance.now();
fire(castBtn, 'touchend', mk(castBtn, id, W - 50, H - 50));
await wait(30);
out.push('release -> ' + JSON.stringify(results[results.length - 1]) + ' latency~' + Math.round(results[results.length - 1].t - relAt) + 'ms');

// 3) tap Cast with no ink: cancels after 2.5s
id = nextId++;
fire(castBtn, 'touchstart', mk(castBtn, id, W - 50, H - 50));
await wait(40);
fire(castBtn, 'touchend', mk(castBtn, id, W - 50, H - 50));
out.push('tap, drawing=' + window.input.state.drawing);
await wait(2700);
out.push('after 2.7s idle drawing=' + window.input.state.drawing + ' last=' + JSON.stringify(results[results.length - 1]));

// 4) tap Cast, then tap Cast again -> immediate end
id = nextId++;
fire(castBtn, 'touchstart', mk(castBtn, id, W - 50, H - 50));
await wait(30);
fire(castBtn, 'touchend', mk(castBtn, id, W - 50, H - 50));
const n4 = results.length;
const id2 = nextId++;
fire(castBtn, 'touchstart', mk(castBtn, id2, W - 50, H - 50));
await wait(20);
fire(castBtn, 'touchend', mk(castBtn, id2, W - 50, H - 50));
out.push('double tap -> drawing=' + window.input.state.drawing + ' new results=' + (results.length - n4));

// 5) joystick + look + jump
const jid = nextId++;
fire(canvas, 'touchstart', mk(canvas, jid, 80, H - 70));
fire(canvas, 'touchmove', mk(canvas, jid, 130, H - 100));
await wait(50);
out.push('joystick mx,mz=' + window.input.state.mx.toFixed(2) + ',' + window.input.state.mz.toFixed(2));
const lid = nextId++;
const yaw0 = window.input.state.yaw;
fire(canvas, 'touchstart', mk(canvas, lid, W * 0.7, H * 0.4));
fire(canvas, 'touchmove', mk(canvas, lid, W * 0.7 + 100, H * 0.4 - 30));
out.push('look dyaw=' + (window.input.state.yaw - yaw0).toFixed(3) + ' pitch=' + window.input.state.pitch.toFixed(3) + ' (joystick still ' + window.input.state.mx.toFixed(2) + ')');
const jmp = nextId++;
fire(jumpBtn, 'touchstart', mk(jumpBtn, jmp, W - 130, H - 100));
await wait(40);
out.push('jump=' + window.input.state.jump);
fire(jumpBtn, 'touchend', mk(jumpBtn, jmp, W - 130, H - 100));
fire(canvas, 'touchend', mk(canvas, jid, 130, H - 100));
fire(canvas, 'touchend', mk(canvas, lid, W * 0.7 + 100, H * 0.4 - 30));
await wait(40);
await wait(250);
out.push('released mx,mz=' + window.input.state.mx + ',' + window.input.state.mz + ' jump=' + window.input.state.jump);
return out.join('\n');
