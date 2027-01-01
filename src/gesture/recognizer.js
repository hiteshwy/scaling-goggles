// Rune recognizer: pure (no DOM), runs in browsers and Node.
// $P-style point-cloud matching (direction and stroke-order independent) over many generated template variants,
// followed by shape-feature gates (turning angle, corner count, self-crossings, closure) that separate look-alikes
// (line / vee / zigzag / bolt, circle / spiral / triangle, plus / star / arrow).
import { RUNES, RUNE_IDS } from '../shared/runes.js';
import { RUNE_CONFIDENCE } from '../shared/constants.js';

const N = 64;        // canonical resample count
const MID = 32;      // points used for the final cloud match
const COARSE = 16;   // points used to prefilter templates
const PI = Math.PI;
const D2R = PI / 180;

// ---------------------------------------------------------------- geometry helpers

function toFlat(stroke) {
  const out = [];
  let lx = NaN;
  let ly = NaN;
  for (let i = 0; i < stroke.length; i++) {
    const p = stroke[i];
    const x = Array.isArray(p) ? p[0] : p.x;
    const y = Array.isArray(p) ? p[1] : p.y;
    if (x === lx && y === ly) continue;
    out.push(x, y);
    lx = x;
    ly = y;
  }
  return out;
}

function flatLength(f) {
  let len = 0;
  for (let i = 2; i < f.length; i += 2) len += Math.hypot(f[i] - f[i - 2], f[i + 1] - f[i - 1]);
  return len;
}

// Low-pass a raw stroke by repeated [1 2 1] passes in the index domain (Gaussian-like, sigma = frac * point count).
// Ends are mirrored about the end points so straight strokes stay straight and ends do not drift.
function smoothFlat(f, frac) {
  const n = f.length / 2;
  const passes = Math.round(2 * Math.pow(frac * n, 2));
  if (n < 5 || passes < 1) return f;
  let a = Float64Array.from(f);
  let b = new Float64Array(f.length);
  for (let k = 0; k < Math.min(passes, 400); k++) {
    for (let c = 0; c < 2; c++) {
      for (let i = 0; i < n; i++) {
        const p0 = i === 0 ? 2 * a[c] - a[2 + c] : a[2 * (i - 1) + c];
        const p2 = i === n - 1 ? 2 * a[2 * i + c] - a[2 * (i - 1) + c] : a[2 * (i + 1) + c];
        b[2 * i + c] = (p0 + 2 * a[2 * i + c] + p2) / 4;
      }
    }
    b[0] = a[0]; b[1] = a[1]; b[2 * n - 2] = a[2 * n - 2]; b[2 * n - 1] = a[2 * n - 1];
    const t = a; a = b; b = t;
  }
  return Array.from(a);
}

// Equidistant resample of a flat polyline into n points written to out[o...].
function resampleFlat(f, n, out, o) {
  const len = flatLength(f);
  let ax = f[0];
  let ay = f[1];
  out[o] = ax;
  out[o + 1] = ay;
  let count = 1;
  if (len > 0 && n > 1) {
    const I = len / (n - 1);
    let D = 0;
    let i = 2;
    while (i < f.length && count < n) {
      const bx = f[i];
      const by = f[i + 1];
      const d = Math.hypot(bx - ax, by - ay);
      if (d > 0 && D + d >= I) {
        const t = (I - D) / d;
        ax += t * (bx - ax);
        ay += t * (by - ay);
        out[o + 2 * count] = ax;
        out[o + 2 * count + 1] = ay;
        count++;
        D = 0;
      } else {
        D += d;
        ax = bx;
        ay = by;
        i += 2;
      }
    }
  }
  const lx = f.length >= 2 ? f[f.length - 2] : ax;
  const ly = f.length >= 2 ? f[f.length - 1] : ay;
  while (count < n) {
    out[o + 2 * count] = lx;
    out[o + 2 * count + 1] = ly;
    count++;
  }
}

