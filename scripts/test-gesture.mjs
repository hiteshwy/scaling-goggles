// Accuracy test for the rune recognizer: randomised sloppy strokes per rune, plus junk that must be rejected.
// Usage: node scripts/test-gesture.mjs [--n 250] [--seed 1] [--verbose]
import { recognize, analyze, templateCount } from '../src/gesture/recognizer.js';
import { RUNE_IDS } from '../src/shared/runes.js';

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? Number(args[i + 1]) : d; };
const PER = opt('n', 250);
let seed = opt('seed', 1) >>> 0;
const verbose = args.includes('--verbose');
const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : null;

function rand() {
  seed = (seed + 0x6D2B79F5) >>> 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const U = (a, b) => a + (b - a) * rand();
const G = () => { let s = 0; for (let i = 0; i < 6; i++) s += rand(); return (s - 3) / 0.7071; };
const pick = (a) => a[Math.floor(rand() * a.length)];
const chance = (p) => rand() < p;
const TAU = Math.PI * 2;

// ------------------------------------------------------------ intent shapes (unit box, y down)

function arcPath(cx, cy, r0, r1, a0, a1, n) {
  const p = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const r = r0 + (r1 - r0) * t;
    const a = a0 + (a1 - a0) * t;
    p.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  return p;
}

const SHAPES = {
  circle() {
    const turns = chance(0.1) ? U(0.88, 1.0) : U(1.0, 1.3);
    const dir = chance(0.5) ? 1 : -1;
    const r0 = 0.45 * U(0.88, 1.12);
    const r1 = r0 * U(0.88, 1.12);
    const a0 = U(0, TAU);
    return [arcPath(0.5, 0.5, r0, r1, a0, a0 + dir * turns * TAU, 50)];
  },
  plus2() {
    const v = [[0.5 + U(-0.05, 0.05), U(0.04, 0.12)], [0.5 + U(-0.05, 0.05), U(0.88, 0.96)]];
    const h = [[U(0.04, 0.12), 0.5 + U(-0.05, 0.05)], [U(0.88, 0.96), 0.5 + U(-0.05, 0.05)]];
    if (chance(0.5)) v.reverse();
    if (chance(0.5)) h.reverse();
    return chance(0.5) ? [v, h] : [h, v];
  },
  plus1() {
    const j = () => U(-0.04, 0.04);
    const tips = { U: [0.5 + j(), U(0.04, 0.1)], D: [0.5 + j(), U(0.9, 0.96)], L: [U(0.04, 0.1), 0.5 + j()], R: [U(0.9, 0.96), 0.5 + j()] };
    const opp = { U: 'D', D: 'U', L: 'R', R: 'L' };
    const first = pick(['U', 'D', 'L', 'R']);
    const second = pick(first === 'U' || first === 'D' ? ['L', 'R'] : ['U', 'D']);
    const a = first;
    const b = opp[a];
    const c = second;
    const d = opp[c];
    const mid = [0.5 + j(), 0.5 + j()];
    const m = rand();
    if (m < 0.45) return [[tips[a], tips[b], tips[c], tips[d]]];
    if (m < 0.8) return [[tips[a], tips[b], mid, tips[c], tips[d]]];
    return [[tips[a], mid, tips[b], mid, tips[c], mid, tips[d]]];
  },
  line() {
    const sag = chance(0.35) ? 0 : U(0.02, 0.17) * (chance(0.5) ? 1 : -1);
    const skew = U(-0.12, 0.12);
    const p = [];
    for (let i = 0; i <= 20; i++) {
      const t = i / 20;
      p.push([0.04 + 0.92 * t, 0.5 - sag * 4 * t * (1 - t) + skew * (t - 0.5) * 0]);
    }
    if (chance(0.5)) p.reverse();
    return [p];
  },
  zigzag() {
    const segs = pick([4, 5, 5, 6]);
    const amp = U(0.3, 0.7);
    const up = chance(0.5);
    const p = [];
    for (let i = 0; i <= segs; i++) {
      const hi = (i % 2 === 0) === up;
      p.push([i / segs + (i > 0 && i < segs ? G() * 0.03 : 0), 0.5 + (hi ? -1 : 1) * amp / 2 * U(0.85, 1.15)]);
    }
    if (chance(0.5)) p.reverse();
    return [p];
  },
  bolt() {
    const p = [[U(0.1, 0.3), 0.08], [U(0.7, 0.9), 0.08 + U(-0.03, 0.03)], [U(0.1, 0.3), 0.92 + U(-0.03, 0.03)], [U(0.7, 0.9), 0.92]];
    if (chance(0.5)) p.reverse();
    return [p];
  },
  arrow() {
    const tipX = 0.5 + U(-0.05, 0.05);
    const dx = U(0.2, 0.33);
    const dy = U(0.26, 0.42);
    const tip = [tipX, 0.05];
    const L = [tipX - dx, 0.05 + dy];
    const R = [tipX + dx, 0.05 + dy];
    const base = [tipX + U(-0.03, 0.03), 0.97];
    let p;
    if (chance(0.7)) p = chance(0.5) ? [base, tip, L, tip, R] : [base, tip, R, tip, L];
    else p = chance(0.5) ? [L, tip, R, tip, base] : [R, tip, L, tip, base];
    const o = rand();
    if (o > 0.75) return [p.map(([x, y]) => [1 - y, x])];
    if (o > 0.5) return [p.map(([x, y]) => [y, x])];
    return [p];
  },
  triangle() {
    const apex = U(0.3, 0.7);
    const hh = U(0.7, 1) * 0.45;
    const bl = U(0.03, 0.12);
    const br = U(0.88, 0.97);
    let v = [[apex, 0.5 - hh], [br, 0.5 + hh], [bl, 0.5 + hh]];
    const o = rand();
    const rot = o < 0.7 ? 0 : pick([1, 2, 3]) * Math.PI / 2;
    if (rot) {
      const c = Math.cos(rot);
      const s = Math.sin(rot);
      v = v.map(([x, y]) => [0.5 + (x - 0.5) * c - (y - 0.5) * s, 0.5 + (x - 0.5) * s + (y - 0.5) * c]);
    }
    const k = Math.floor(rand() * 3);
    v = [v[k], v[(k + 1) % 3], v[(k + 2) % 3]];
    if (chance(0.5)) v = [v[0], v[2], v[1]];
    const close = [v[0][0] + (v[1][0] - v[0][0]) * U(-0.06, 0.12), v[0][1] + (v[1][1] - v[0][1]) * U(-0.06, 0.12)];
    return [[v[0], v[1], v[2], close]];
  },
  spiral() {
    const turns = U(1.75, 3);
    const dir = chance(0.5) ? 1 : -1;
    const a0 = U(0, TAU);
    const p = arcPath(0.5, 0.5, 0.47, U(0.05, 0.2), a0, a0 + dir * turns * TAU, 90);
    const wx = U(-0.04, 0.04);
    const wy = U(-0.04, 0.04);
    p.forEach((q, i) => { q[0] += wx * i / 90; q[1] += wy * i / 90; });
    if (chance(0.5)) p.reverse();
    return [p];
  },
  star() {
    const rot = chance(0.7) ? 0 : Math.PI / 5;
    const verts = [];
    for (let i = 0; i < 5; i++) {
      const a = -Math.PI / 2 + rot + i * TAU / 5;
      const r = 0.48 * U(0.92, 1.06);
      verts.push([0.5 + Math.cos(a) * r, 0.53 + Math.sin(a) * r]);
    }
    const dir = chance(0.5) ? 1 : 2;
    const k = Math.floor(rand() * 5);
    const seq = [];
    for (let i = 0; i <= 5; i++) seq.push(verts[(k + i * 2 * (dir === 1 ? 1 : -1) + 10) % 5]);
    const end = seq[5];
    seq[5] = [end[0] + U(-0.05, 0.08), end[1] + U(-0.05, 0.08)];
    return [seq];
  },
  swirl() {
    const sweep = U(1.1, 1.45);
    const r = U(0.21, 0.26);
    const top = arcPath(0.5, 0.5 - r, r, r, -0.15 * Math.PI, -0.15 * Math.PI - sweep * Math.PI, 18);
    const bot = arcPath(0.5, 0.5 + r * U(0.9, 1.1), r, r, -0.5 * Math.PI, -0.5 * Math.PI + (sweep - 0.5) * Math.PI, 18);
    let p = top.concat(bot.slice(1));
    if (chance(0.5)) p = p.map(([x, y]) => [1 - x, y]);
    if (chance(0.5)) p.reverse();
    return [p];
  },
  vee() {
    const hv = U(0.6, 1.3) * 0.42;
    const off = U(-0.1, 0.1);
    const p = [[0.05, 0.5 - hv], [0.5 + off, 0.5 + hv], [0.95, 0.5 - hv]];
    if (chance(0.5)) p.reverse();
    return [p];
  },
};

// ------------------------------------------------------------ human-ish rendering of a shape

function densify(stroke, smoothing) {
  let len = 0;
  const cum = [0];
  for (let i = 1; i < stroke.length; i++) {
    len += Math.hypot(stroke[i][0] - stroke[i - 1][0], stroke[i][1] - stroke[i - 1][1]);
    cum.push(len);
  }
  const out = [];
  let s = 0;
  let seg = 1;
  const base = len / U(50, 110);
  while (s < len) {
    while (seg < stroke.length - 1 && cum[seg] < s) seg++;
    const t = (s - cum[seg - 1]) / Math.max(1e-9, cum[seg] - cum[seg - 1]);
    out.push([stroke[seg - 1][0] + (stroke[seg][0] - stroke[seg - 1][0]) * t, stroke[seg - 1][1] + (stroke[seg][1] - stroke[seg - 1][1]) * t]);
    s += base * U(0.5, 1.6);
  }
  out.push(stroke[stroke.length - 1].slice());
  for (let pass = 0; pass < smoothing; pass++) {
    for (let i = 1; i < out.length - 1; i++) {
      out[i] = [(out[i - 1][0] + out[i][0] * 2 + out[i + 1][0]) / 4, (out[i - 1][1] + out[i][1] * 2 + out[i + 1][1]) / 4];
    }
  }
  return out;
}

function hook(p, atStart) {
  const n = p.length;
  const a = atStart ? p[0] : p[n - 1];
  const b = atStart ? p[1] : p[n - 2];
  const h = Math.atan2(a[1] - b[1], a[0] - b[0]) + (chance(0.5) ? 1 : -1) * U(1.0, 2.4);
  const len = U(0.025, 0.07);
  const q = [];
  for (let i = 1; i <= 4; i++) q.push([a[0] + Math.cos(h) * len * i / 4, a[1] + Math.sin(h) * len * i / 4]);
  return atStart ? q.reverse().concat(p) : p.concat(q);
}

function humanise(strokes, runeId) {
  const wob = U(0.006, 0.03);
  const jit = U(0.002, 0.008);
  const f1 = U(1, 3);
  const f2 = U(3, 6);
  const ph = [U(0, TAU), U(0, TAU), U(0, TAU), U(0, TAU)];
  const smoothing = chance(0.5) ? 0 : pick([1, 2, 3]);
  const ellRatio = U(1, 1.33);
  const ellAxis = U(0, Math.PI);
  const rot = U(-12, 12) * Math.PI / 180;
  const size = U(150, 420);
  const cx = U(size, 1000 - size / 2 + 200);
  const cy = U(size / 2 + 40, 700 - size / 2);
  const cE = Math.cos(ellAxis);
  const sE = Math.sin(ellAxis);
  const cR = Math.cos(rot);
  const sR = Math.sin(rot);
  const out = [];
  for (const stroke of strokes) {
    let p = densify(stroke, smoothing);
    if (p.length > 4 && chance(0.2)) p = hook(p, true);
    if (p.length > 4 && chance(0.2)) p = hook(p, false);
    const n = p.length;
    out.push(p.map(([x0, y0], i) => {
      const t = i / (n - 1);
      let x = x0 + wob * Math.sin(TAU * f1 * t + ph[0]) + wob * 0.5 * Math.sin(TAU * f2 * t + ph[1]) + G() * jit;
      let y = y0 + wob * Math.sin(TAU * f1 * t + ph[2]) + wob * 0.5 * Math.sin(TAU * f2 * t + ph[3]) + G() * jit;
      x -= 0.5;
      y -= 0.5;
      let a = x * cE + y * sE;
      let b = -x * sE + y * cE;
      b *= 1 / ellRatio;
      x = a * cE - b * sE;
      y = a * sE + b * cE;
      a = x * cR - y * sR;
      b = x * sR + y * cR;
      return { x: cx + a * size, y: cy + b * size };
    }));
  }
  void runeId;
  return out;
}

// ------------------------------------------------------------ junk that must be rejected

function walk(len, turnSigma, step) {
  let x = U(300, 700);
  let y = U(200, 500);
  let h = U(0, TAU);
  const p = [{ x, y }];
  for (let d = 0; d < len; d += step) {
    h += G() * turnSigma;
    x += Math.cos(h) * step;
    y += Math.sin(h) * step;
    p.push({ x, y });
  }
  return [p];
}

function bezier() {
  const q = [0, 1, 2, 3].map(() => [U(200, 800), U(100, 600)]);
  const p = [];
  for (let i = 0; i <= 50; i++) {
    const t = i / 50;
    const m = 1 - t;
    p.push({
      x: m * m * m * q[0][0] + 3 * m * m * t * q[1][0] + 3 * m * t * t * q[2][0] + t * t * t * q[3][0],
      y: m * m * m * q[0][1] + 3 * m * m * t * q[1][1] + 3 * m * t * t * q[2][1] + t * t * t * q[3][1],
    });
  }
  return [p];
}

function randomPoly() {
  const k = Math.floor(U(3, 9));
  const pts = [];
  for (let i = 0; i < k; i++) pts.push([U(0.05, 0.95), U(0.05, 0.95)]);
  return humanise([pts], 'x');
}

const NEG = {
  tap: () => [[{ x: 400, y: 300 }, { x: 401 + U(-2, 2), y: 300 + U(-2, 2) }]],
  short: () => { const a = U(0, TAU); const l = U(8, 30); return [[{ x: 400, y: 300 }, { x: 400 + Math.cos(a) * l, y: 300 + Math.sin(a) * l }]]; },
  shortCircle: () => humanise([SHAPES.circle()[0]], 'circle').map((s) => s.map((p) => ({ x: 400 + (p.x - 400) * 0.06, y: 300 + (p.y - 300) * 0.06 }))),
  noisyScribble: () => walk(U(300, 900), 0.9, 8),
  smoothScribble: () => walk(U(300, 900), 0.45, 6),
  bezier,
  randomPoly,
  verticalLine: () => humanise([[[0.5, 0.04], [0.5, 0.96]]], 'x').map((s) => s.map((p) => ({ x: p.x, y: p.y }))),
  diagonalLine: () => {
    const a = U(35, 75) * Math.PI / 180;
    const strokes = humanise([[[0.04, 0.5], [0.96, 0.5]]], 'x');
    const c = Math.cos(a);
    const s = Math.sin(a);
    return strokes.map((st) => st.map((p) => ({ x: 500 + (p.x - 500) * c - (p.y - 300) * s, y: 300 + (p.x - 500) * s + (p.y - 300) * c })));
  },
  shapeU: () => humanise([arcPath(0.5, 0.4, 0.4, 0.4, Math.PI, 0, 24)], 'x'),
  shapeL: () => humanise([[[0.15, 0.05], [0.15, 0.95], [0.85, 0.95]]], 'x'),
  figureEight: () => humanise([arcPath(0.5, 0.28, 0.24, 0.24, Math.PI / 2, Math.PI / 2 + 2 * TAU * 0.5, 18).concat(arcPath(0.5, 0.74, 0.24, 0.24, -Math.PI / 2, -Math.PI / 2 - TAU * 0.98, 24))], 'x'),
  twoLinesX: () => { const a = humanise([[[0.05, 0.05], [0.95, 0.95]]], 'x')[0]; const b = humanise([[[0.95, 0.05], [0.05, 0.95]]], 'x')[0]; return [a, b]; },
  heart: () => humanise([[[0.5, 0.3], [0.35, 0.1], [0.1, 0.2], [0.15, 0.5], [0.5, 0.95], [0.85, 0.5], [0.9, 0.2], [0.65, 0.1], [0.5, 0.3]]], 'x'),
};

// ------------------------------------------------------------ run

const none = 'none';
const cols = RUNE_IDS.concat([none]);
const confusion = {};
const stats = {};
const fails = [];
const t0 = Date.now();
console.log('templates: ' + templateCount());

function classify(strokes) {
  const r = recognize(strokes, { screen: 720 });
  return r.ok ? r.runeId : none;
}

function describe(st, trueId) {
  const a = analyze(st, { screen: 720 });
  if (!a) return 'short';
  const f = a.feat;
  const top = a.ranked.slice(0, 3).map((r) => r.runeId + ':' + r.score.toFixed(2) + '(d' + r.dist.toFixed(3) + ',g' + r.gate.toFixed(2) + ')').join(' ');
  const mine = a.ranked.find((r) => r.runeId === trueId);
  const fs = f ? 'at=' + (f.at / Math.PI).toFixed(2) + 'pi minPN=' + (f.minPN / Math.PI).toFixed(2) + ' sharp=' + f.sharp + ' cross=' + f.cross + ' gap=' + f.gap.toFixed(2) + ' asp=' + f.aspect.toFixed(2) + ' pe=' + f.polyErr.toFixed(3) + ' mc=' + (f.maxCorner * 57.3).toFixed(0) : 'multi';
  return top + ' | true:d' + mine.dist.toFixed(3) + ',g' + mine.gate.toFixed(2) + ' | ' + fs;
}

function run(label, trueId, gen, n) {
  if (only && label !== only) return;
  let good = 0;
  const row = confusion[label] || (confusion[label] = {});
  for (let i = 0; i < n; i++) {
    const st = gen();
    const got = classify(st);
    row[got] = (row[got] || 0) + 1;
    if (got === trueId) good++;
    else if (verbose && fails.length < 25) fails.push(label + ' -> ' + got + ' ' + describe(st, trueId));
  }
  stats[label] = good / n;
}

for (const id of RUNE_IDS) {
  if (id === 'plus') {
    run('plus1', 'plus', () => humanise(SHAPES.plus1(), 'plus'), PER);
    run('plus2', 'plus', () => humanise(SHAPES.plus2(), 'plus'), PER);
  } else {
    run(id, id, () => humanise(SHAPES[id](), id), PER);
  }
}
// PC cursor starts at the screen centre, so players often travel to the shape start first: straight lead-in
function withLeadIn(strokes) {
  const s = strokes[0].map((p) => p.slice());
  const a = U(0, TAU);
  const d = U(0.2, 0.55);
  const lead = [];
  for (let i = 4; i >= 1; i--) lead.push([s[0][0] + Math.cos(a) * d * i / 4, s[0][1] + Math.sin(a) * d * i / 4]);
  return [lead.concat(s)];
}
const LEAD_NEED = 0.65;
for (const id of ['circle', 'triangle', 'star', 'spiral', 'swirl']) {
  run('lead-' + id, id, () => humanise(withLeadIn(SHAPES[id]()), id), PER);
}

let negTotal = 0;
let negAccepted = 0;
const negStats = {};
const NEG_N = Math.ceil(PER / 2);
for (const k of only ? [] : Object.keys(NEG)) {
  let acc = 0;
  const row = confusion['!' + k] = {};
  for (let i = 0; i < NEG_N; i++) {
    const got = classify(NEG[k]());
    row[got] = (row[got] || 0) + 1;
    if (got !== none) acc++;
  }
  negStats[k] = acc / NEG_N;
  negTotal += NEG_N;
  negAccepted += acc;
}

// confusion matrix
const pad = (s, n) => String(s).padEnd(n);
console.log('\nconfusion (rows = drawn, columns = recognised)');
console.log(pad('', 16) + cols.map((c) => pad(c.slice(0, 7), 8)).join(''));
for (const label of Object.keys(confusion)) {
  console.log(pad(label, 16) + cols.map((c) => pad(confusion[label][c] || '.', 8)).join(''));
}
if (verbose) console.log('\n' + fails.join('\n'));

const must97 = ['circle', 'plus1', 'plus2', 'line'];
let failed = false;
console.log('\naccuracy');
for (const k of Object.keys(stats)) {
  const need = k.startsWith('lead-') ? LEAD_NEED : must97.indexOf(k) >= 0 ? 0.97 : 0.9;
  const ok = stats[k] >= need;
  if (!ok) failed = true;
  console.log(pad(k, 10) + (stats[k] * 100).toFixed(1).padStart(6) + '%  (need ' + need * 100 + '%) ' + (ok ? 'ok' : 'FAIL'));
}
const falseRate = negTotal ? negAccepted / negTotal : 0;
console.log('\nfalse accepts: ' + negAccepted + '/' + negTotal + ' = ' + (falseRate * 100).toFixed(1) + '%  (need < 5%) ' + (falseRate < 0.05 ? 'ok' : 'FAIL'));
for (const k of Object.keys(negStats)) console.log('  ' + pad(k, 16) + (negStats[k] * 100).toFixed(1) + '%');
if (falseRate >= 0.05) failed = true;
console.log('\n' + (failed ? 'FAILED' : 'PASSED') + ' in ' + ((Date.now() - t0) / 1000).toFixed(1) + 's');
process.exit(failed ? 1 : 0);
