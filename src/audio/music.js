// Generative layered score in D dorian/minor, scheduled with a lookahead from update(dt).
// Layers: pad (always) / kalimba pluck / bass + taiko / strings + shimmer arps. Intensity crossfades them.
import { midi as M } from './synth.js';

const BPM = 72;
const STEP = 60 / BPM / 2;          // eighth note
const BAR = STEP * 8;
const LOOKAHEAD = 0.5;

// [root midi, chord intervals]; two 4-bar progressions alternate every loop.
const PROGS = [
  [[50, [0, 3, 7, 10]], [46, [0, 4, 7, 11]], [53, [0, 4, 7, 11]], [48, [0, 4, 7, 11]]],
  [[50, [0, 3, 7, 10]], [43, [0, 4, 7, 14]], [45, [0, 3, 7, 10]], [48, [0, 4, 7, 11]]],
];
const PLUCK_PATTERNS = [
  [0, -1, 2, -1, 1, -1, 3, 2],
  [0, -1, -1, 2, -1, 1, -1, -1],
  [3, -1, 2, -1, 1, -1, 0, -1],
  [0, 1, 2, -1, 3, -1, 2, -1],
  [4, -1, 3, 2, -1, 1, -1, 2],
];
const BASS_PATTERN = [1, 0, 0.6, 0.6, 0.8, 0, 0.6, 0];
const STAB_PATTERN = [1, 0, 0.7, 0.8, 0, 0.7, 0.8, 0];

const smooth = (a, b, x) => { const t = x <= a ? 0 : x >= b ? 1 : (x - a) / (b - a); return t * t * (3 - 2 * t); };