// Resample several strokes into N points total (proportional to length), then normalise:
// centroid at origin, uniform scale so the longer bbox side is 1 (thin shapes stay thin).
// Returns { pts, w, h, nStrokes, length } or null when degenerate.
function buildCloud(flats) {
  const strokes = [];
  let total = 0;
  for (let i = 0; i < flats.length; i++) {
    const len = flatLength(flats[i]);
    strokes.push({ f: flats[i], len });
    total += len;
  }
  if (total <= 1e-9) return null;
  const kept = strokes.filter((s) => s.len >= total * 0.02);
  const keptTotal = kept.reduce((a, s) => a + s.len, 0);
  let sum = 0;
  let big = 0;
  for (let i = 0; i < kept.length; i++) {
    kept[i].n = Math.max(2, Math.round(N * kept[i].len / keptTotal));
    sum += kept[i].n;
    if (kept[i].len > kept[big].len) big = i;
  }
  kept[big].n = Math.max(2, kept[big].n + (N - sum));
  const pts = new Float64Array(N * 2);
  let o = 0;
  for (let i = 0; i < kept.length; i++) {
    resampleFlat(kept[i].f, kept[i].n, pts, o);
    o += kept[i].n * 2;
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < N; i++) {
    const x = pts[2 * i];
    const y = pts[2 * i + 1];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    cx += x;
    cy += y;
  }
  cx /= N;
  cy /= N;
  const w = maxX - minX;
  const h = maxY - minY;
  const s = Math.max(w, h);
  if (s <= 1e-9) return null;
  for (let i = 0; i < N; i++) {
    pts[2 * i] = (pts[2 * i] - cx) / s;
    pts[2 * i + 1] = (pts[2 * i + 1] - cy) / s;
  }
  return { pts, w, h, nStrokes: kept.length, length: total };
}

// Rotate a centred cloud onto its principal axis and rescale so the longer side is 1 (angle-free line matching).
function pcaAlign(pts) {
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (let i = 0; i < N; i++) {
    sxx += pts[2 * i] * pts[2 * i];
    syy += pts[2 * i + 1] * pts[2 * i + 1];
    sxy += pts[2 * i] * pts[2 * i + 1];
  }
  const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const c = Math.cos(th);
  const s = Math.sin(th);
  const out = new Float64Array(N * 2);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < N; i++) {
    const x = pts[2 * i] * c + pts[2 * i + 1] * s;
    const y = -pts[2 * i] * s + pts[2 * i + 1] * c;
    out[2 * i] = x;
    out[2 * i + 1] = y;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const w = maxX - minX;
  const h = maxY - minY;
  const k = Math.max(w, h) || 1;
  for (let i = 0; i < 2 * N; i++) out[i] /= k;
  return { pts: out, aspect: Math.min(w, h) / k };
}

function subsample(pts, m) {
  const out = new Float64Array(m * 2);
  const k = N / m;
  for (let i = 0; i < m; i++) {
    out[2 * i] = pts[2 * i * k];
    out[2 * i + 1] = pts[2 * i * k + 1];
  }
  return out;
}

// ---------------------------------------------------------------- $P cloud distance

const matched = new Uint8Array(N);

function cloudDir(a, b, m, start) {
  matched.fill(0, 0, m);
  let sum = 0;
  let i = start;
  for (let k = 0; k < m; k++) {
    const ax = a[2 * i];
    const ay = a[2 * i + 1];
    let best = Infinity;
    let bi = 0;
    for (let j = 0; j < m; j++) {
      if (matched[j]) continue;
      const dx = ax - b[2 * j];
      const dy = ay - b[2 * j + 1];
      const d = dx * dx + dy * dy;
      if (d < best) { best = d; bi = j; }
    }
    matched[bi] = 1;
    sum += (1 - k / m) * Math.sqrt(best);
    i++;
    if (i === m) i = 0;
  }
  return sum;
}

