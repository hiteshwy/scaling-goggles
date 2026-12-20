// Synthesized SFX preset table. Each preset builds a short patch on a Voice (see synth.js).
// def(name, { gap: min retrigger seconds, rev: reverb send, vol: base gain }, (v, o) => patch)
import { midi as M } from './synth.js';

const R = Math.random;
export const PRESETS = {};
function def(name, opt, fn) {
  PRESETS[name] = { gap: opt.gap === undefined ? 0.05 : opt.gap, rev: opt.rev === undefined ? 0.2 : opt.rev, vol: opt.vol === undefined ? 1 : opt.vol, fn };
}

/** Bell: sine + inharmonic FM shimmer. */
function bell(v, m, t, d, g) {
  v.fm({ f: M(m), ratio: 3.01, idx: 1.6, idx2: 0.05, t, d, a: 0.003, g });
  v.tone({ f: M(m + 12), t, d: d * 0.5, a: 0.003, g: g * 0.25 });
}

// ---- Fire ----
def('fireCast', { rev: 0.25, gap: 0.04, vol: 0.9 }, (v) => {
  v.noise({ kind: 'pink', ft: 'bandpass', f: 260, f2: 2600, q: 1.1, a: 0.14, d: 0.55, g: 0.55 });
  v.noise({ kind: 'brown', ft: 'lowpass', f: 900, f2: 200, a: 0.02, d: 0.45, g: 0.5 });
  v.tone({ type: 'sawtooth', f: 210, f2: 70, d: 0.4, g: 0.12, lp: 1200, shape: 'soft' });
  v.crackle({ t: 0.08, d: 0.45, f: 3500, g: 0.35, gap: 0.03 });
});
def('fireLoop', { rev: 0.15, gap: 0.12, vol: 0.45 }, (v) => {
  v.noise({ kind: 'brown', ft: 'lowpass', f: 700, f2: 350, a: 0.08, d: 0.6, g: 0.5 });
  v.noise({ kind: 'pink', ft: 'bandpass', f: 1400, q: 0.8, a: 0.1, d: 0.6, g: 0.18, trem: [17, 0.5] });
  v.crackle({ d: 0.55, f: 4200, g: 0.28, gap: 0.035, grow: 0.5 });
});
def('fireImpact', { rev: 0.4, gap: 0.05, vol: 1 }, (v) => {
  v.tone({ f: 95, f2: 36, d: 0.65, a: 0.002, g: 0.95, shape: 'soft' });
  v.noise({ kind: 'brown', ft: 'lowpass', f: 1400, f2: 180, a: 0.002, d: 0.75, g: 0.8, shape: 'soft' });
  v.noise({ kind: 'white', ft: 'bandpass', f: 1800, f2: 300, q: 0.8, a: 0.002, d: 0.3, g: 0.5 });
  v.crackle({ t: 0.05, d: 0.7, f: 3200, g: 0.4, gap: 0.025 });
});
def('burnTick', { rev: 0.05, gap: 0.3, vol: 0.5 }, (v) => {
  v.crackle({ d: 0.18, f: 3800, g: 0.5, gap: 0.03, grow: 0.5 });
});

// ---- Heal ----
def('healCast', { rev: 0.55, gap: 0.2, vol: 0.85 }, (v) => {
  const notes = [72, 76, 79, 83, 88];
  for (let i = 0; i < notes.length; i++) {
    v.tone({ type: 'triangle', f: M(notes[i]), t: i * 0.075, d: 0.95, a: 0.004, g: 0.16 });
    v.tone({ f: M(notes[i] + 12), t: i * 0.075, d: 0.5, a: 0.004, g: 0.05 });
  }
  v.noise({ kind: 'white', ft: 'highpass', f: 6500, a: 0.3, d: 0.7, g: 0.05 });
});
def('healTick', { rev: 0.4, gap: 0.3, vol: 0.5 }, (v) => {
  v.tone({ type: 'triangle', f: M(84), d: 0.4, g: 0.14 });
  v.tone({ f: M(91), t: 0.07, d: 0.4, g: 0.1 });
});

