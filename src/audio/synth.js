// WebAudio engine + voice builder. Everything is synthesized; no audio files.
// Engine owns the graph (master -> compressor -> soft clip -> destination), noise buffers, the shared
// convolution reverb and voice bookkeeping. Voice is a tiny patch builder that cleans itself up.

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
const SILENT = 0.0001;

export const midi = (m) => 440 * Math.pow(2, (m - 69) / 12);

const curves = new Map();
/** Cached waveshaper curves: 'soft' warm saturation, 'hard' gritty clip, 'fold' metallic wavefold. */
export function shaperCurve(kind) {
  let c = curves.get(kind);
  if (c) return c;
  const n = 1024;
  c = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    c[i] = kind === 'hard' ? Math.tanh(7 * x) : kind === 'fold' ? Math.sin(x * 4.2) * 0.9 : kind === 'clip' ? 0.98 * Math.tanh(1.2 * x) / Math.tanh(1.2) : Math.tanh(2.6 * x) * 0.9;
  }
  curves.set(kind, c);
  return c;
}

function defaultFactory() {
  const C = typeof window !== 'undefined' ? (window.AudioContext || window.webkitAudioContext) : null;
  if (!C) return null;
  return new C({ latencyHint: 'interactive' });
}

export class Voice {
  constructor(engine, out, T, pitch, gate, list) {
    this.engine = engine;
    this.ctx = engine.ctx;
    this.out = out;
    this.T = T;
    this.p = pitch || 1;
    this.gate = gate || null; // gain node used to fade the voice out when stolen/stopped
    this.list = list || null;
    this.nodes = [];
    this.srcs = [];
    this.pending = 0;
    this.armed = false;
    this.dead = false;
    this.killed = false;
    this.end = T;
    this.tailHold = 0;
    this.nyq = engine.ctx.sampleRate * 0.45;
    this._onEnd = () => { if (--this.pending <= 0 && this.armed) this.finish(); };
  }

  own(n) { this.nodes.push(n); return n; }

  arm() {
    if (this.tailHold && !this.killed) this._hold(this.tailHold);
    this.armed = true;
    if (this.pending <= 0) this.finish();
  }

  _src(node, t0, t1) {
    node.start(t0);
    node.stop(t1);
    this.nodes.push(node);
    this.srcs.push(node);
    this.pending++;
    node.onended = this._onEnd;
    if (t1 > this.end) this.end = t1;
  }

  _unlist() {
    const l = this.list;
    if (!l) return;
    const i = l.indexOf(this);
    if (i >= 0) l.splice(i, 1);
  }

  finish() {
    if (this.dead) return;
    this.dead = true;
    this._unlist();
    const ns = this.nodes;
    for (let i = 0; i < ns.length; i++) { try { ns[i].disconnect(); } catch (e) { /* already disconnected */ } }
    ns.length = 0;
    this.srcs.length = 0;
  }

  /** Fade out and release (voice stealing, loop stop). */
  kill(fade) {
    if (this.dead || this.killed) return;
    this.killed = true;
    this._unlist();
    const f = fade === undefined ? 0.03 : fade;
    const now = this.ctx.currentTime;
    if (this.gate) {
      const g = this.gate.gain;
      g.cancelScheduledValues(now);
      g.setTargetAtTime(0, now, f / 3);
    }
    const stopAt = now + f + 0.02;
    for (let i = 0; i < this.srcs.length; i++) { try { this.srcs[i].stop(stopAt); } catch (e) { /* not started */ } }
    if (stopAt < this.end) this.end = stopAt;
  }

  stop(fade) { this.kill(fade === undefined ? 0.12 : fade); }

  _f(x) { return clamp(x * this.p, 20, this.nyq); }

  _sweep(param, f, f2, T, d, fmid) {
    param.setValueAtTime(this._f(f), T);
    if (fmid) param.exponentialRampToValueAtTime(this._f(fmid), T + d * 0.4);
    if (f2) param.exponentialRampToValueAtTime(this._f(f2), T + d);
  }