// Symmetric chamfer: the worse of the two mean nearest-neighbour distances (tolerates uneven point density).
function chamfer(a, b, m) {
  let s1 = 0;
  let s2 = 0;
  for (let i = 0; i < m; i++) {
    let best = Infinity;
    let best2 = Infinity;
    for (let j = 0; j < m; j++) {
      const dx = a[2 * i] - b[2 * j];
      const dy = a[2 * i + 1] - b[2 * j + 1];
      best = Math.min(best, dx * dx + dy * dy);
      const ex = a[2 * j] - b[2 * i];
      const ey = a[2 * j + 1] - b[2 * i + 1];
      best2 = Math.min(best2, ex * ex + ey * ey);
    }
    s1 += Math.sqrt(best);
    s2 += Math.sqrt(best2);
  }
  return Math.max(s1, s2) / m;
}

// Weighted mean point distance (unit-box units); both directions when `both`.
function cloudDistance(a, b, m, both) {
  const step = Math.max(1, Math.floor(Math.sqrt(m)));
  let min = Infinity;
  for (let s = 0; s < m; s += step) {
    const d1 = cloudDir(a, b, m, s);
    if (d1 < min) min = d1;
    if (both) {
      const d2 = cloudDir(b, a, m, s);
      if (d2 < min) min = d2;
    }
  }
  return min / ((m + 1) / 2);
}

// ---------------------------------------------------------------- template generation

function rotPt(x, y, a) {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [x * c - y * s, x * s + y * c];
}

// Global rotation `rot` (deg) after a squash `ratio` along axis angle `axis` (deg), about (0.5, 0.5).
function xform(strokes, rot, ratio, axis) {
  const ar = (axis || 0) * D2R;
  const rr = (rot || 0) * D2R;
  return strokes.map((s) => s.map((p) => {
    let x = p[0] - 0.5;
    let y = p[1] - 0.5;
    if (ratio && ratio !== 1) {
      [x, y] = rotPt(x, y, -ar);
      y *= ratio;
      [x, y] = rotPt(x, y, ar);
    }
    if (rr) [x, y] = rotPt(x, y, rr);
    return [x + 0.5, y + 0.5];
  }));
}

function arcPts(cx, cy, r, a0, a1, n, rEnd) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const a = a0 + (a1 - a0) * t;
    const rr = rEnd === undefined ? r : r + (rEnd - r) * t;
    pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
  }
  return pts;
}

function mirrorX(strokes) { return strokes.map((s) => s.map((p) => [1 - p[0], p[1]])); }

const SQUASH_SET = [[1, 0], [0.85, 0], [0.85, 90], [0.7, 0], [0.7, 90], [0.7, 45], [0.7, 135]];

// Every one-stroke way to draw a plus: arm tips in opposite pairs, joined by a diagonal or via the centre.
function plusContinuous() {
  const tips = { U: [0.5, 0.05], D: [0.5, 0.95], L: [0.05, 0.5], R: [0.95, 0.5] };
  const opp = { U: 'D', D: 'U', L: 'R', R: 'L' };
  const out = [];
  for (const [first, second] of [['U', 'L'], ['L', 'U']]) {
    for (const a of [first, opp[first]]) {
      for (const c of [second, opp[second]]) {
        const b = opp[a];
        const d = opp[c];
        out.push([[tips[a], tips[b], tips[c], tips[d]]]);
        out.push([[tips[a], tips[b], [0.5, 0.5], tips[c], tips[d]]]);
      }
    }
  }
  return out;
}