// ---- Shield ----
def('shieldCast', { rev: 0.5, gap: 0.2, vol: 0.8 }, (v) => {
  v.fm({ f: 330, f2: 660, ratio: 3.5, idx: 0.5, idx2: 3, a: 0.35, d: 0.85, g: 0.2 });
  v.tone({ f: 332, f2: 664, det: 9, a: 0.35, d: 0.85, g: 0.1 });
  v.noise({ kind: 'white', ft: 'highpass', f: 6000, a: 0.45, d: 0.8, g: 0.07 });
  bell(v, 91, 0.62, 0.8, 0.12);
});
def('shieldHit', { rev: 0.45, gap: 0.06, vol: 0.9 }, (v) => {
  v.fm({ f: 880, ratio: 2.76, idx: 3, idx2: 0.05, d: 0.6, a: 0.002, g: 0.3 });
  v.tone({ f: 140, f2: 65, d: 0.18, g: 0.55, shape: 'soft' });
  v.noise({ kind: 'white', ft: 'bandpass', f: 2600, q: 2, d: 0.07, g: 0.3 });
});

// ---- Ice ----
def('iceCast', { rev: 0.45, gap: 0.2, vol: 0.85 }, (v) => {
  for (let i = 0; i < 3; i++) v.noise({ kind: 'white', ft: 'highpass', f: 4000, t: i * (0.03 + R() * 0.03), d: 0.05, a: 0.001, g: 0.45 });
  v.tone({ f: 1200, f2: 3200, d: 0.35, a: 0.02, g: 0.08 });
  for (let i = 0; i < 5; i++) v.tone({ type: 'triangle', f: M(96 + Math.floor(R() * 12)), t: 0.12 + i * 0.06 + R() * 0.03, d: 0.35, a: 0.002, g: 0.07 });
  v.tone({ f: 160, f2: 70, d: 0.25, g: 0.4 });
});
def('iceShatter', { rev: 0.5, gap: 0.05, vol: 0.9 }, (v) => {
  v.noise({ kind: 'white', ft: 'highpass', f: 3000, a: 0.001, d: 0.35, g: 0.5 });
  for (let i = 0; i < 12; i++) v.tone({ f: 2500 + R() * 4500, t: R() * 0.25, d: 0.12 + R() * 0.1, a: 0.001, g: 0.07 });
  v.tone({ f: 120, f2: 50, d: 0.3, g: 0.6, shape: 'soft' });
});

// ---- Lightning ----
function thunder(v, big) {
  const k = big ? 1 : 0.8;
  v.noise({ kind: 'white', ft: 'highpass', f: 800, a: 0.001, d: 0.09, g: 0.95 * k, shape: 'hard' });
  v.tone({ type: 'sawtooth', f: 2400, f2: 55, d: 0.14, a: 0.001, g: 0.35 * k, shape: 'fold' });
  v.fm({ f: 500, f2: 90, ratio: 1.41, idx: 6, idx2: 1, d: 0.25, a: 0.001, g: 0.2 * k });
  v.noise({ kind: 'brown', ft: 'lowpass', f: 700, f2: 90, a: 0.06, d: big ? 1.9 : 1.4, g: 0.7 * k, trem: [9, 0.35] });
  if (big) v.tone({ f: 70, f2: 28, d: 0.9, a: 0.01, g: 0.7, shape: 'soft' });
}
def('boltCast', { rev: 0.55, gap: 0.1, vol: 0.9 }, (v) => thunder(v, false));
def('boltImpact', { rev: 0.6, gap: 0.08, vol: 1 }, (v) => thunder(v, true));

// ---- Blink ----
def('blinkCast', { rev: 0.3, gap: 0.1, vol: 0.8 }, (v) => {
  v.noise({ kind: 'pink', ft: 'bandpass', f: 300, f2: 5200, q: 2.5, a: 0.2, d: 0.24, g: 0.5 });
  v.tone({ f: 200, f2: 1800, a: 0.2, d: 0.24, g: 0.14 });
});
def('blinkArrive', { rev: 0.35, gap: 0.1, vol: 0.85 }, (v) => {
  v.tone({ f: 520, f2: 110, d: 0.14, a: 0.001, g: 0.5, shape: 'soft' });
  v.noise({ kind: 'white', ft: 'bandpass', f: 2200, q: 1.5, d: 0.06, a: 0.001, g: 0.4 });
  v.tone({ f: M(88), t: 0.02, d: 0.4, g: 0.1 });
});