function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Music {
  constructor(engine) {
    this.e = engine;
    this.state = 'off';
    this.target = 0;
    this.level = 0;                 // smoothed combat intensity
    this.built = false;
    this.step = 0;
    this.next = 0;
    this.plan = new Int8Array(8);
    this.rng = mulberry(1);
    this.lv = new Float64Array(4);  // smoothed layer levels (pad, pluck, bass, stab)
    this.set = new Float64Array(4).fill(-1);
    this.menuMix = 0;
    this._menuSet = -1;
  }

  setState(s) {
    if (s !== 'menu' && s !== 'game') s = 'off';
    if (s !== this.state && this.state === 'off') this.next = 0;
    this.state = s;
  }

  setIntensity(v) { this.target = v < 0 ? 0 : v > 1 ? 1 : v; }

  _build() {
    const e = this.e, c = e.ctx;
    const layer = (max, send) => {
      const g = c.createGain();
      g.gain.value = 0;
      g.connect(e.musicBus);
      const s = c.createGain();
      s.gain.value = send;
      g.connect(s);
      s.connect(e.musicSend);
      return g;
    };
    this.layers = [layer(1, 0.7), layer(1, 0.6), layer(1, 0.3), layer(1, 0.45)];
    this.padFilter = c.createBiquadFilter();
    this.padFilter.type = 'lowpass';
    this.padFilter.Q.value = 0.8;
    this.padFilter.frequency.value = 1000;
    this.padFilter.connect(this.layers[0]);
    this.lfo = c.createOscillator();
    this.lfo.frequency.value = 0.07;
    this.lfoGain = c.createGain();
    this.lfoGain.gain.value = 380;
    this.lfo.connect(this.lfoGain);
    this.lfoGain.connect(this.padFilter.frequency);
    this.lfo.start();
    this.built = true;
  }

  update(dt) {
    const e = this.e;
    if (!e.unlocked || !e.ctx || e.disposed) return;
    if (!this.built) this._build();
    const now = e.ctx.currentTime;
    const menu = this.state === 'menu', off = this.state === 'off';

    const tgt = menu || off ? 0 : this.target;
    const tau = tgt > this.level ? 1 : 4;
    this.level += (tgt - this.level) * (1 - Math.exp(-dt / tau));
    const i = this.level;
    const k = 1 - Math.exp(-dt / 0.25);

    const want0 = off ? 0 : 1;
    const want1 = off ? 0 : menu ? 0.8 : 0.85 - 0.4 * smooth(0.3, 0.9, i);
    const want2 = off || menu ? 0 : smooth(0.2, 0.55, i);
    const want3 = off || menu ? 0 : smooth(0.6, 0.9, i);
    this._layer(0, want0 * 0.8, now, k);
    this._layer(1, want1 * 0.9, now, k);
    this._layer(2, want2 * 0.9, now, k);
    this._layer(3, want3 * 0.8, now, k);

    const cutoff = menu ? 760 : 1000 + 700 * i;
    if (Math.abs(cutoff - this._menuSet) > 8) {
      this._menuSet = cutoff;
      this.padFilter.frequency.setTargetAtTime(cutoff, now, 0.6);
    }
    this.menuMix = menu ? 1 : 0;

    if (off) return;
    if (this.next === 0 || this.next < now - 0.25) this.next = now + 0.08;
    this.scheduleTo(now + LOOKAHEAD);
  }

  _layer(idx, want, now, k) {
    // Smooth in JS (attack/release come from intensity) and only touch the AudioParam on change.
    this.lv[idx] += (want - this.lv[idx]) * k;
    if (Math.abs(this.lv[idx] - want) < 0.002) this.lv[idx] = want;
    if (Math.abs(this.lv[idx] - this.set[idx]) > 0.004 || (this.lv[idx] === want && this.set[idx] !== want)) {
      this.set[idx] = this.lv[idx];
      this.layers[idx].gain.setTargetAtTime(this.lv[idx], now, 0.08);
    }
  }

  /** Schedule every step starting before `t`. Exposed for offline rendering. */
  scheduleTo(t) {
    if (!this.built) this._build();
    if (this.next === 0) this.next = this.e.ctx.currentTime + 0.05;
    while (this.next < t) {
      this._step(this.next);
      this.next += STEP;
      this.step++;
    }
  }

  _step(T) {
    const s = this.step & 7;
    const barIdx = this.step >> 3;
    const chordIdx = barIdx & 3;
    const loop = barIdx >> 2;
    const ch = PROGS[loop & 1][chordIdx];
    const root = ch[0], iv = ch[1];
    const lv = this.lv;

    if (s === 0) {
      this.rng = mulberry(loop * 977 + chordIdx * 31 + 7);
      const pat = PLUCK_PATTERNS[Math.floor(this.rng() * PLUCK_PATTERNS.length)];
      for (let k = 0; k < 8; k++) {
        let n = pat[k];
        if (n >= 0 && this.menuMix && k !== 0 && this.rng() < 0.45) n = -1;
        this.plan[k] = n;
      }
      if (this.state !== 'off') this._pad(T, root, iv);
    }

    if (lv[1] > 0.03 && this.plan[s] >= 0) this._pluck(T, root, iv, this.plan[s]);
    if (lv[2] > 0.03) this._bass(T, s, root);
    if (lv[3] > 0.03) this._strings(T, s, root, iv);
  }

  _pad(T, root, iv) {
    const v = this.e.musicVoice(this.padFilter, T);
    const d = BAR + 2.2;
    const tones = [root + 12, root + 12 + iv[1], root + 12 + iv[2], root + 24 + iv[3] - 12];
    for (let i = 0; i < tones.length; i++) {
      const f = M(tones[i]);
      v.tone({ type: 'sawtooth', f, det: -7, d, a: 1.4, r: 1.8, g: 0.04 });
      v.tone({ type: 'sawtooth', f, det: 7, d, a: 1.4, r: 1.8, g: 0.04 });
    }
    v.tone({ f: M(root - 12), d, a: 1.2, r: 1.8, g: 0.14, dest: this.layers[0] });
    v.arm();
  }

  _pluck(T, root, iv, idx) {
    const pool = [root + 24, root + 24 + iv[1], root + 24 + iv[2], root + 24 + iv[3], root + 36];
    const f = M(pool[idx]);
    const vel = 0.75 + this.rng() * 0.25;
    const v = this.e.musicVoice(this.layers[1], T);
    v.tone({ f, d: 1.3, a: 0.002, g: 0.17 * vel });
    v.tone({ f: f * 2, d: 0.45, a: 0.002, g: 0.05 * vel });
    v.tone({ f: f * 5.4, d: 0.12, a: 0.001, g: 0.03 * vel });
    v.arm();
  }

  _bass(T, s, root) {
    const lv = this.lv;
    const amp = BASS_PATTERN[s];
    const out = this.layers[2];
    if (amp > 0) {
      const v = this.e.musicVoice(out, T);
      const f = M(root - 12);
      v.tone({ type: 'sawtooth', f, d: STEP * 0.95, a: 0.008, g: 0.2 * amp, lp: 420, q: 1.5 });
      v.tone({ f, d: STEP * 1.1, a: 0.008, g: 0.26 * amp });
      v.arm();
    }
    const hit = s === 0 ? 1 : s === 4 ? 0.7 : s === 6 && lv[2] > 0.6 ? 0.4 : 0;
    if (hit > 0) {
      const v = this.e.musicVoice(out, T);
      v.tone({ f: 135, f2: 52, d: 0.5, a: 0.002, g: 0.42 * hit, shape: 'soft' });
      v.noise({ kind: 'pink', ft: 'lowpass', f: 700, d: 0.1, a: 0.001, g: 0.12 * hit });
      v.arm();
    }
  }

  _strings(T, s, root, iv) {
    const out = this.layers[3];
    const amp = STAB_PATTERN[s];
    if (amp > 0) {
      const v = this.e.musicVoice(out, T);
      const n = [root + 12, root + 12 + iv[1], root + 12 + iv[2]];
      for (let i = 0; i < 3; i++) {
        const f = M(n[i]);
        v.tone({ type: 'sawtooth', f, det: -9, d: 0.5, a: 0.03, g: 0.03 * amp, lp: 1900, q: 0.8 });
        v.tone({ type: 'sawtooth', f, det: 9, d: 0.5, a: 0.03, g: 0.03 * amp, lp: 1900, q: 0.8 });
      }
      v.arm();
    }
    const pool = [root + 36, root + 36 + iv[1], root + 36 + iv[2], root + 36 + iv[3]];
    for (let k = 0; k < 2; k++) {
      const v = this.e.musicVoice(out, T + k * STEP * 0.5);
      v.tone({ type: 'triangle', f: M(pool[((this.step * 2 + k) * 3) & 3]), d: 0.3, a: 0.002, g: 0.05 });
      v.arm();
    }
  }

  dispose() {
    if (!this.built) return;
    try { this.lfo.stop(); } catch (e) { /* already stopped */ }
    this.built = false;
  }
}