function buildTemplateSpecs() {
  const specs = [];
  const add = (runeId, strokes, rots, squashes) => {
    for (const rot of rots) {
      for (const [ratio, axis] of squashes) specs.push({ runeId, rot, strokes: xform(strokes, rot, ratio, axis) });
    }
  };
  const R3 = [-12, 0, 12];
  const NONE = [[1, 0]];
  const SOME = [[1, 0], [0.8, 0], [0.8, 90]];

  // circle: closed, slightly overshot and open variants, many ellipses
  for (const turns of [0.86, 1, 1.22]) {
    add('circle', [arcPts(0.5, 0.5, 0.45, -PI / 2, -PI / 2 + turns * PI * 2, 40)], [0], SQUASH_SET);
  }
  // plus: two strokes and every one-stroke ordering
  add('plus', RUNES.plus.strokes, R3, SOME);
  for (const st of plusContinuous()) add('plus', st, R3, SOME);
  // line / shallow arc, either bulge, tilted
  for (const sag of [0, 0.07, 0.14, 0.22]) {
    for (const sign of sag === 0 ? [1] : [1, -1]) {
      const pts = [];
      for (let i = 0; i <= 12; i++) {
        const t = i / 12;
        pts.push([0.04 + 0.92 * t, 0.5 - sign * sag * 4 * t * (1 - t)]);
      }
      add('line', [pts], [-14, -7, 0, 7, 14], NONE);
    }
  }
  // zigzag with 4-6 segments
  for (const segs of [4, 5, 6]) {
    for (const amp of [0.3, 0.45, 0.65]) {
      for (const flip of [0, 1]) {
        const pts = [];
        for (let i = 0; i <= segs; i++) {
          const up = (i + flip) % 2 === 0;
          pts.push([0.03 + 0.94 * i / segs, 0.5 + (up ? -amp / 2 : amp / 2)]);
        }
        add('zigzag', [pts], R3, NONE);
      }
    }
  }
  // bolt: a proper Z (bars of varying length, varying height)
  for (const top of [1, 0.7]) {
    for (const bot of [1, 0.7]) {
      for (const h of [0.7, 1, 1.4]) {
        const hh = 0.42 * h;
        add('bolt', [[[0.5 - 0.35 * top, 0.5 - hh], [0.5 + 0.35 * top, 0.5 - hh], [0.5 - 0.35 * bot, 0.5 + hh], [0.5 + 0.35 * bot, 0.5 + hh]]], R3, NONE);
      }
    }
  }
  // arrow: shaft then barbs (retrace) or barbs then shaft; up / right / left
  for (const barb of [[0.2, 0.38], [0.3, 0.42]]) {
    const A = [[0.5, 0.97], [0.5, 0.05], barb, [0.5, 0.05], [1 - barb[0], barb[1]]];
    const B = [barb, [0.5, 0.05], [1 - barb[0], barb[1]], [0.5, 0.05], [0.5, 0.97]];
    for (const st of [A, B]) add('arrow', [st], [-90, -10, 0, 10, 90], NONE);
  }
  // triangle: four orientations, apex shifts
  for (const apex of [0.3, 0.5, 0.7]) {
    for (const hgt of [0.7, 1]) {
      const y0 = 0.5 - 0.42 * hgt;
      const y1 = 0.5 + 0.42 * hgt;
      const tri = [[apex, y0], [0.95, y1], [0.05, y1], [apex, y0]];
      for (const o of [0, 90, 180, 270]) add('triangle', [tri], [o - 12, o, o + 12], NONE);
    }
  }
  // spiral: 1.75 - 3 turns
  for (const turns of [1.75, 2.25, 3]) {
    for (const r1 of [0.05, 0.2]) {
      add('spiral', [arcPts(0.5, 0.5, 0.47, 0, PI * 2 * turns, 70, r1)], [0], SOME);
    }
  }
  // star: pentagram in both orientations
  for (const rot of [-14, 0, 14, 22, 36, 50]) add('star', RUNES.star.strokes, [rot], SOME);
  // swirl: S and its mirror, two sweeps
  const SW = [[1, 0], [0.8, 0], [0.8, 90], [0.65, 0]];
  add('swirl', RUNES.swirl.strokes, [0], SW);
  add('swirl', mirrorX(RUNES.swirl.strokes), [0], SW);
  for (const sweep of [1.15, 1.35, 1.5]) {
    const top = arcPts(0.5, 0.27, 0.23, -0.15 * PI, -0.15 * PI - sweep * PI, 14);
    const bot = arcPts(0.5, 0.73, 0.23, -0.5 * PI, -0.5 * PI + (sweep - 0.5) * PI, 14);
    const s = [top.concat(bot.slice(1))];
    add('swirl', s, R3, SW);
    add('swirl', mirrorX(s), R3, SW);
  }
  // vee: apex height / offset
  for (const hv of [0.5, 0.8, 1.2]) {
    for (const off of [-0.12, 0, 0.12]) {
      const y0 = 0.5 - 0.42 * hv;
      const y1 = 0.5 + 0.42 * hv;
      add('vee', [[[0.05, y0], [0.5 + off, y1], [0.95, y0]]], R3, NONE);
    }
  }
  return specs;
}

