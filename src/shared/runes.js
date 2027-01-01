// Canonical rune shapes: the single source of truth for how each rune LOOKS.
// Used by the Grimoire / hotbar diagrams (UI), the tutorial ghost trail, bots' "drawing" telegraph and as the
// base templates for the recognizer (GESTURE agent adds sloppy/rotated/reversed variants on top).
// Coordinates: unit box, x right 0..1, y DOWN 0..1 (screen space). `strokes` is an array of polylines;
// almost all runes are a single stroke so they can be drawn in one motion while holding Cast.

const TAU = Math.PI * 2;

function arc(cx, cy, r, a0, a1, n, rEnd) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const a = a0 + (a1 - a0) * t;
    const rr = rEnd === undefined ? r : r + (rEnd - r) * t;
    pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
  }
  return pts;
}

function star5() {
  // Pentagram drawn in one stroke: every second vertex of a regular pentagon, starting at the top.
  const pts = [];
  for (let i = 0; i <= 5; i++) {
    const a = -Math.PI / 2 + ((i * 2) % 5) * (TAU / 5);
    pts.push([0.5 + Math.cos(a) * 0.48, 0.53 + Math.sin(a) * 0.48]);
  }
  return pts;
}

function sCurve() {
  // A flowing "S" / gust of wind: two opposing arcs.
  // Equal radii with centres exactly 2r apart, so the two arcs join smoothly at (0.5, 0.5).
  const top = arc(0.5, 0.27, 0.23, -0.15 * Math.PI, -1.5 * Math.PI, 14);
  const bottom = arc(0.5, 0.73, 0.23, -0.5 * Math.PI, 0.85 * Math.PI, 14);
  return top.concat(bottom.slice(1));
}

export const RUNES = {
  circle: { id: 'circle', name: 'Circle', strokes: [arc(0.5, 0.5, 0.45, -Math.PI / 2, -Math.PI / 2 + TAU, 32)] },
  // The plus may be drawn as two strokes (touch) or one continuous stroke that retraces through the centre.
  plus: { id: 'plus', name: 'Cross', strokes: [[[0.5, 0.05], [0.5, 0.95]], [[0.05, 0.5], [0.95, 0.5]]] },
  line: { id: 'line', name: 'Horizon', strokes: [[[0.04, 0.5], [0.96, 0.5]]] },
  zigzag: { id: 'zigzag', name: 'Zigzag', strokes: [[[0.03, 0.72], [0.22, 0.28], [0.41, 0.72], [0.6, 0.28], [0.79, 0.72], [0.97, 0.28]]] },
  bolt: { id: 'bolt', name: 'Bolt', strokes: [[[0.15, 0.08], [0.85, 0.08], [0.15, 0.92], [0.85, 0.92]]] },
  // Arrow pointing up: shaft bottom -> top, then the two barbs (retracing the tip) in one motion.
  arrow: { id: 'arrow', name: 'Arrow', strokes: [[[0.5, 0.97], [0.5, 0.05], [0.2, 0.38], [0.5, 0.05], [0.8, 0.38]]] },
  triangle: { id: 'triangle', name: 'Triangle', strokes: [[[0.5, 0.06], [0.95, 0.9], [0.05, 0.9], [0.5, 0.06]]] },
  // Spiral: 2.25 turns winding inward.
  spiral: { id: 'spiral', name: 'Spiral', strokes: [arc(0.5, 0.5, 0.47, 0, TAU * 2.25, 60, 0.05)] },
  star: { id: 'star', name: 'Star', strokes: [star5()] },
  swirl: { id: 'swirl', name: 'Gust', strokes: [sCurve()] },
  vee: { id: 'vee', name: 'Vee', strokes: [[[0.08, 0.1], [0.5, 0.92], [0.92, 0.1]]] },
};

export const RUNE_IDS = Object.keys(RUNES);

/** Total polyline length of a rune (unit-box units). */
export function runeLength(rune) {
  let len = 0;
  for (const s of rune.strokes) {
    for (let i = 1; i < s.length; i++) len += Math.hypot(s[i][0] - s[i - 1][0], s[i][1] - s[i - 1][1]);
  }
  return len;
}

/**
 * Point on the rune at t in [0,1] along its total length (strokes in order).
 * Writes into `out` ({x, y, stroke}) and returns it. Handy for ghost trails and animated diagrams.
 */
export function runePointAt(rune, t, out) {
  const o = out || { x: 0, y: 0, stroke: 0 };
  const total = runeLength(rune);
  let target = Math.min(1, Math.max(0, t)) * total;
  for (let si = 0; si < rune.strokes.length; si++) {
    const s = rune.strokes[si];
    for (let i = 1; i < s.length; i++) {
      const seg = Math.hypot(s[i][0] - s[i - 1][0], s[i][1] - s[i - 1][1]);
      if (target <= seg || (si === rune.strokes.length - 1 && i === s.length - 1)) {
        const k = seg > 0 ? Math.min(1, target / seg) : 0;
        o.x = s[i - 1][0] + (s[i][0] - s[i - 1][0]) * k;
        o.y = s[i - 1][1] + (s[i][1] - s[i - 1][1]) * k;
        o.stroke = si;
        return o;
      }
      target -= seg;
    }
  }
  return o;
}

/** SVG path string ("M.. L..") for a rune scaled to `size` px with `pad` px padding. */
export function runeSvgPath(rune, size, pad) {
  const p = pad || 0;
  const k = size - p * 2;
  let d = '';
  for (const s of rune.strokes) {
    for (let i = 0; i < s.length; i++) {
      d += (i === 0 ? 'M' : 'L') + (p + s[i][0] * k).toFixed(1) + ' ' + (p + s[i][1] * k).toFixed(1) + ' ';
    }
  }
  return d.trim();
}