  _env(param, T, a, d, g, r) {
    const at = Math.min(a, d * 0.8);
    param.setValueAtTime(SILENT, T);
    param.linearRampToValueAtTime(Math.max(g, SILENT), T + at);
    if (r) param.setValueAtTime(Math.max(g, SILENT), Math.max(T + at, T + d - r));
    param.exponentialRampToValueAtTime(SILENT, T + d);
  }

  _chain(tail, o, T, d) {
    if (o.lp) {
      const f = this.own(this.ctx.createBiquadFilter());
      f.type = 'lowpass';
      f.Q.value = o.q || 0.7;
      this._sweep(f.frequency, o.lp, o.lp2, T, d);
      tail.connect(f);
      tail = f;
    }
    if (o.shape) {
      const s = this.own(this.ctx.createWaveShaper());
      s.curve = shaperCurve(o.shape);
      tail.connect(s);
      tail = s;
    }
    const env = this.own(this.ctx.createGain());
    this._env(env.gain, T, o.a === undefined ? 0.005 : o.a, d, o.g === undefined ? 0.3 : o.g, o.r);
    tail.connect(env);
    tail = env;
    if (o.trem) {
      const depth = clamp(o.trem[1], 0, 0.9);
      const tg = this.own(this.ctx.createGain());
      tg.gain.value = 1 - depth;
      const lfo = this.ctx.createOscillator();
      lfo.frequency.value = o.trem[0];
      const lg = this.own(this.ctx.createGain());
      lg.gain.value = depth;
      lfo.connect(lg);
      lg.connect(tg.gain);
      this._src(lfo, T, T + d + 0.02);
      tail.connect(tg);
      tail = tg;
    }
    tail.connect(o.dest || this.out);
  }

  /** Oscillator voice. o: type f f2 fmid t d a g r det lp lp2 q shape vib[rate,cents] trem[rate,depth] dest */
  tone(o) {
    const c = this.ctx, T = this.T + (o.t || 0), d = o.d;
    const osc = c.createOscillator();
    osc.type = o.type || 'sine';
    this._sweep(osc.frequency, o.f, o.f2, T, d, o.fmid);
    if (o.det) osc.detune.value = o.det;
    if (o.vib) {
      const lfo = c.createOscillator();
      lfo.frequency.value = o.vib[0];
      const lg = this.own(c.createGain());
      lg.gain.value = o.vib[1];
      lfo.connect(lg);
      lg.connect(osc.detune);
      this._src(lfo, T, T + d + 0.02);
    }
    this._chain(osc, o, T, d);
    this._src(osc, T, T + d + 0.02);
    return osc;
  }

  /** Two-operator FM. o: f f2 ratio idx idx2 t d a g r lp shape dest */
  fm(o) {
    const c = this.ctx, T = this.T + (o.t || 0), d = o.d;
    const car = c.createOscillator();
    const mod = c.createOscillator();
    car.type = 'sine';
    mod.type = 'sine';
    this._sweep(car.frequency, o.f, o.f2, T, d);
    this._sweep(mod.frequency, o.f * o.ratio, o.f2 ? o.f2 * o.ratio : 0, T, d);
    const mg = this.own(c.createGain());
    const f = this._f(o.f);
    mg.gain.setValueAtTime(Math.max(SILENT, o.idx * f), T);
    mg.gain.exponentialRampToValueAtTime(Math.max(SILENT, (o.idx2 === undefined ? 0.05 : o.idx2) * f), T + d);
    mod.connect(mg);
    mg.connect(car.frequency);
    this._chain(car, o, T, d);
    this._src(mod, T, T + d + 0.02);
    this._src(car, T, T + d + 0.02);
    return car;
  }