let TEMPLATES = null;

function getTemplates() {
  if (TEMPLATES) return TEMPLATES;
  TEMPLATES = [];
  for (const spec of buildTemplateSpecs()) {
    const cloud = buildCloud(spec.strokes.map((s) => toFlat(s)));
    if (!cloud) continue;
    TEMPLATES.push({
      runeId: spec.runeId,
      rot: spec.rot,
      mid: subsample(cloud.pts, MID),
      coarse: subsample(cloud.pts, COARSE),
    });
  }
  return TEMPLATES;
}

// ---------------------------------------------------------------- shape features

const CORNER_ANGLE = 70 * D2R;
const TRIM = 5;
const SOFT_CORNER = 55 * D2R;
const LEAD_CUTS = [0.04, 0.06, 0.08, 0.1, 0.12, 0.14, 0.17, 0.2, 0.23, 0.27, 0.31, 0.35, 0.4];
const LEAD_TURN = 35 * D2R;
const NOISY_RATIO = 1.2;
const SMOOTH_LEVELS = [0.03, 0.06, 0.1, 0.15];
const SMOOTH_PENALTY = 0.98;
const SMOOTH_RUNES = ['circle', 'plus', 'line'];
const CLEAN_SCORE = 0.9;
const LEAD_PENALTY = 0.95;
const LEAD_STRAIGHT = 0.96;


// Jittery input has a much longer raw path than its low-passed copy; steady strokes (even with real corners)
// barely change. Returns the smoothing strengths worth trying, none for steady strokes.
function smoothLevels(flats) {
  let raw = 0;
  let sm = 0;
  for (let s = 0; s < flats.length; s++) {
    raw += flatLength(flats[s]);
    sm += flatLength(smoothFlat(flats[s], 0.05));
  }
  return sm > 0 && raw / sm >= NOISY_RATIO ? SMOOTH_LEVELS : [];
}

function wrapAngle(a) {
  while (a > PI) a -= 2 * PI;
  while (a <= -PI) a += 2 * PI;
  return a;
}