// ---- Meteor ----
def('meteorCast', { rev: 0.7, gap: 0.3, vol: 0.9 }, (v) => {
  v.tone({ type: 'sawtooth', f: 55, a: 0.6, d: 1.9, r: 0.8, g: 0.2, lp: 300, lp2: 900, q: 3, shape: 'soft' });
  v.tone({ type: 'sawtooth', f: 82.4, det: 8, a: 0.7, d: 1.9, r: 0.8, g: 0.14, lp: 300, lp2: 1000, q: 3 });
  v.fm({ f: 110, f2: 104, ratio: 1.5, idx: 1, idx2: 3, a: 0.7, d: 1.9, g: 0.12 });
  v.tone({ f: 45, f2: 40, a: 0.4, d: 1.9, g: 0.5 });
});
def('meteorFall', { rev: 0.5, gap: 0.2, vol: 0.85 }, (v, o) => {
  const d = Math.max(0.5, o.dur || 1.4);
  v.tone({ f: 2600, f2: 320, a: d * 0.85, d, g: 0.16 });
  v.noise({ kind: 'pink', ft: 'bandpass', f: 3500, f2: 380, q: 2, a: d * 0.85, d, g: 0.5 });
  v.noise({ kind: 'brown', ft: 'lowpass', f: 300, a: d * 0.9, d, g: 0.5 });
});
def('meteorImpact', { rev: 0.8, gap: 0.2, vol: 1.1 }, (v) => {
  v.echo(0.23, 0.35, 0.3);
  v.tone({ f: 72, f2: 22, d: 2.4, a: 0.003, g: 1, shape: 'soft' });
  v.noise({ kind: 'brown', ft: 'lowpass', f: 2600, f2: 70, a: 0.003, d: 3.2, g: 1 });
  v.noise({ kind: 'white', ft: 'bandpass', f: 900, f2: 140, q: 0.7, a: 0.002, d: 0.9, g: 0.7 });
  v.tone({ type: 'sawtooth', f: 130, f2: 30, d: 0.9, a: 0.002, g: 0.4, lp: 900, shape: 'hard' });
  v.crackle({ t: 0.1, d: 2.2, f: 2400, g: 0.45, gap: 0.03, grow: 3 });
});

// ---- Life drain ----
def('drainCast', { rev: 0.4, gap: 0.2, vol: 0.8 }, (v) => {
  v.noise({ kind: 'pink', ft: 'bandpass', f: 400, f2: 1500, q: 3, a: 0.3, d: 0.5, g: 0.4, trem: [14, 0.4] });
  v.tone({ type: 'sawtooth', f: 300, f2: 120, d: 0.5, a: 0.05, g: 0.14, lp: 900, vib: [11, 60] });
  v.tone({ f: 80, f2: 55, d: 0.5, g: 0.4 });
});
def('drainLoop', { rev: 0.3, gap: 0.2, vol: 0.55 }, (v, o) => {
  const d = Math.max(0.5, o.dur || 2);
  v.tone({ type: 'sawtooth', f: 82, d, a: 0.15, r: 0.2, g: 0.16, lp: 520, q: 2, trem: [5.5, 0.6], vib: [0.8, 40] });
  v.noise({ kind: 'pink', ft: 'bandpass', f: 700, f2: 520, q: 4, d, a: 0.2, r: 0.2, g: 0.28, trem: [5.5, 0.7] });
  v.fm({ f: 164, ratio: 1.5, idx: 1.2, idx2: 1.2, d, a: 0.2, r: 0.2, g: 0.07, trem: [5.5, 0.5] });
});
def('drainEnd', { rev: 0.4, gap: 0.2, vol: 0.8 }, (v) => {
  v.tone({ f: 420, f2: 70, d: 0.55, a: 0.005, g: 0.3, shape: 'soft' });
  v.noise({ kind: 'pink', ft: 'lowpass', f: 1600, f2: 200, d: 0.4, g: 0.35 });
});