  /** Filtered noise. o: kind(white|pink|brown) ft f f2 fmid q t d a g r shape dest */
  noise(o) {
    const c = this.ctx, T = this.T + (o.t || 0), d = o.d;
    const src = c.createBufferSource();
    const buf = this.engine.noise[o.kind || 'white'];
    src.buffer = buf;
    src.loop = true;
    let tail = src;
    if (o.f) {
      const f = this.own(c.createBiquadFilter());
      f.type = o.ft || 'bandpass';
      f.Q.value = o.q || 1;
      this._sweep(f.frequency, o.f, o.f2, T, d, o.fmid);
      tail.connect(f);
      tail = f;
    }
    this._chain(tail, o, T, d);
    src.start(T, Math.random() * (buf.duration - d - 0.1 > 0 ? buf.duration - d - 0.1 : 0.5));
    src.stop(T + d + 0.02);
    this.nodes.push(src);
    this.srcs.push(src);
    this.pending++;
    src.onended = this._onEnd;
    if (T + d + 0.02 > this.end) this.end = T + d + 0.02;
    return src;
  }

  /** Random sparse noise ticks (fire/debris/glass crackle) on a single noise source. */
  crackle(o) {
    const c = this.ctx, T = this.T + (o.t || 0), d = o.d, gap = o.gap || 0.03, grow = o.grow === undefined ? 2 : o.grow;
    const src = c.createBufferSource();
    src.buffer = this.engine.noise.white;
    src.loop = true;
    const f = this.own(c.createBiquadFilter());
    f.type = o.ft || 'bandpass';
    f.frequency.value = this._f(o.f || 3000);
    f.Q.value = o.q || 0.8;
    const g = this.own(c.createGain());
    g.gain.setValueAtTime(SILENT, T);
    let t = T + Math.random() * gap;
    while (t < T + d - 0.02) {
      const frac = (t - T) / d;
      const amp = Math.max(SILENT, o.g * (0.35 + Math.random() * 0.65) * (1 - frac * 0.75));
      const len = 0.004 + Math.random() * 0.012;
      g.gain.setValueAtTime(SILENT, t);
      g.gain.linearRampToValueAtTime(amp, t + 0.002);
      g.gain.exponentialRampToValueAtTime(SILENT, t + 0.002 + len);
      t += Math.max(0.018, gap * (1 + grow * frac) * (0.3 + Math.random() * 1.4));
    }
    src.connect(f);
    f.connect(g);
    g.connect(o.dest || this.out);
    src.start(T, Math.random() * 1.5);
    src.stop(T + d + 0.02);
    this.nodes.push(src);
    this.srcs.push(src);
    this.pending++;
    src.onended = this._onEnd;
    if (T + d + 0.02 > this.end) this.end = T + d + 0.02;
  }

  /** Reroute subsequent nodes through a feedback delay (call before tone/noise). */
  echo(time, fb, mix) {
    const c = this.ctx;
    const real = this.out;
    const inp = this.own(c.createGain());
    const dl = this.own(c.createDelay(1));
    dl.delayTime.value = time;
    const fbg = this.own(c.createGain());
    fbg.gain.value = fb;
    const wet = this.own(c.createGain());
    wet.gain.value = mix;
    inp.connect(real);
    inp.connect(dl);
    dl.connect(wet);
    wet.connect(real);
    dl.connect(fbg);
    fbg.connect(dl);
    this.out = inp;
    this.tailHold = Math.min(2.5, time * Math.ceil(Math.log(0.02) / Math.log(Math.max(0.05, fb))));
  }

  /** Keep the voice alive past its last sound so delay tails are not cut. */
  _hold(sec) {
    const o = this.ctx.createOscillator();
    const z = this.own(this.ctx.createGain());
    z.gain.value = 0;
    o.connect(z);
    z.connect(this.out);
    this._src(o, this.T, this.end + sec);
  }
}

export class Engine {
  constructor({ settings, contextFactory }) {
    this.settings = settings || {};
    this.factory = contextFactory || defaultFactory;
    this.ctx = null;
    this.ok = true;
    this.unlocked = false;
    this.hidden = false;
    this.disposed = false;
    this.maxSfx = 24;
    this.sfxVoices = [];
    this.musicVoices = [];
    this.peakSfx = 0;
    this.last = new Map();
    this.noise = null;
    this.listener = { x: 0, y: 0, z: 0, yaw: 0 };
    this._sweepT = 0;
    this._onVis = null;
  }

