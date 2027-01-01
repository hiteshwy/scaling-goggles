// Numeric regression test for the rune recognizer (canonical shapes + sloppy circle / plus / line).
// Usage: node scripts/test-runes.mjs [--n 200] [--seed 7]
//
// Definitions ("15% jitter"): the shape's bounding-box diagonal is D. Noise amplitude 15% of D means a peak of
// 0.15*D, i.e. Gaussian sigma = 0.05*D (3 sigma). Two noise models, both applied per pointer sample:
//   raw      independent per-point noise (hairy, 30-80 samples over the whole path)
//   wobble   the same noise low-pass filtered (5-tap box) and rescaled back to sigma = 0.05*D (hand wobble)
// "harsh" rows use sigma = 0.075*D (amplitude 22%) and are informational only.
import { recognize } from '../src/gesture/recognizer.js';
import { RUNES, RUNE_IDS } from '../src/shared/runes.js';

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? Number(args[i + 1]) : d; };
const PER = opt('n', 200);
let seed = opt('seed', 7) >>> 0;
const SCREEN = 400;

function rand() {
  seed = (seed + 0x6D2B79F5) >>> 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const U = (a, b) => a + (b - a) * rand();
const gauss = () => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
const pick = (a) => a[Math.floor(rand() * a.length)];
const TAU = Math.PI * 2;
const D2R = Math.PI / 180;

function polyLen(s) {
  let l = 0;
  for (let i = 1; i < s.length; i++) l += Math.hypot(s[i][0] - s[i - 1][0], s[i][1] - s[i - 1][1]);
  return l;
}

// Evenly spaced pointer samples along the strokes: `total` points shared out by stroke length.
function sample(strokes, total) {
  const lens = strokes.map(polyLen);
  const sum = lens.reduce((a, b) => a + b, 0);
  return strokes.map((s, si) => {
    const n = Math.max(4, Math.round(total * lens[si] / sum));
    const out = [];
    let seg = 1;
    let acc = 0;
    for (let k = 0; k < n; k++) {
      const target = lens[si] * k / (n - 1);
      while (seg < s.length - 1 && acc + Math.hypot(s[seg][0] - s[seg - 1][0], s[seg][1] - s[seg - 1][1]) < target) {
        acc += Math.hypot(s[seg][0] - s[seg - 1][0], s[seg][1] - s[seg - 1][1]);
        seg++;
      }
      const sl = Math.hypot(s[seg][0] - s[seg - 1][0], s[seg][1] - s[seg - 1][1]) || 1;
      const t = Math.min(1, Math.max(0, (target - acc) / sl));
      out.push([s[seg - 1][0] + (s[seg][0] - s[seg - 1][0]) * t, s[seg - 1][1] + (s[seg][1] - s[seg - 1][1]) * t]);
    }
    return out;
  });
}

function bboxDiag(strokes) {
  let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
  for (const s of strokes) for (const p of s) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
  return Math.hypot(x1 - x0, y1 - y0);
}

function addNoise(strokes, sigma, filtered) {
  return strokes.map((s) => {
    const nx = s.map(() => gauss());
    const ny = s.map(() => gauss());
    let fx = nx;
    let fy = ny;
    if (filtered) {
      const box = (a) => a.map((_, i) => {
        let t = 0;
        for (let k = -2; k <= 2; k++) t += a[Math.min(a.length - 1, Math.max(0, i + k))];
        return t / 5;
      });
      fx = box(nx);
      fy = box(ny);
      const sd = Math.sqrt((fx.reduce((a, b) => a + b * b, 0) + fy.reduce((a, b) => a + b * b, 0)) / (2 * s.length)) || 1;
      fx = fx.map((v) => v / sd);
      fy = fy.map((v) => v / sd);
    }
    return s.map((p, i) => [p[0] + fx[i] * sigma, p[1] + fy[i] * sigma]);
  });
}

// Place unit-box strokes: non-uniform scale (0.6-1.6 ratio, longest side = size), tilt, random position.
function place(strokes, size, { ratio = 1, tilt = 0, scaleAxisRandom = true } = {}) {
  const sx = ratio >= 1 ? 1 : ratio;
  const sy = ratio >= 1 ? 1 / ratio : 1;
  const m = Math.max(sx, sy);
  const flip = scaleAxisRandom && rand() < 0.5;
  const c = Math.cos(tilt);
  const s = Math.sin(tilt);
  const ox = U(size, 800);
  const oy = U(size, 600);
  return strokes.map((st) => st.map((p) => {
    let x = (p[0] - 0.5) * (flip ? sy : sx) / m * size;
    let y = (p[1] - 0.5) * (flip ? sx : sy) / m * size;
    [x, y] = [x * c - y * s, x * s + y * c];
    return [x + ox, y + oy];
  }));
}

function reverseAll(strokes) { return strokes.map((s) => s.slice().reverse()).reverse(); }

function rotateClosed(stroke, k) { return stroke.slice(k, -1).concat(stroke.slice(0, k + 1)); }

const toPts = (strokes) => strokes.map((s) => s.map((p) => ({ x: p[0], y: p[1] })));

// ------------------------------------------------------------ intent shapes (unit box)

function circleShape() {
  const a0 = U(0, TAU);
  const dir = rand() < 0.5 ? 1 : -1;
  const turns = U(1.0, 1.25);
  const pts = [];
  const n = 60;
  for (let i = 0; i <= n; i++) {
    const a = a0 + dir * turns * TAU * i / n;
    pts.push([0.5 + Math.cos(a) * 0.45, 0.5 + Math.sin(a) * 0.45]);
  }
  return [pts];
}

function plusShape(kind) {
  const T = { U: [0.5, 0.05], D: [0.5, 0.95], L: [0.05, 0.5], R: [0.95, 0.5] };
  const opp = { U: 'D', D: 'U', L: 'R', R: 'L' };
  const a = pick(['U', 'D', 'L', 'R']);
  const c = pick(a === 'U' || a === 'D' ? ['L', 'R'] : ['U', 'D']);
  const b = opp[a];
  const d = opp[c];
  if (kind === 'two') {
    const st = [[T[a], T[b]], [T[c], T[d]]];
    return rand() < 0.5 ? st : st.reverse();
  }
  const m = rand();
  if (m < 0.4) return [[T[a], T[b], T[c], T[d]]];
  if (m < 0.75) return [[T[a], T[b], [0.5, 0.5], T[c], T[d]]];
  return [[T[a], [0.5, 0.5], T[b], [0.5, 0.5], T[c], [0.5, 0.5], T[d]]];
}

function lineShape() {
  const sag = rand() < 0.4 ? 0 : U(0.02, 0.17) * (rand() < 0.5 ? 1 : -1);
  const pts = [];
  for (let i = 0; i <= 20; i++) {
    const t = i / 20;
    pts.push([0.04 + 0.92 * t, 0.5 - sag * 4 * t * (1 - t)]);
  }
  return [pts];
}

// ------------------------------------------------------------ runs

let failed = false;
const rows = [];

function report(name, ok, total, need, info) {
  const pct = 100 * ok / total;
  const pass = pct >= need;
  if (!pass && !info) failed = true;
  rows.push(name.padEnd(34) + pct.toFixed(1).padStart(6) + '%  (need ' + (info ? 'info' : need) + ') ' + (info ? '~' : pass ? 'ok' : 'FAIL'));
}

// 1. canonical displayed shapes, forwards and backwards, at several sizes and positions
{
  let bad = 0;
  const lines = [];
  for (const id of RUNE_IDS) {
    let ok = 0;
    let tot = 0;
    let worst = 1;
    for (const size of [60, 100, 160, 250, 350, 500]) {
      for (const back of [false, true]) {
        for (let rep = 0; rep < 3; rep++) {
          let st = place(RUNES[id].strokes.map((s) => s.map((p) => p.slice())), size, { scaleAxisRandom: false });
          st = sample(st, Math.max(24, Math.round(size / 3)));
          if (back) st = reverseAll(st);
          const r = recognize(toPts(st), { screen: SCREEN });
          tot++;
          worst = Math.min(worst, r.score);
          if (r.ok && r.runeId === id) ok++;
        }
      }
    }
    lines.push(id.padEnd(8) + ok + '/' + tot + '  worst score ' + worst.toFixed(2));
    if (ok !== tot) bad++;
  }
  console.log('canonical displayed rune -> casts itself (forward/backward, 60-500 px)\n  ' + lines.join('\n  '));
  if (bad) { failed = true; console.log('FAIL: ' + bad + ' runes do not cast when traced exactly'); }
}

// 2. sloppy circle / plus / line
const MODELS = [
  ['raw 15%', 0.05, false, 30, 80, false],
  ['wobble 15%', 0.05, true, 30, 80, false],
  ['raw 15% dense', 0.05, false, 80, 200, false],
  ['raw harsh 22%', 0.075, false, 30, 80, true],
  ['wobble harsh 22%', 0.075, true, 30, 80, true],
];
const SHAPE_SETS = [
  ['circle', circleShape, 25 * D2R, true],
  ['plus (1 stroke)', () => plusShape('one'), 25 * D2R, true],
  ['plus (2 strokes)', () => plusShape('two'), 25 * D2R, true],
  ['line', lineShape, Math.PI, false],
];
const WANT = { circle: 'circle', 'plus (1 stroke)': 'plus', 'plus (2 strokes)': 'plus', line: 'line' };

for (const [shapeName, gen, tiltMax, doScale] of SHAPE_SETS) {
  for (const [mname, sigmaK, filtered, nLo, nHi, info] of MODELS) {
    let ok = 0;
    const wrong = {};
    for (let i = 0; i < PER; i++) {
      const size = Math.exp(U(Math.log(60), Math.log(500)));
      const ratio = doScale || shapeName === 'line' ? U(0.6, 1) : 1;
      const tilt = U(-tiltMax, tiltMax);
      let st = place(gen(), size, { ratio, tilt });
      st = sample(st, Math.round(U(nLo, nHi)));
      st = addNoise(st, sigmaK * bboxDiag(st), filtered);
      const r = recognize(toPts(st), { screen: SCREEN });
      if (r.ok && r.runeId === WANT[shapeName]) ok++;
      else { const k = r.ok ? r.runeId : 'fizzle:' + (r.top3[0] ? r.top3[0].runeId : '-'); wrong[k] = (wrong[k] || 0) + 1; }
    }
    report(shapeName + ' / ' + mname, ok, PER, 95, info);
    if (args.includes('--why') && ok < PER) rows.push('      misses: ' + JSON.stringify(wrong));
  }
}

console.log('\naccuracy with jitter');
for (const r of rows) console.log(r);
console.log(failed ? '\nFAILED' : '\nPASSED');
process.exit(failed ? 1 : 0);
