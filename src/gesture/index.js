// Gesture module: rune drawing overlay (glowing ribbon, sparkles, snap / fizzle), tutorial ghost trail, recognition.
// One full-screen 2D canvas inside #gesture-layer. Driven entirely by update(dt) from the game loop (no own rAF);
// while nothing is happening the canvas is hidden and update() returns immediately.
import { RUNES, runePointAt } from '../shared/runes.js';
import { spellForRune } from '../shared/spells.js';
import { recognize as recognizeStrokes } from './recognizer.js';

const MAX_STROKES = 6;
const MAX_PTS = 1400;               // raw points per stroke
const MAX_SM = MAX_PTS * 4 + 16;    // smoothed points scratch
const MIN_STEP = 1.6;               // px between recorded points
const MAX_PARTICLES = 360;
const MORPH_N = 72;
const GHOST_TAIL_N = 30;
const GHOST_TRAVEL = 2.1;
const GHOST_HOLD = 1.0;
const SNAP_TIME = 0.8;
const FIZZLE_TIME = 0.9;
const TAPER_PX = 70;
const TAU = Math.PI * 2;

// glow layers: [width multiplier, alpha, colour role (0 outer, 1 mid, 2 core)]
const LAYERS = [[6.6, 0.13, 0], [3.7, 0.26, 0], [2.0, 0.4, 1], [1.1, 0.62, 1], [0.4, 0.95, 2]];

function hexToRgb(hex) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function glowSprite(hex, size) {
  const c = makeCanvas(size, size);
  const g = c.getContext('2d');
  const [r, gg, b] = hexToRgb(hex);
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.18, 'rgba(' + r + ',' + gg + ',' + b + ',0.95)');
  grad.addColorStop(0.5, 'rgba(' + r + ',' + gg + ',' + b + ',0.28)');
  grad.addColorStop(1, 'rgba(' + r + ',' + gg + ',' + b + ',0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return c;
}

function starSprite(hex, size) {
  const c = makeCanvas(size, size);
  const g = c.getContext('2d');
  const [r, gg, b] = hexToRgb(hex);
  const m = size / 2;
  const halo = g.createRadialGradient(m, m, 0, m, m, m * 0.55);
  halo.addColorStop(0, 'rgba(255,255,255,0.9)');
  halo.addColorStop(1, 'rgba(' + r + ',' + gg + ',' + b + ',0)');
  g.fillStyle = halo;
  g.fillRect(0, 0, size, size);
  g.fillStyle = 'rgba(255,255,255,0.95)';
  g.beginPath();
  g.moveTo(m, 0); g.lineTo(m + size * 0.07, m - size * 0.07); g.lineTo(size, m); g.lineTo(m + size * 0.07, m + size * 0.07);
  g.lineTo(m, size); g.lineTo(m - size * 0.07, m + size * 0.07); g.lineTo(0, m); g.lineTo(m - size * 0.07, m - size * 0.07);
  g.closePath();
  g.fill();
  g.globalCompositeOperation = 'source-atop';
  g.fillStyle = 'rgba(' + r + ',' + gg + ',' + b + ',0.45)';
  g.fillRect(0, 0, size, size);
  return c;
}

function smokeSprite(size) {
  const c = makeCanvas(size, size);
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(150,146,170,0.75)');
  grad.addColorStop(0.55, 'rgba(110,106,134,0.35)');
  grad.addColorStop(1, 'rgba(90,86,116,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return c;
}

function makePalette(id, outer, mid, core) {
  return { id, outer, mid, core, glow: glowSprite(mid, 64), glowOuter: glowSprite(outer, 64), star: starSprite(mid, 48) };
}

function easeOutCubic(t) { return 1 - Math.pow(1 - t, 3); }
function easeInOut(t) { return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; }
function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }

export function createGesture({ layer, bus }) {
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:none;pointer-events:none;';
  canvas.setAttribute('aria-hidden', 'true');
  layer.appendChild(canvas);
  const ctx = canvas.getContext('2d');

  let W = 1;
  let H = 1;
  let dpr = 1;
  let shown = false;
  let disposed = false;
  let clock = 0;
  let vignette = null;

  // ---- palettes (neutral ink, grey fizzle, one per spell colour, built lazily)
  const palNeutral = makePalette(0, '#8a5cff', '#ffb64d', '#fff3c8');
  const palGrey = makePalette(1, '#6c6a78', '#a8a6b4', '#d8d6e0');
  const palettes = [palNeutral, palGrey];
  const palByRune = {};
  const smoke = smokeSprite(64);
  function paletteFor(runeId) {
    if (!runeId) return palNeutral;
    let p = palByRune[runeId];
    if (p) return p;
    const sp = spellForRune(runeId);
    p = sp ? makePalette(palettes.length, sp.color, sp.color2 || sp.color, '#fff6d8') : palNeutral;
    if (sp) palettes.push(p);
    palByRune[runeId] = p;
    return p;
  }

  // ---- ink buffers
  const inkX = [];
  const inkY = [];
  const inkN = new Int32Array(MAX_STROKES);
  for (let i = 0; i < MAX_STROKES; i++) { inkX.push(new Float32Array(MAX_PTS)); inkY.push(new Float32Array(MAX_PTS)); }
  let strokeCount = 0;
  let penDown = false;       // a stroke is currently being drawn
  let drawing = false;       // draw mode
  let modeFade = 0;
  let tipX = 0;
  let tipY = 0;
  let inkLen = 0;
  let lastMoveT = 0;

  // ---- smoothing / ribbon scratch
  const fxs = new Float32Array(MAX_PTS);
  const fys = new Float32Array(MAX_PTS);
  const sx = new Float32Array(MAX_SM);
  const sy = new Float32Array(MAX_SM);
  const sa = new Float32Array(MAX_SM);
  const nx = new Float32Array(MAX_SM);
  const ny = new Float32Array(MAX_SM);
  const pw = new Float32Array(MAX_SM);

  // ---- particles (structure of arrays)
  const pX = new Float32Array(MAX_PARTICLES);
  const pY = new Float32Array(MAX_PARTICLES);
  const pVX = new Float32Array(MAX_PARTICLES);
  const pVY = new Float32Array(MAX_PARTICLES);
  const pAge = new Float32Array(MAX_PARTICLES);
  const pLife = new Float32Array(MAX_PARTICLES);
  const pSize = new Float32Array(MAX_PARTICLES);
  const pPhase = new Float32Array(MAX_PARTICLES);
  const pAmp = new Float32Array(MAX_PARTICLES);
  const pKind = new Uint8Array(MAX_PARTICLES);   // 0 star, 1 glow, 2 smoke
  const pPal = new Uint8Array(MAX_PARTICLES);
  let pCursor = 0;
  let pAlive = 0;

  function spawn(x, y, vx, vy, life, size, kind, pal, amp) {
    for (let k = 0; k < MAX_PARTICLES; k++) {
      const i = (pCursor + k) % MAX_PARTICLES;
      if (pLife[i] > 0) continue;
      pCursor = (i + 1) % MAX_PARTICLES;
      pX[i] = x; pY[i] = y; pVX[i] = vx; pVY[i] = vy;
      pAge[i] = 0; pLife[i] = life; pSize[i] = size; pPhase[i] = Math.random() * TAU;
      pKind[i] = kind; pPal[i] = pal; pAmp[i] = amp === undefined ? 1 : amp;
      return;
    }
  }

  // ---- recognition state
  let peek = null;
  let peekAt = -1;
  let peekPts = -1;
  let tintPal = palNeutral;
  let tintAmt = 0;
  let tintTarget = 0;

  // ---- resolve (snap / fizzle) animation
  const res = {
    on: false, kind: 0, t: 0, dur: 1, morph: false, pal: palNeutral, burst: false,
    cx: 0, cy: 0, size: 100, strokes: 0, round: true,
  };
  const morphFrom = new Float32Array(MORPH_N * 2);
  const morphTo = new Float32Array(MORPH_N * 2);
  const morphCur = new Float32Array(MORPH_N * 2);
  const canonX = [new Float32Array(MORPH_N), new Float32Array(MORPH_N), new Float32Array(MORPH_N)];
  const canonY = [new Float32Array(MORPH_N), new Float32Array(MORPH_N), new Float32Array(MORPH_N)];
  let canonCount = 0;

  // ---- ghost trail
  const ghost = { on: false, rune: null, t: 0, loop: true, pal: palNeutral, fade: 0, ending: false };
  const gx = new Float32Array(GHOST_TAIL_N + 2);
  const gy = new Float32Array(GHOST_TAIL_N + 2);
  const ga = new Float32Array(GHOST_TAIL_N + 2);
  const gpt = { x: 0, y: 0, stroke: 0 };
  const dashGuide = [6, 9];
  const dashRing = [14, 22];
  const dashRing2 = [3, 12];
  const noDash = [];

  // ------------------------------------------------------------------ sizing

  function resize() {
    const w = Math.max(1, layer.clientWidth || window.innerWidth);
    const h = Math.max(1, layer.clientHeight || window.innerHeight);
    dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    W = w;
    H = h;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.3, w / 2, h / 2, Math.hypot(w, h) * 0.58);
    g.addColorStop(0, 'rgba(10,5,36,0)');
    g.addColorStop(1, 'rgba(10,5,36,0.5)');
    vignette = g;
  }
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', resize);
  resize();

  function short() { return Math.min(W, H); }
  function sc() { return Math.min(1.7, Math.max(0.8, short() / 640)); }

  function show(v) {
    if (v === shown) return;
    shown = v;
    canvas.style.display = v ? 'block' : 'none';
    if (!v) ctx.clearRect(0, 0, W, H);
  }

  // ------------------------------------------------------------------ ink capture

  function clearInk() {
    strokeCount = 0;
    penDown = false;
    inkLen = 0;
    for (let i = 0; i < MAX_STROKES; i++) inkN[i] = 0;
    peek = null;
    peekAt = -1;
    peekPts = -1;
    tintAmt = 0;
    tintTarget = 0;
  }

  function clearParticles() {
    pLife.fill(0);
    pAlive = 0;
  }

  function begin() {
    if (disposed) return;
    clearInk();
    res.on = false;
    drawing = true;
    lastMoveT = clock;
    show(true);
  }

  function addPoint(x, y) {
    if (!drawing || disposed || !(x === x) || !(y === y)) return;
    if (!penDown) {
      if (strokeCount >= MAX_STROKES) return;
      strokeCount++;
      inkN[strokeCount - 1] = 0;
      penDown = true;
    }
    const s = strokeCount - 1;
    const n = inkN[s];
    const xs = inkX[s];
    const ys = inkY[s];
    if (n > 0) {
      const dx = x - xs[n - 1];
      const dy = y - ys[n - 1];
      const d = Math.hypot(dx, dy);
      if (d < MIN_STEP) return;
      inkLen += d;
      const k = Math.min(2, Math.floor(d / 9));
      for (let i = 0; i < k; i++) {
        spawn(x - dx * Math.random(), y - dy * Math.random(), (Math.random() - 0.5) * 50, (Math.random() - 0.7) * 40,
          0.45 + Math.random() * 0.6, (7 + Math.random() * 9) * sc(), 0, 0);
      }
    }
    if (n >= MAX_PTS) return;
    xs[n] = x;
    ys[n] = y;
    inkN[s] = n + 1;
    tipX = x;
    tipY = y;
    lastMoveT = clock;
  }

  function penUp() {
    penDown = false;
  }

  function buildStrokes() {
    const out = [];
    for (let s = 0; s < strokeCount; s++) {
      const n = inkN[s];
      if (n < 2) continue;
      const arr = new Array(n);
      for (let i = 0; i < n; i++) arr[i] = { x: inkX[s][i], y: inkY[s][i] };
      out.push(arr);
    }
    return out;
  }

  function recognize(strokes) {
    return recognizeStrokes(strokes, { screen: short() });
  }

  function livePeek() {
    if (!drawing) return null;
    let pts = 0;
    for (let s = 0; s < strokeCount; s++) pts += inkN[s];
    if (pts < 6) return null;
    if (peek && pts === peekPts) return peek;
    if (peek && clock - peekAt < 0.12) return peek;
    peek = recognize(buildStrokes());
    peekAt = clock;
    peekPts = pts;
    return peek;
  }

  // ------------------------------------------------------------------ end / cancel

  function cancel() {
    drawing = false;
    clearInk();
    res.on = false;
    modeFade = 0;
    clearParticles();
    if (!ghost.on) show(false);
  }

  // Resample the smoothed ink of stroke 0 into MORPH_N points of `out`.
  function resampleInk(out) {
    const n = smoothStroke(0);
    if (n < 2) return false;
    const total = sa[n - 1];
    if (total <= 0) return false;
    let seg = 1;
    for (let k = 0; k < MORPH_N; k++) {
      const target = (k / (MORPH_N - 1)) * total;
      while (seg < n - 1 && sa[seg] < target) seg++;
      const span = Math.max(1e-6, sa[seg] - sa[seg - 1]);
      const t = clamp01((target - sa[seg - 1]) / span);
      out[2 * k] = sx[seg - 1] + (sx[seg] - sx[seg - 1]) * t;
      out[2 * k + 1] = sy[seg - 1] + (sy[seg] - sy[seg - 1]) * t;
    }
    return true;
  }

  // Canonical rune strokes resampled by arc length into canonX/canonY, placed over the ink bounding box.
  function buildCanon(runeId, cx, cy, size) {
    const rune = RUNES[runeId];
    canonCount = Math.min(3, rune.strokes.length);
    for (let s = 0; s < canonCount; s++) {
      const poly = rune.strokes[s];
      let total = 0;
      for (let i = 1; i < poly.length; i++) total += Math.hypot(poly[i][0] - poly[i - 1][0], poly[i][1] - poly[i - 1][1]);
      let seg = 1;
      let acc = 0;
      let segLen = Math.hypot(poly[1][0] - poly[0][0], poly[1][1] - poly[0][1]);
      for (let k = 0; k < MORPH_N; k++) {
        const target = (k / (MORPH_N - 1)) * total;
        while (seg < poly.length - 1 && acc + segLen < target) {
          acc += segLen;
          seg++;
          segLen = Math.hypot(poly[seg][0] - poly[seg - 1][0], poly[seg][1] - poly[seg - 1][1]);
        }
        const t = segLen > 0 ? clamp01((target - acc) / segLen) : 0;
        const ux = poly[seg - 1][0] + (poly[seg][0] - poly[seg - 1][0]) * t;
        const uy = poly[seg - 1][1] + (poly[seg][1] - poly[seg - 1][1]) * t;
        canonX[s][k] = cx + (ux - 0.5) * size;
        canonY[s][k] = cy + (uy - 0.5) * size;
      }
    }
  }

  // Align canonical stroke 0 to the ink (direction and, for closed shapes, start point) -> morphTo.
  function alignMorph() {
    const cxs = canonX[0];
    const cys = canonY[0];
    const closed = Math.hypot(cxs[0] - cxs[MORPH_N - 1], cys[0] - cys[MORPH_N - 1]) < 4;
    let best = Infinity;
    let bestDir = 1;
    let bestShift = 0;
    const shifts = closed ? MORPH_N - 1 : 1;
    for (let dir = 1; dir >= -1; dir -= 2) {
      for (let sh = 0; sh < shifts; sh += closed ? 3 : 1) {
        let e = 0;
        for (let k = 0; k < MORPH_N; k += 3) {
          let j = dir === 1 ? k + sh : MORPH_N - 1 - k + sh;
          if (closed) j = ((j % (MORPH_N - 1)) + (MORPH_N - 1)) % (MORPH_N - 1);
          else j = Math.min(MORPH_N - 1, Math.max(0, j));
          const dx = cxs[j] - morphFrom[2 * k];
          const dy = cys[j] - morphFrom[2 * k + 1];
          e += dx * dx + dy * dy;
        }
        if (e < best) { best = e; bestDir = dir; bestShift = sh; }
      }
    }
    for (let k = 0; k < MORPH_N; k++) {
      let j = bestDir === 1 ? k + bestShift : MORPH_N - 1 - k + bestShift;
      if (closed) j = ((j % (MORPH_N - 1)) + (MORPH_N - 1)) % (MORPH_N - 1);
      else j = Math.min(MORPH_N - 1, Math.max(0, j));
      morphTo[2 * k] = cxs[j];
      morphTo[2 * k + 1] = cys[j];
    }
  }

  function end() {
    if (!drawing) {
      return { runeId: null, score: 0, ok: false, reason: 'short', top3: [], length: 0 };
    }
    drawing = false;
    penDown = false;
    const strokes = buildStrokes();
    const result = recognize(strokes);

    // bounding box of the ink
    let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
    for (let s = 0; s < strokeCount; s++) {
      for (let i = 0; i < inkN[s]; i++) {
        const x = inkX[s][i]; const y = inkY[s][i];
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    const hasInk = minX <= maxX;
    if (hasInk) {
      res.cx = (minX + maxX) / 2;
      res.cy = (minY + maxY) / 2;
      res.size = Math.max(short() * 0.2, Math.max(maxX - minX, maxY - minY));
      res.round = Math.min(maxX - minX, maxY - minY) > 0.5 * Math.max(maxX - minX, maxY - minY);
      res.t = 0;
      res.burst = false;
      res.strokes = strokeCount;
      if (result.ok) {
        res.on = true;
        res.kind = 0;
        res.dur = SNAP_TIME;
        res.pal = paletteFor(result.runeId);
        buildCanon(result.runeId, res.cx, res.cy, res.size);
        res.morph = strokeCount === 1 && canonCount === 1 && resampleInk(morphFrom);
        if (res.morph) alignMorph();
      } else if (result.length > 24) {
        res.on = true;
        res.kind = 1;
        res.dur = FIZZLE_TIME;
        res.pal = palGrey;
        res.morph = false;
        spawnSmoke();
      } else {
        res.on = false;
      }
    } else {
      res.on = false;
    }
    tintAmt = 0;
    bus.emit('gesture:result', result);
    return result;
  }

  function spawnSmoke() {
    let count = 0;
    for (let s = 0; s < strokeCount && count < 44; s++) {
      const n = smoothStroke(s);
      for (let i = 0; i < n && count < 44; i += Math.max(1, Math.floor(n / 28))) {
        spawn(sx[i], sy[i], (Math.random() - 0.5) * 60, -20 - Math.random() * 50, 0.9 + Math.random() * 0.8,
          (34 + Math.random() * 34) * sc(), 2, 1);
        if (Math.random() < 0.4) spawn(sx[i], sy[i], (Math.random() - 0.5) * 90, 20 + Math.random() * 60, 0.5 + Math.random() * 0.4, 6 * sc(), 1, 1);
        count++;
      }
    }
  }

  function burstSnap() {
    const pal = res.pal;
    const cx = res.cx;
    const cy = res.cy;
    spawn(cx, cy, 0, 0, 0.4, Math.min(res.size * 1.5, short() * 0.3), 1, pal.id, res.round ? 0.5 : 0.3);
    for (let s = 0; s < canonCount; s++) {
      for (let k = 0; k < MORPH_N; k += 4) {
        const x = canonX[s][k];
        const y = canonY[s][k];
        const dx = x - cx;
        const dy = y - cy;
        const d = Math.hypot(dx, dy) || 1;
        const v = 30 + Math.random() * 90;
        spawn(x, y, (dx / d) * v * 0.5 + (Math.random() - 0.5) * 50, (dy / d) * v * 0.5 + (Math.random() - 0.5) * 50 - 35,
          0.4 + Math.random() * 0.4, (5 + Math.random() * 7) * sc(), 0, pal.id);
      }
    }
  }

  // ------------------------------------------------------------------ geometry for rendering

  // Catmull-Rom smoothing of raw stroke s into sx/sy/sa (arc length). Returns the point count.
  function smoothStroke(s) {
    const n = inkN[s];
    if (n === 0) return 0;
    const rx = inkX[s];
    const ry = inkY[s];
    // one light low-pass pass (ends fixed) so mouse jitter does not make the ribbon look scratchy
    for (let i = 0; i < n; i++) {
      const a = i > 0 ? i - 1 : 0;
      const b = i < n - 1 ? i + 1 : n - 1;
      fxs[i] = i === 0 || i === n - 1 ? rx[i] : (rx[a] + rx[i] * 2 + rx[b]) * 0.25;
      fys[i] = i === 0 || i === n - 1 ? ry[i] : (ry[a] + ry[i] * 2 + ry[b]) * 0.25;
    }
    const xs = fxs;
    const ys = fys;
    let m = 0;
    sx[0] = xs[0]; sy[0] = ys[0]; sa[0] = 0; m = 1;
    for (let i = 0; i < n - 1; i++) {
      const i0 = i > 0 ? i - 1 : 0;
      const i3 = i + 2 < n ? i + 2 : n - 1;
      const d = Math.hypot(xs[i + 1] - xs[i], ys[i + 1] - ys[i]);
      const steps = Math.max(1, Math.min(4, Math.round(d / 4)));
      for (let k = 1; k <= steps; k++) {
        const t = k / steps;
        const t2 = t * t;
        const t3 = t2 * t;
        const x = 0.5 * ((2 * xs[i]) + (-xs[i0] + xs[i + 1]) * t + (2 * xs[i0] - 5 * xs[i] + 4 * xs[i + 1] - xs[i3]) * t2 + (-xs[i0] + 3 * xs[i] - 3 * xs[i + 1] + xs[i3]) * t3);
        const y = 0.5 * ((2 * ys[i]) + (-ys[i0] + ys[i + 1]) * t + (2 * ys[i0] - 5 * ys[i] + 4 * ys[i + 1] - ys[i3]) * t2 + (-ys[i0] + 3 * ys[i] - 3 * ys[i + 1] + ys[i3]) * t3);
        if (m >= MAX_SM - 1) break;
        sa[m] = sa[m - 1] + Math.hypot(x - sx[m - 1], y - sy[m - 1]);
        sx[m] = x;
        sy[m] = y;
        m++;
      }
    }
    return m;
  }

  // Draw the ribbon currently in sx/sy/sa (n points). taper: px over which the start grows from nothing.
  function drawRibbon(n, baseW, taper, pal, alpha, phase, tail) {
    if (n < 2) return;
    for (let i = 0; i < n; i++) {
      const a = i > 0 ? i - 1 : 0;
      const b = i < n - 1 ? i + 1 : n - 1;
      let dx = sx[b] - sx[a];
      let dy = sy[b] - sy[a];
      const d = Math.hypot(dx, dy) || 1;
      dx /= d; dy /= d;
      nx[i] = -dy;
      ny[i] = dx;
      let w = baseW;
      if (taper > 0) {
        const t = sa[i] / taper;
        w *= t >= 1 ? 1 : 0.12 + 0.88 * easeOutCubic(t);
      }
      if (tail > 0) {
        const t2 = (sa[n - 1] - sa[i]) / tail;
        w *= t2 >= 1 ? 1 : 0.08 + 0.92 * easeOutCubic(t2);
      }
      w *= 1 + 0.1 * Math.sin(sa[i] * 0.09 - phase * 9);
      pw[i] = w * 0.5;
    }
    for (let l = 0; l < LAYERS.length; l++) {
      const L = LAYERS[l];
      ctx.globalAlpha = L[1] * alpha;
      ctx.fillStyle = L[2] === 0 ? pal.outer : L[2] === 1 ? pal.mid : pal.core;
      const m = L[0];
      ctx.beginPath();
      ctx.moveTo(sx[0] + nx[0] * pw[0] * m, sy[0] + ny[0] * pw[0] * m);
      for (let i = 1; i < n; i++) ctx.lineTo(sx[i] + nx[i] * pw[i] * m, sy[i] + ny[i] * pw[i] * m);
      for (let i = n - 1; i >= 0; i--) ctx.lineTo(sx[i] - nx[i] * pw[i] * m, sy[i] - ny[i] * pw[i] * m);
      ctx.closePath();
      ctx.fill();
    }
  }

  function drawOrb(x, y, size, pal, alpha, pulse) {
    const s = size * (1 + 0.12 * Math.sin(pulse));
    ctx.globalAlpha = alpha * 0.55;
    ctx.drawImage(pal.glowOuter, x - s * 1.6, y - s * 1.6, s * 3.2, s * 3.2);
    ctx.globalAlpha = alpha;
    ctx.drawImage(pal.glow, x - s, y - s, s * 2, s * 2);
    ctx.globalAlpha = alpha;
    ctx.drawImage(palNeutral.star, x - s * 0.9, y - s * 0.9, s * 1.8, s * 1.8);
  }

  // ------------------------------------------------------------------ ghost

  function showGhost(runeId, opts) {
    if (disposed || !RUNES[runeId]) { ghost.on = false; return; }
    ghost.on = true;
    ghost.rune = RUNES[runeId];
    ghost.pal = paletteFor(runeId);
    ghost.t = 0;
    ghost.loop = !opts || opts.loop !== false;
    ghost.ending = false;
    ghost.fade = 0;
    show(true);
  }

  function hideGhost() {
    if (ghost.on) ghost.ending = true;
  }

  function drawGhost(dt) {
    if (!ghost.on) return;
    const cycle = GHOST_TRAVEL + GHOST_HOLD;
    ghost.t += dt;
    if (ghost.t >= cycle) {
      if (ghost.loop) ghost.t -= cycle;
      else { ghost.t = cycle - 0.001; ghost.ending = true; }
    }
    ghost.fade = ghost.ending ? Math.max(0, ghost.fade - dt * 4) : Math.min(1, ghost.fade + dt * 5);
    if (ghost.ending && ghost.fade <= 0) { ghost.on = false; return; }
    const size = short() * 0.4;
    const ox = W / 2 - size / 2;
    const oy = H * 0.47 - size / 2;
    const rune = ghost.rune;
    const pal = ghost.pal;
    const f = ghost.fade;

    // faint dashed guide of the whole rune
    ctx.globalAlpha = 0.28 * f;
    ctx.strokeStyle = pal.mid;
    ctx.lineWidth = 2 * sc();
    ctx.setLineDash(dashGuide);
    for (let s = 0; s < rune.strokes.length; s++) {
      const poly = rune.strokes[s];
      ctx.beginPath();
      ctx.moveTo(ox + poly[0][0] * size, oy + poly[0][1] * size);
      for (let i = 1; i < poly.length; i++) ctx.lineTo(ox + poly[i][0] * size, oy + poly[i][1] * size);
      ctx.stroke();
    }
    ctx.setLineDash(noDash);

    const travelling = ghost.t < GHOST_TRAVEL;
    const u = travelling ? easeInOut(ghost.t / GHOST_TRAVEL) * 0.2 + (ghost.t / GHOST_TRAVEL) * 0.8 : 1;
    let tail = 0.32;
    let a = f;
    if (!travelling) {
      const h = (ghost.t - GHOST_TRAVEL) / GHOST_HOLD;
      tail = 0.32 + 0.68 * clamp01(h * 3);
      a = f * (1 - clamp01((h - 0.65) / 0.35));
    }
    runePointAt(rune, u, gpt);
    const headStroke = gpt.stroke;
    const hx = ox + gpt.x * size;
    const hy = oy + gpt.y * size;
    let n = 0;
    for (let k = GHOST_TAIL_N; k >= 0; k--) {
      const tt = Math.max(0, u - tail * (k / GHOST_TAIL_N));
      runePointAt(rune, tt, gpt);
      if (gpt.stroke !== headStroke) continue;
      const x = ox + gpt.x * size;
      const y = oy + gpt.y * size;
      if (n > 0 && Math.abs(x - gx[n - 1]) + Math.abs(y - gy[n - 1]) < 0.4) continue;
      gx[n] = x;
      gy[n] = y;
      ga[n] = n === 0 ? 0 : ga[n - 1] + Math.hypot(x - gx[n - 1], y - gy[n - 1]);
      n++;
    }
    if (n >= 2) {
      for (let i = 0; i < n; i++) { sx[i] = gx[i]; sy[i] = gy[i]; sa[i] = ga[i]; }
      drawRibbon(n, 9 * sc(), Math.max(40, ga[n - 1] * 0.9), pal, a, clock);
    }
    if (travelling || a > 0.3) drawOrb(hx, hy, 16 * sc(), pal, a, clock * 8);
    if (Math.random() < dt * 40 && travelling) {
      spawn(hx, hy, (Math.random() - 0.5) * 40, (Math.random() - 0.6) * 40, 0.5 + Math.random() * 0.4, (6 + Math.random() * 6) * sc(), 0, pal.id);
    }
  }

  // ------------------------------------------------------------------ update / render

  function updateParticles(dt) {
    let alive = 0;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      if (pLife[i] <= 0) continue;
      pAge[i] += dt;
      if (pAge[i] >= pLife[i]) { pLife[i] = 0; continue; }
      alive++;
      const k = pKind[i];
      pX[i] += pVX[i] * dt;
      pY[i] += pVY[i] * dt;
      if (k === 2) { pVX[i] *= 1 - 0.8 * dt; pVY[i] -= 6 * dt; pSize[i] += 28 * dt; } else { pVX[i] *= 1 - 1.4 * dt; pVY[i] += 22 * dt; }
    }
    pAlive = alive;
  }

  function drawParticles() {
    ctx.globalCompositeOperation = 'source-over';
    for (let i = 0; i < MAX_PARTICLES; i++) {
      if (pLife[i] <= 0 || pKind[i] !== 2) continue;
      const t = pAge[i] / pLife[i];
      const s = pSize[i];
      ctx.globalAlpha = (1 - t) * (1 - t) * 0.8;
      ctx.drawImage(smoke, pX[i] - s, pY[i] - s, s * 2, s * 2);
    }
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < MAX_PARTICLES; i++) {
      if (pLife[i] <= 0 || pKind[i] === 2) continue;
      const t = pAge[i] / pLife[i];
      const pal = palettes[pPal[i]] || palNeutral;
      if (pKind[i] === 1) {
        const s = pSize[i];
        ctx.globalAlpha = (1 - t) * (1 - t) * pAmp[i];
        ctx.drawImage(pal.glow, pX[i] - s, pY[i] - s, s * 2, s * 2);
      } else {
        const tw = 0.65 + 0.35 * Math.sin(pAge[i] * 22 + pPhase[i]);
        const s = pSize[i] * tw * (1 - t * 0.5);
        ctx.globalAlpha = 1 - t * t;
        ctx.drawImage(pal.star, pX[i] - s, pY[i] - s, s * 2, s * 2);
      }
    }
  }

  function drawDrawMode(dt) {
    const f = modeFade;
    const cx = W / 2;
    const cy = H / 2;
    const r = short() * 0.3;
    // darkened edges + faint rune circle guide
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = f;
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = '#b9a2ff';
    ctx.lineWidth = 1.6 * sc();
    ctx.globalAlpha = 0.16 * f;
    ctx.setLineDash(dashRing);
    ctx.lineDashOffset = -clock * 18;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, TAU);
    ctx.stroke();
    ctx.globalAlpha = 0.1 * f;
    ctx.setLineDash(dashRing2);
    ctx.lineDashOffset = clock * 24;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 1.12, 0, TAU);
    ctx.stroke();
    ctx.setLineDash(noDash);
    ctx.lineDashOffset = 0;
  }

  function drawInk(alpha, pal, phase) {
    for (let s = 0; s < strokeCount; s++) {
      const n = smoothStroke(s);
      if (n < 2) continue;
      const w = 7 * sc();
      if (tintAmt > 0.03) {
        // spell-coloured halo that grows as the shape is recognised
        drawRibbon(n, w * 1.4, TAPER_PX * sc(), tintPal, alpha * tintAmt * 0.55, phase);
      }
      drawRibbon(n, w, TAPER_PX * sc(), pal, alpha, phase);
    }
  }

  function drawResolve(dt) {
    res.t += dt;
    const t = res.t;
    const k = t / res.dur;
    if (k >= 1) { res.on = false; return; }
    if (res.kind === 0) {
      const pal = res.pal;
      const morphT = clamp01(t / 0.34);
      if (t >= 0.34 && !res.burst) { res.burst = true; burstSnap(); }
      const fade = 1 - clamp01((t - 0.62) / (res.dur - 0.62));
      if (res.morph) {
        const e = easeOutCubic(morphT);
        for (let i = 0; i < MORPH_N; i++) {
          morphCur[2 * i] = morphFrom[2 * i] + (morphTo[2 * i] - morphFrom[2 * i]) * e;
          morphCur[2 * i + 1] = morphFrom[2 * i + 1] + (morphTo[2 * i + 1] - morphFrom[2 * i + 1]) * e;
        }
        let n = 0;
        for (let i = 0; i < MORPH_N; i++) {
          sx[n] = morphCur[2 * i];
          sy[n] = morphCur[2 * i + 1];
          sa[n] = n === 0 ? 0 : sa[n - 1] + Math.hypot(sx[n] - sx[n - 1], sy[n] - sy[n - 1]);
          n++;
        }
        const mw = (4.2 + 1.6 * Math.sin(morphT * Math.PI)) * sc();
        const tl = sa[n - 1] * 0.22;
        drawRibbon(n, mw, tl, palNeutral, fade * (1 - morphT), clock, tl);
        drawRibbon(n, mw, tl, pal, fade * (0.3 + 0.7 * morphT), clock, tl);
        // a bright spark runs along the snapped stroke
        const hi = Math.min(n - 1, Math.floor(morphT * (n - 1)));
        if (fade > 0) drawOrb(sx[hi], sy[hi], 9 * sc(), pal, fade * (1 - morphT * 0.6), clock * 6);
      } else {
        // crossfade: the ink dims while the clean rune is traced in the spell colour
        drawInk(fade * (1 - morphT * 0.8), palNeutral, clock);
        const reveal = clamp01(t / 0.3);
        for (let s = 0; s < canonCount; s++) {
          const cnt = Math.max(2, Math.round(reveal * MORPH_N));
          let n = 0;
          for (let i = 0; i < cnt; i++) {
            sx[n] = canonX[s][i];
            sy[n] = canonY[s][i];
            sa[n] = n === 0 ? 0 : sa[n - 1] + Math.hypot(sx[n] - sx[n - 1], sy[n] - sy[n - 1]);
            n++;
          }
          const tl = sa[n - 1] * 0.22;
          drawRibbon(n, 5 * sc(), tl, pal, fade, clock, tl);
        }
      }
      // expanding ring
      if (t > 0.3 && res.round) {
        const rt = clamp01((t - 0.3) / 0.6);
        ctx.globalAlpha = (1 - rt) * 0.6;
        ctx.strokeStyle = pal.mid;
        ctx.lineWidth = (4 - 3 * rt) * sc();
        ctx.beginPath();
        ctx.arc(res.cx, res.cy, res.size * (0.5 + 0.7 * easeOutCubic(rt)), 0, TAU);
        ctx.stroke();
      }
    } else {
      const fade = 1 - clamp01(t / 0.45);
      if (fade > 0) {
        // crumbling grey ink with a jitter
        for (let s = 0; s < strokeCount; s++) {
          const n = smoothStroke(s);
          const j = t * 14 * sc();
          for (let i = 0; i < n; i++) {
            sx[i] += (Math.random() - 0.5) * j;
            sy[i] += (Math.random() - 0.5) * j + t * 40;
          }
          drawRibbon(n, 6 * sc() * (1 - t), TAPER_PX * sc(), palGrey, fade, clock);
        }
      }
    }
  }

  function update(dt) {
    if (disposed) return;
    if (dt > 0.05) dt = 0.05;
    const busy = drawing || res.on || ghost.on || pAlive > 0 || modeFade > 0.002;
    if (!busy) {
      if (shown) show(false);
      return;
    }
    if (!shown) show(true);
    clock += dt;
    modeFade = drawing ? Math.min(1, modeFade + dt * 7) : Math.max(0, modeFade - dt * 5);

    if (drawing) {
      // sparkle trickle from the pen tip, and spell-coloured halo from the live recognition
      if (penDown && inkLen > 0 && Math.random() < dt * 70) {
        spawn(tipX + (Math.random() - 0.5) * 6, tipY + (Math.random() - 0.5) * 6, (Math.random() - 0.5) * 60, (Math.random() - 0.8) * 50,
          0.5 + Math.random() * 0.6, (6 + Math.random() * 8) * sc(), 0, 0);
      }
      if (inkLen > 40) {
        const pk = livePeek();
        if (pk && pk.top3.length && pk.top3[0].score > 0.55) {
          tintPal = paletteFor(pk.top3[0].runeId);
          tintTarget = clamp01((pk.top3[0].score - 0.55) / 0.3);
        } else {
          tintTarget = 0;
        }
      }
      tintAmt += (tintTarget - tintAmt) * Math.min(1, dt * 6);
    }
    updateParticles(dt);

    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, W, H);
    if (modeFade > 0.002) drawDrawMode(dt);
    ctx.globalCompositeOperation = 'lighter';
    drawGhost(dt);
    if (drawing) {
      drawInk(Math.min(1, modeFade * 1.3), palNeutral, clock);
    } else if (res.on) {
      drawResolve(dt);
    }
    drawParticles();
    if (drawing && strokeCount > 0 && inkN[strokeCount - 1] > 0) {
      ctx.globalCompositeOperation = 'lighter';
      drawOrb(tipX, tipY, 15 * sc(), penDown ? palNeutral : palGrey, modeFade, clock * 10);
    } else if (drawing) {
      // idle cursor so the player sees where the ink will start
      ctx.globalCompositeOperation = 'lighter';
      drawOrb(tipX, tipY, 10 * sc(), palNeutral, 0.5 * modeFade, clock * 6);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    window.removeEventListener('resize', resize);
    window.removeEventListener('orientationchange', resize);
    if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
  }

  return {
    begin,
    addPoint,
    penUp,
    end,
    cancel,
    update,
    recognize,
    showGhost,
    hideGhost,
    livePeek,
    resize,
    dispose,
    get active() { return drawing; },
    get hasInk() { return inkLen > 0; },
    get strokeCount() { return strokeCount; },
    get inkLength() { return inkLen; },
    get idleTime() { return clock - lastMoveT; },
    setCursor(x, y) { tipX = x; tipY = y; },
    get cursorX() { return tipX; },
    get cursorY() { return tipY; },
  };
}