  /** Create/resume the context. Safe to call repeatedly. */
  unlock() {
    if (this.disposed || !this.ok) return false;
    if (!this.ctx && !this._create()) return false;
    this.unlocked = true;
    this._resume();
    return true;
  }

  _resume() {
    const c = this.ctx;
    if (!c || this.hidden || c.state === 'running' || typeof c.resume !== 'function') return;
    try {
      const p = c.resume();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch (e) { /* offline contexts reject resume */ }
  }

  _create() {
    let ctx = null;
    try { ctx = this.factory(); } catch (e) { ctx = null; }
    if (!ctx) { this.ok = false; return false; }
    this.ctx = ctx;
    const sr = ctx.sampleRate;

    this.master = ctx.createGain();
    this.comp = ctx.createDynamicsCompressor();
    this.comp.threshold.value = -14;
    this.comp.knee.value = 12;
    this.comp.ratio.value = 8;
    this.comp.attack.value = 0.003;
    this.comp.release.value = 0.2;
    this.clip = ctx.createWaveShaper();
    this.clip.curve = shaperCurve('clip');
    this.master.connect(this.comp);
    this.comp.connect(this.clip);
    this.clip.connect(ctx.destination);

    this.sfxBus = ctx.createGain();
    this.musicBus = ctx.createGain();
    this.sfxBus.connect(this.master);
    this.musicBus.connect(this.master);

    this.sfxSend = ctx.createGain();
    this.musicSend = ctx.createGain();
    this.revIn = ctx.createGain();
    this.conv = ctx.createConvolver();
    this.revOut = ctx.createGain();
    this.revOut.gain.value = 0.8;
    this.sfxSend.connect(this.revIn);
    this.musicSend.connect(this.revIn);
    this.revIn.connect(this.conv);
    this.conv.connect(this.revOut);
    this.revOut.connect(this.master);

    this.noise = { white: this._noiseBuf(sr, 'white'), pink: this._noiseBuf(sr, 'pink'), brown: this._noiseBuf(sr, 'brown') };
    this.conv.buffer = this._impulse(sr);
    this.applySettings(true);

    if (typeof document !== 'undefined' && document.addEventListener) {
      this._onVis = () => {
        if (document.hidden) {
          this.hidden = true;
          try { const p = ctx.suspend && ctx.suspend(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* ignore */ }
        } else {
          this.hidden = false;
          this._resume();
        }
      };
      document.addEventListener('visibilitychange', this._onVis);
      if (document.hidden) this._onVis();
    }
    return true;
  }

  _noiseBuf(sr, kind) {
    const n = Math.floor(sr * 3);
    const buf = this.ctx.createBuffer(1, n, sr);
    const d = buf.getChannelData(0);
    let seed = kind === 'white' ? 12345 : kind === 'pink' ? 777 : 4242;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2147483648 - 1; };
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, last = 0, peak = 0;
    for (let i = 0; i < n; i++) {
      const w = rnd();
      let v;
      if (kind === 'white') v = w;
      else if (kind === 'pink') {
        b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852;
        b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
        v = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362; b6 = w * 0.115926;
      } else { last = (last + 0.02 * w) / 1.02; v = last; }
      d[i] = v;
      const a = Math.abs(v);
      if (a > peak) peak = a;
    }
    const k = 0.9 / (peak || 1);
    for (let i = 0; i < n; i++) d[i] *= k;
    return buf;
  }

  /** Noise-decay impulse response with a tail that darkens over time. */
  _impulse(sr) {
    const len = Math.floor(sr * 2.4);
    const buf = this.ctx.createBuffer(2, len, sr);
    let seed = 99;
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        const w = seed / 2147483648 - 1;
        const t = i / len;
        const k = 0.75 - 0.6 * t;
        lp += (w - lp) * k;
        d[i] = lp * Math.pow(1 - t, 3.2) * (i < 400 ? i / 400 : 1);
      }
    }
    return buf;
  }

  applySettings(immediate) {
    if (!this.ctx) return;
    const s = this.settings, now = this.ctx.currentTime;
    const set = (param, v) => { if (immediate) param.value = v; else param.setTargetAtTime(v, now, 0.04); };
    const sfx = clamp(num(s.sfx, 0.85), 0, 1), music = clamp(num(s.music, 0.5), 0, 1);
    set(this.master.gain, s.muted ? 0 : 0.8 * clamp(num(s.master, 0.8), 0, 1));
    set(this.sfxBus.gain, sfx);
    set(this.musicBus.gain, music * 0.55);
    set(this.sfxSend.gain, sfx);
    set(this.musicSend.gain, music * 0.8);
  }

  /**
   * Start a spatialised sfx voice. def = { gap, rev, vol, fn }, o = { x,y,z, volume, pitch, local, dur }.
   * Returns the Voice (stoppable) or null when skipped.
   */
  spawn(name, def, o) {
    if (!this.unlocked || !this.ctx || this.hidden || this.disposed) return null;
    const ctx = this.ctx, now = ctx.currentTime;
    const prev = this.last.get(name);
    if (prev !== undefined && now - prev < def.gap) return null;
    this.last.set(name, now);

    const list = this.sfxVoices;
    if (list.length >= this.maxSfx) list[0].kill(0.02);

    let g = 1, pan = 0, cut = 20000, rev = def.rev;
    if (!o.local && o.x !== undefined) {
      const L = this.listener;
      const dx = o.x - L.x, dy = num(o.y, L.y) - L.y, dz = o.z - L.z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      g = 1 / (1 + d * 0.1);
      cut = clamp(16000 - d * 330, 1800, 16000);
      rev = Math.min(1, rev * (0.6 + d / 25));
      if (d > 0.3) pan = clamp(((dx * Math.cos(L.yaw) - dz * Math.sin(L.yaw)) / d) * Math.min(1, d / 2.5), -1, 1) * 0.9;
    } else if (o.local) g = 1.15;

    const gate = ctx.createGain();
    gate.gain.value = clamp(g * num(o.volume, 1) * def.vol, 0, 3);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = cut;
    const pn = ctx.createStereoPanner();
    pn.pan.value = pan;
    const send = ctx.createGain();
    send.gain.value = rev;
    gate.connect(lp);
    lp.connect(pn);
    pn.connect(this.sfxBus);
    lp.connect(send);
    send.connect(this.sfxSend);

    const v = new Voice(this, gate, now + 0.005, num(o.pitch, 1), gate, list);
    v.nodes.push(gate, lp, pn, send);
    list.push(v);
    if (list.length > this.peakSfx) this.peakSfx = list.length;
    try { def.fn(v, o); } catch (e) { v.kill(0.01); v.arm(); throw e; }
    v.arm();
    return v;
  }

  /** Music note group routed straight to a layer node; not counted against the sfx cap. */
  musicVoice(out, T) {
    const v = new Voice(this, out, T, 1, null, this.musicVoices);
    this.musicVoices.push(v);
    return v;
  }

  /** Failsafe sweep: finish voices whose sources never reported `ended`. */
  update(dt) {
    if (!this.ctx) return;
    this._sweepT += dt;
    if (this._sweepT < 0.5) return;
    this._sweepT = 0;
    const now = this.ctx.currentTime;
    const a = this.sfxVoices, m = this.musicVoices;
    for (let i = a.length - 1; i >= 0; i--) if (a[i].armed && now > a[i].end + 0.4) a[i].finish();
    for (let i = m.length - 1; i >= 0; i--) if (m[i].armed && now > m[i].end + 0.4) m[i].finish();
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    if (this._onVis && typeof document !== 'undefined') document.removeEventListener('visibilitychange', this._onVis);
    const all = this.sfxVoices.concat(this.musicVoices);
    for (let i = 0; i < all.length; i++) {
      const v = all[i];
      for (let j = 0; j < v.srcs.length; j++) { try { v.srcs[j].stop(); } catch (e) { /* ended */ } }
      v.finish();
    }
    const c = this.ctx;
    if (c && typeof c.close === 'function') {
      try { const p = c.close(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* already closed */ }
    }
    this.unlocked = false;
  }
}