// ---- Poison nova ----
function bubble(v, t, base, g) {
  v.tone({ f: base, f2: base * (1.7 + R() * 0.6), t, d: 0.08 + R() * 0.05, a: 0.004, g });
}
def('novaCast', { rev: 0.45, gap: 0.2, vol: 0.85 }, (v) => {
  v.tone({ f: 100, f2: 38, d: 0.45, g: 0.7, shape: 'soft' });
  v.noise({ kind: 'pink', ft: 'bandpass', f: 600, f2: 200, q: 1.2, d: 0.35, g: 0.4 });
  for (let i = 0; i < 11; i++) bubble(v, 0.02 + i * 0.04 + R() * 0.03, 180 + R() * 500, 0.14);
});
def('poisonTick', { rev: 0.25, gap: 0.2, vol: 0.5 }, (v) => {
  bubble(v, 0, 260 + R() * 160, 0.18);
  if (R() < 0.6) bubble(v, 0.09, 330 + R() * 200, 0.12);
});

// ---- Wind ----
def('windCast', { rev: 0.4, gap: 0.2, vol: 0.9 }, (v) => {
  v.noise({ kind: 'pink', ft: 'bandpass', f: 500, fmid: 1900, f2: 600, q: 1.4, a: 0.2, d: 0.8, g: 0.6 });
  v.noise({ kind: 'white', ft: 'highpass', f: 3500, a: 0.25, d: 0.6, g: 0.1 });
  v.tone({ f: 90, f2: 60, a: 0.15, d: 0.6, g: 0.3 });
});
def('windHit', { rev: 0.3, gap: 0.08, vol: 0.9 }, (v) => {
  v.tone({ f: 130, f2: 55, d: 0.25, g: 0.6, shape: 'soft' });
  v.noise({ kind: 'pink', ft: 'bandpass', f: 800, f2: 300, q: 1, a: 0.01, d: 0.35, g: 0.5 });
});

// ---- Mirror ----
def('mirrorCast', { rev: 0.6, gap: 0.2, vol: 0.8 }, (v) => {
  v.echo(0.16, 0.4, 0.35);
  const ch = [84, 88, 91, 96];
  for (let i = 0; i < ch.length; i++) bell(v, ch[i], i * 0.05, 1.2, 0.13);
  v.noise({ kind: 'white', ft: 'highpass', f: 7000, a: 0.1, d: 0.6, g: 0.05 });
});
def('mirrorReflect', { rev: 0.5, gap: 0.06, vol: 0.9 }, (v) => {
  v.tone({ f: 3000, f2: 1500, d: 0.22, a: 0.001, g: 0.2 });
  v.fm({ f: 1800, ratio: 2.2, idx: 2.5, idx2: 0.1, d: 0.35, a: 0.001, g: 0.16 });
  v.tone({ f: 2100, f2: 3600, t: 0.07, d: 0.25, a: 0.001, g: 0.14 });
  v.noise({ kind: 'white', ft: 'highpass', f: 5000, d: 0.03, a: 0.001, g: 0.3 });
});