function segCross(ax, ay, bx, by, cx, cy, dx, dy) {
  const d1 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  const d2 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
  const d3 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
  const d4 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

function computeFeatures(cloud) {
  const p = cloud.pts;
  // Ignore the first/last few points so end hooks and flicks do not look like corners or turning.
  const lo = TRIM;
  const hi = N - 1 - TRIM;
  const sm = new Float64Array(N * 2);
  for (let i = 0; i < N; i++) {
    const a = Math.max(0, i - 1);
    const b = Math.min(N - 1, i + 1);
    sm[2 * i] = (p[2 * a] + p[2 * i] + p[2 * b]) / 3;
    sm[2 * i + 1] = (p[2 * a + 1] + p[2 * i + 1] + p[2 * b + 1]) / 3;
  }
  // total / positive / negative turning along a coarse (every 2nd point) polyline
  let turn = 0;
  let pos = 0;
  let neg = 0;
  let prev = NaN;
  for (let i = lo + 2; i <= hi; i += 2) {
    const h = Math.atan2(sm[2 * i + 1] - sm[2 * (i - 2) + 1], sm[2 * i] - sm[2 * (i - 2)]);
    if (prev === prev) {
      const t = wrapAngle(h - prev);
      turn += t;
      if (t > 0) pos += t; else neg -= t;
    }
    prev = h;
  }
  // corners: local maxima of the turning angle over a +-K point window (arcs stay below the threshold)
  const K = 3;
  const ang = new Float64Array(N);
  for (let i = lo + K; i <= hi - K; i++) {
    const h1 = Math.atan2(sm[2 * i + 1] - sm[2 * (i - K) + 1], sm[2 * i] - sm[2 * (i - K)]);
    const h2 = Math.atan2(sm[2 * (i + K) + 1] - sm[2 * i + 1], sm[2 * (i + K)] - sm[2 * i]);
    ang[i] = Math.abs(wrapAngle(h2 - h1));
  }
  let sharp = 0;
  let soft = 0;
  const split = [lo];
  let maxCorner = 0;
  for (let i = lo + K; i <= hi - K; i++) if (ang[i] > maxCorner) maxCorner = ang[i];
  for (let i = lo + K; i <= hi - K; i++) {
    if (ang[i] < SOFT_CORNER) continue;
    let peak = true;
    for (let j = Math.max(lo + K, i - K); j <= Math.min(hi - K, i + K); j++) {
      if (j < i ? ang[j] > ang[i] : j > i && ang[j] >= ang[i]) { peak = false; break; }
    }
    if (peak) { soft++; split.push(i); if (ang[i] >= CORNER_ANGLE) sharp++; }
  }
  // mean deviation from the straight chords between corners: polygons are low, curved lobes are high
  split.push(hi);
  let polyErr = 0;
  for (let s = 0; s < split.length - 1; s++) {
    const a = split[s];
    const b = split[s + 1];
    const dx = p[2 * b] - p[2 * a];
    const dy = p[2 * b + 1] - p[2 * a + 1];
    const L = Math.hypot(dx, dy) || 1e-9;
    for (let i = a; i <= b; i++) polyErr += Math.abs((p[2 * i] - p[2 * a]) * dy - (p[2 * i + 1] - p[2 * a + 1]) * dx) / L;
  }
  polyErr /= hi - lo + 1;
  let cross = 0;
  for (let i = lo; i < hi; i++) {
    for (let j = i + 2; j < hi; j++) {
      if (segCross(p[2 * i], p[2 * i + 1], p[2 * i + 2], p[2 * i + 3], p[2 * j], p[2 * j + 1], p[2 * j + 2], p[2 * j + 3])) cross++;
    }
  }
  const gap = Math.hypot(p[2 * lo] - p[2 * hi], p[2 * lo + 1] - p[2 * hi + 1]);
  let rA = 0;
  let rB = 0;
  for (let i = 0; i < 16; i++) {
    rA += Math.hypot(p[2 * i], p[2 * i + 1]);
    rB += Math.hypot(p[2 * (N - 1 - i)], p[2 * (N - 1 - i) + 1]);
  }
  const radRatio = Math.min(rA, rB) / Math.max(rA, rB, 1e-9);
  return {
    turn, at: Math.abs(turn), pos, neg, minPN: Math.min(pos, neg), sharp, soft, cross, gap, maxCorner, radRatio, polyErr,
    aspect: pcaAlign(p).aspect,
  };
}

function ramp(x, a, b) {
  if (x <= a) return 0;
  if (x >= b) return 1;
  return (x - a) / (b - a);
}

// Feature gates: multipliers in 0..1 for how plausible a rune is given the measured shape.
const GATES = {
  circle: (f) => (0.3 + 0.7 * ramp(f.radRatio, 0.45, 0.7)) * ramp(f.at, 0.9 * PI, 1.3 * PI) * (1 - ramp(f.at, 2.5 * PI, 3.0 * PI)) * (1 - 0.85 * ramp(f.sharp, 0.5, 1.5)) * (1 - ramp(f.minPN, 0.55 * PI, 0.9 * PI)),
  spiral: (f) => ramp(f.at, 2.0 * PI, 2.6 * PI) * (1 - ramp(f.radRatio, 0.62, 0.88)),
  triangle: (f) => (1 - ramp(f.polyErr, 0.045, 0.085)) * ramp(f.soft, 1, 2) * (1 - ramp(f.soft, 3.5, 4.5)) * (1 - ramp(f.gap, 0.3, 0.55)) * ramp(f.at, 0.8 * PI, 1.2 * PI),
  star: (f) => (1 - ramp(f.polyErr, 0.05, 0.09)) * ramp(f.sharp, 2.5, 3.5) * ramp(f.cross, 1.5, 3) * ramp(f.at, 2.2 * PI, 2.9 * PI),
  vee: (f) => ramp(f.at, 0.3 * PI, 0.5 * PI) * (1 - ramp(f.at, 0.8 * PI, 1.0 * PI)) * (1 - ramp(f.sharp, 1.5, 2.5)) * ramp(f.gap, 0.25, 0.45) * ramp(f.maxCorner, 40 * D2R, 65 * D2R),
  line: (f) => (1 - ramp(f.at, 0.45 * PI, 0.7 * PI)) * (1 - ramp(f.pos + f.neg, 0.7 * PI, 1.1 * PI)) * (1 - ramp(f.aspect, 0.28, 0.42)) * (1 - 0.4 * ramp(f.sharp, 0.5, 1.5)),
  zigzag: (f) => (1 - ramp(f.polyErr, 0.05, 0.09)) * ramp(f.sharp, 2, 3) * (1 - ramp(f.sharp, 5.5, 6.5)) * (1 - ramp(f.at, 1.0 * PI, 1.5 * PI)),
  bolt: (f) => (1 - ramp(f.polyErr, 0.05, 0.09)) * ramp(f.sharp, 1, 2) * (1 - ramp(f.sharp, 3.2, 4.2)) * (1 - ramp(f.at, 0.6 * PI, 1.1 * PI)),
  arrow: (f) => ramp(f.sharp, 1, 2) * (1 - ramp(f.sharp, 4.5, 5.5)),
  plus: (f) => (0.8 + 0.2 * ramp(f.cross, 0, 1)) * (1 - ramp(f.cross, 9, 14)),
  swirl: (f) => ramp(f.minPN, 0.15 * PI, 0.4 * PI) * (1 - ramp(f.at, 1.1 * PI, 1.7 * PI)) * (1 - ramp(f.sharp, 1.5, 2.5)),
};

// Distance -> 0..1 similarity.
const D_PERFECT = 0.02;
const D_ZERO = 0.14;
const TOL = { circle: 1.5, spiral: 1.7, plus: 1.4 };

function similarity(d, id) {
  const span = (D_ZERO - D_PERFECT) * (TOL[id] || 1);
  return 1 - Math.pow(Math.min(1, Math.max(0, (d - D_PERFECT) / span)), 1.3);
}

// ---------------------------------------------------------------- recognition API

// Per-rune final scores sorted high to low: [{ runeId, score, dist, gate }]
function scoreCloud(cloud, feat) {
  const tpls = getTemplates();
  const coarse = subsample(cloud.pts, COARSE);
  const mid = subsample(cloud.pts, MID);
  const pca = pcaAlign(cloud.pts).pts;
  const pCoarse = subsample(pca, COARSE);
  const pMid = subsample(pca, MID);
  const perRune = {};
  for (let t = 0; t < tpls.length; t++) {
    const tp = tpls[t];
    if (tp.runeId === 'line' && tp.rot) continue;
    const d = chamfer(tp.runeId === 'line' ? pCoarse : coarse, tp.coarse, COARSE);
    const list = perRune[tp.runeId] || (perRune[tp.runeId] = []);
    list.push({ d, tp });
  }
  const res = [];
  for (const id of RUNE_IDS) {
    const list = perRune[id];
    if (!list) continue;
    list.sort((a, b) => a.d - b.d);
    let bd = Infinity;
    for (let i = 0; i < Math.min(4, list.length); i++) {
      const d = chamfer(id === 'line' ? pMid : mid, list[i].tp.mid, MID);
      if (d < bd) bd = d;
    }
    let gate = 1;
    if (feat) gate = GATES[id](feat);
    else if (id !== 'plus') gate = 0.4;
    res.push({ runeId: id, score: similarity(bd, id) * gate, dist: bd, gate });
  }
  res.sort((a, b) => b.score - a.score);
  return res;
}

function prepare(strokes, screen) {
  const flats = [];
  for (let i = 0; i < strokes.length; i++) {
    const f = toFlat(strokes[i] || []);
    if (f.length >= 4) flats.push(f);
  }
  let length = 0;
  for (let i = 0; i < flats.length; i++) length += flatLength(flats[i]);
  const minLen = Math.min(140, Math.max(40, screen * 0.1));
  const cloud = flats.length ? buildCloud(flats) : null;
  if (!cloud || length < minLen || Math.max(cloud.w, cloud.h) < minLen * 0.3) return { cloud: null, length };
  return { cloud, length, flats };
}

function toResult(best, length, thr, penalty) {
  const top3 = [];
  for (let i = 0; i < 3 && i < best.length; i++) top3.push({ runeId: best[i].runeId, score: best[i].score * penalty });
  const top = top3[0];
  const ok = top.score >= thr;
  return { runeId: ok ? best[0].runeId : null, score: top.score, ok, reason: ok ? 'ok' : 'unknown', top3, length };
}

// Copy of a flat polyline with its first `cut` px of path removed.
function trimStart(f, cut) {
  let acc = 0;
  for (let i = 2; i < f.length; i += 2) {
    const seg = Math.hypot(f[i] - f[i - 2], f[i + 1] - f[i - 1]);
    if (acc + seg >= cut && seg > 0) {
      const t = (cut - acc) / seg;
      return [f[i - 2] + (f[i] - f[i - 2]) * t, f[i - 1] + (f[i + 1] - f[i - 1]) * t].concat(f.slice(i));
    }
    acc += seg;
  }
  return null;
}

/**
 * Recognise strokes ([[{x,y},...],...], CSS px). opts.screen = short side of the screen in px (scales the
 * minimum stroke length); opts.threshold overrides RUNE_CONFIDENCE. Returns the contract Result.
 * A single stroke that fails is retried without a short straight lead-in (the PC cursor always starts at the
 * screen centre, so players often "travel" to the start of the shape first); those retries are penalised slightly.
 */
export function recognize(strokes, opts) {
  const o = opts || {};
  const thr = o.threshold === undefined ? RUNE_CONFIDENCE : o.threshold;
  const { cloud, length, flats } = prepare(strokes, o.screen || 600);
  if (!cloud) return { runeId: null, score: 0, ok: false, reason: 'short', top3: [], length };
  const feat = cloud.nStrokes === 1 ? computeFeatures(cloud) : null;
  let result = toResult(scoreCloud(cloud, feat), length, thr, 1);
  if (result.score >= CLEAN_SCORE) return result;
  // Wobbly input: retry on progressively low-passed copies of the strokes, keep the most confident reading.
  const levels = smoothLevels(flats);
  for (let k = 0; k < levels.length; k++) {
    const c = buildCloud(flats.map((f) => smoothFlat(f, levels[k])));
    if (!c) continue;
    const r = toResult(scoreCloud(c, c.nStrokes === 1 ? computeFeatures(c) : null), length, thr, SMOOTH_PENALTY);
    if (r.score > result.score && SMOOTH_RUNES.indexOf(r.top3[0].runeId) >= 0) result = r;
  }
  if (result.ok || !feat || flats.length !== 1) return result;
  for (let k = 0; k < LEAD_CUTS.length; k++) {
    const cut = length * LEAD_CUTS[k];
    const f = trimStart(flats[0], cut);
    if (!f || Math.hypot(f[0] - flats[0][0], f[1] - flats[0][1]) < cut * LEAD_STRAIGHT) continue;
    const ahead = trimStart(f, length * 0.08);
    if (!ahead) continue;
    const turn = Math.abs(wrapAngle(Math.atan2(ahead[1] - f[1], ahead[0] - f[0]) - Math.atan2(f[1] - flats[0][1], f[0] - flats[0][0])));
    if (turn < LEAD_TURN) continue;
    const c = f ? buildCloud([f]) : null;
    if (!c || c.nStrokes !== 1) continue;
    const r = toResult(scoreCloud(c, computeFeatures(c)), length, thr, LEAD_PENALTY);
    if (r.score > result.score) result = r;
  }
  return result;
}

/** Debug: features and the ranked list including raw distance and gate (used by the test script). */
export function analyze(strokes, opts) {
  const { cloud } = prepare(strokes, (opts && opts.screen) || 600);
  if (!cloud) return null;
  const feat = cloud.nStrokes === 1 ? computeFeatures(cloud) : null;
  return { feat, ranked: scoreCloud(cloud, feat) };
}

export { RUNE_CONFIDENCE };

export function templateCount() { return getTemplates().length; }