// ---- Feedback / state ----
def('fizzle', { rev: 0.25, gap: 0.15, vol: 0.85 }, (v) => {
  v.tone({ type: 'sawtooth', f: 320, f2: 70, d: 0.5, a: 0.01, g: 0.16, lp: 1200, trem: [28, 0.55] });
  for (let i = 0; i < 4; i++) v.noise({ kind: 'pink', ft: 'lowpass', f: 1400 - i * 250, t: i * 0.09, d: 0.07, a: 0.005, g: 0.25 });
});
def('runeOk', { rev: 0.4, gap: 0.1, vol: 0.7 }, (v) => {
  v.tone({ type: 'triangle', f: M(79), d: 0.5, a: 0.004, g: 0.14 });
  v.tone({ type: 'triangle', f: M(84), t: 0.07, d: 0.55, a: 0.004, g: 0.12 });
});
function brass(v, m, t, d, g, lp) {
  v.tone({ type: 'sawtooth', f: M(m), det: -6, t, d, a: 0.03, r: d * 0.5, g, lp: lp || 2200, q: 1.2 });
  v.tone({ type: 'sawtooth', f: M(m), det: 6, t, d, a: 0.03, r: d * 0.5, g, lp: lp || 2200, q: 1.2 });
}
function timpani(v, t, g) {
  v.tone({ f: 150, f2: 55, t, d: 0.55, a: 0.002, g, shape: 'soft' });
  v.noise({ kind: 'pink', ft: 'lowpass', f: 600, t, d: 0.12, a: 0.001, g: g * 0.5 });
}
def('discovery', { rev: 0.65, gap: 0.5, vol: 0.9 }, (v) => {
  const up = [62, 66, 69, 74];
  for (let i = 0; i < up.length; i++) { brass(v, up[i], i * 0.12, 0.45, 0.06); bell(v, up[i] + 24, i * 0.12, 0.8, 0.07); }
  const ch = [74, 78, 81, 86];
  for (let i = 0; i < ch.length; i++) { brass(v, ch[i], 0.52, 0.98, 0.055, 2800); bell(v, ch[i] + 12, 0.52 + i * 0.03, 1, 0.06); }
  timpani(v, 0, 0.5);
  timpani(v, 0.5, 0.6);
  v.noise({ kind: 'white', ft: 'highpass', f: 7000, t: 0.5, a: 0.4, d: 1, g: 0.08 });
});
def('heartbeat', { rev: 0.1, gap: 0.3, vol: 0.9 }, (v) => {
  v.tone({ f: 62, f2: 38, d: 0.16, a: 0.004, g: 0.9, shape: 'soft' });
  v.tone({ f: 52, f2: 34, t: 0.17, d: 0.14, a: 0.004, g: 0.65, shape: 'soft' });
  v.noise({ kind: 'brown', ft: 'lowpass', f: 300, d: 0.1, g: 0.3 });
});
def('countdown', { rev: 0.25, gap: 0.2, vol: 0.8 }, (v, o) => {
  v.tone({ type: 'triangle', f: 880, d: 0.18, a: 0.003, g: 0.3 });
  v.noise({ kind: 'white', ft: 'highpass', f: 5000, d: 0.02, a: 0.001, g: 0.15 });
  if ((o.pitch || 1) > 1.3) { v.tone({ type: 'triangle', f: 880 * 1.5, t: 0.04, d: 0.5, g: 0.18 }); v.tone({ f: 440, d: 0.5, g: 0.2 }); }
});
def('roundWin', { rev: 0.55, gap: 0.5, vol: 0.9 }, (v) => {
  const n = [67, 71, 74, 79];
  for (let i = 0; i < n.length; i++) { bell(v, n[i] + 12, i * 0.1, 1, 0.12); brass(v, n[i], i * 0.1, 0.55, 0.04); }
  timpani(v, 0, 0.35);
});
def('roundLose', { rev: 0.5, gap: 0.5, vol: 0.85 }, (v) => {
  const n = [67, 63, 58];
  for (let i = 0; i < n.length; i++) v.tone({ type: 'sawtooth', f: M(n[i]), t: i * 0.22, d: 0.7, a: 0.03, g: 0.08, lp: 900, lp2: 300 });
  v.tone({ f: 70, f2: 35, d: 0.9, g: 0.4 });
});
def('victory', { rev: 0.7, gap: 1, vol: 1 }, (v) => {
  const seq = [62, 69, 74, 78, 81, 86];
  for (let i = 0; i < seq.length; i++) { brass(v, seq[i], i * 0.14, 0.5, 0.06); bell(v, seq[i] + 12, i * 0.14, 1.1, 0.06); }
  const ch = [62, 66, 69, 74, 78];
  for (let i = 0; i < ch.length; i++) { brass(v, ch[i] + 12, 0.9, 1.6, 0.05, 3000); bell(v, ch[i] + 24, 0.9 + i * 0.05, 1.4, 0.05); }
  timpani(v, 0, 0.6); timpani(v, 0.45, 0.5); timpani(v, 0.9, 0.7);
  v.noise({ kind: 'white', ft: 'highpass', f: 6500, t: 0.9, a: 0.5, d: 1.5, g: 0.08 });
});
def('defeat', { rev: 0.7, gap: 1, vol: 0.95 }, (v) => {
  const n = [62, 58, 55, 50];
  for (let i = 0; i < n.length; i++) v.tone({ type: 'sawtooth', f: M(n[i]), t: i * 0.55, d: 1.1, a: 0.05, g: 0.09, lp: 1000, lp2: 250, shape: 'soft' });
  v.tone({ f: 90, f2: 28, d: 2.4, a: 0.05, g: 0.5 });
  v.noise({ kind: 'brown', ft: 'lowpass', f: 400, f2: 80, d: 2.2, a: 0.3, g: 0.4 });
});
def('hitMarker', { rev: 0.05, gap: 0.03, vol: 0.7 }, (v) => {
  v.noise({ kind: 'white', ft: 'highpass', f: 4000, d: 0.02, a: 0.001, g: 0.3 });
  v.tone({ f: 1800, f2: 1500, d: 0.04, a: 0.001, g: 0.2 });
});
def('killConfirm', { rev: 0.2, gap: 0.2, vol: 0.85 }, (v) => {
  v.tone({ type: 'triangle', f: 1200, d: 0.09, a: 0.002, g: 0.25 });
  v.tone({ type: 'triangle', f: 1800, t: 0.07, d: 0.18, a: 0.002, g: 0.25 });
  v.tone({ f: 110, f2: 55, d: 0.2, g: 0.5, shape: 'soft' });
});
def('hurt', { rev: 0.1, gap: 0.08, vol: 0.9 }, (v) => {
  v.tone({ f: 125, f2: 52, d: 0.22, a: 0.002, g: 0.75, shape: 'soft' });
  v.noise({ kind: 'brown', ft: 'lowpass', f: 600, f2: 200, d: 0.16, a: 0.002, g: 0.5 });
});
def('death', { rev: 0.5, gap: 0.3, vol: 1 }, (v) => {
  v.tone({ type: 'sawtooth', f: 520, f2: 85, d: 1.2, a: 0.02, g: 0.16, lp: 1600, lp2: 220, vib: [6, 50] });
  v.tone({ f: 80, f2: 28, d: 0.7, a: 0.002, g: 0.8, shape: 'soft' });
  v.noise({ kind: 'brown', ft: 'lowpass', f: 900, f2: 120, d: 0.9, g: 0.45 });
});
def('respawn', { rev: 0.55, gap: 0.3, vol: 0.8 }, (v) => {
  const n = [72, 76, 79, 84];
  for (let i = 0; i < n.length; i++) v.tone({ type: 'triangle', f: M(n[i]), t: i * 0.08, d: 0.7, a: 0.01, g: 0.12 });
  v.noise({ kind: 'pink', ft: 'bandpass', f: 400, f2: 4000, q: 1.5, a: 0.3, d: 0.4, g: 0.2 });
});

// ---- UI ----
def('uiClick', { rev: 0.1, gap: 0.03, vol: 0.7 }, (v) => {
  v.tone({ type: 'triangle', f: 700, f2: 440, d: 0.07, a: 0.002, g: 0.25 });
  v.noise({ kind: 'white', ft: 'highpass', f: 3500, d: 0.015, a: 0.001, g: 0.15 });
});
def('uiHover', { rev: 0.1, gap: 0.04, vol: 0.5 }, (v) => {
  v.tone({ f: 1250, d: 0.05, a: 0.003, g: 0.08 });
});
def('uiOpen', { rev: 0.3, gap: 0.08, vol: 0.7 }, (v) => {
  v.tone({ type: 'triangle', f: M(72), d: 0.2, a: 0.01, g: 0.16 });
  v.tone({ type: 'triangle', f: M(79), t: 0.07, d: 0.3, a: 0.01, g: 0.16 });
});
def('uiClose', { rev: 0.3, gap: 0.08, vol: 0.7 }, (v) => {
  v.tone({ type: 'triangle', f: M(79), d: 0.18, a: 0.01, g: 0.14 });
  v.tone({ type: 'triangle', f: M(72), t: 0.07, d: 0.28, a: 0.01, g: 0.14 });
});
def('uiError', { rev: 0.1, gap: 0.15, vol: 0.7 }, (v) => {
  v.tone({ type: 'sawtooth', f: 150, d: 0.12, a: 0.004, g: 0.16, lp: 700 });
  v.tone({ type: 'sawtooth', f: 120, t: 0.13, d: 0.18, a: 0.004, g: 0.16, lp: 600 });
});

// Fallback for unknown names: soft blip derived from a hash of the name so new spells never crash.
const fallbacks = new Map();
export function presetFor(name) {
  const p = PRESETS[name];
  if (p) return p;
  let f = fallbacks.get(name);
  if (f) return f;
  let h = 2166136261;
  const s = String(name);
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  const base = 300 + ((h >>> 0) % 600);
  f = { gap: 0.06, rev: 0.25, vol: 0.6, fn: (v) => { v.tone({ type: 'triangle', f: base, f2: base * 1.5, d: 0.18, a: 0.004, g: 0.2 }); } };
  fallbacks.set(name, f);
  return f;
}
