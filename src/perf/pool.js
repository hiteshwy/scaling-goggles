// Allocation-free helpers for the render/sim loops: object pool, numeric ring buffer, fixed timestep.

const IDX = '__poolIdx';

/** Pool with O(1) acquire/release. Live objects are kept densely packed (swap-remove). */
export class Pool {
  /**
   * @param {() => object} factory creates a new object
   * @param {(o: object) => void} [reset] called on release (hide, clear state)
   * @param {number} [initial] objects pre-created up front
   */
  constructor(factory, reset, initial = 0) {
    this.factory = factory;
    this.reset = reset || null;
    this.live = [];
    this.free = [];
    this.growth = 0; // objects created after warm-up; a non-zero value means `initial` was too small
    this.created = 0;
    this._warm = false;
    for (let i = 0; i < initial; i++) { this.free.push(this._make()); }
    this._warm = true;
  }

  _make() {
    const o = this.factory();
    o[IDX] = -1;
    this.created++;
    if (this._warm) this.growth++;
    return o;
  }

  get liveCount() { return this.live.length; }
  get freeCount() { return this.free.length; }

  acquire() {
    const o = this.free.length ? this.free.pop() : this._make();
    o[IDX] = this.live.length;
    this.live.push(o);
    return o;
  }

  /** Returns false if the object is not live in this pool (double release is harmless). */
  release(o) {
    const i = o[IDX];
    const live = this.live;
    if (i === undefined || i < 0 || live[i] !== o) return false;
    const last = live.pop();
    if (last !== o) { live[i] = last; last[IDX] = i; }
    o[IDX] = -1;
    if (this.reset) this.reset(o);
    this.free.push(o);
    return true;
  }

  /** fn(obj, index). The callback may release the object it is visiting. */
  forEachLive(fn) {
    const live = this.live;
    for (let i = live.length - 1; i >= 0; i--) {
      const o = live[i];
      fn(o, i);
    }
  }

  releaseAll() {
    const live = this.live;
    while (live.length) this.release(live[live.length - 1]);
  }
}

/** Fixed-size ring of numbers (frame times) with stats that do not allocate. */
export class RingBuffer {
  constructor(size) {
    this.size = size;
    this.data = new Float32Array(size);
    this.scratch = new Float32Array(size);
    this.head = 0;
    this.count = 0;
    this.sum = 0;
  }

  push(v) {
    if (this.count === this.size) this.sum -= this.data[this.head]; else this.count++;
    this.data[this.head] = v;
    this.sum += v;
    this.head = (this.head + 1) % this.size;
  }

  get length() { return this.count; }

  average() { return this.count ? this.sum / this.count : 0; }

  max() {
    let m = 0;
    for (let i = 0; i < this.count; i++) if (this.data[i] > m) m = this.data[i];
    return m;
  }

  /** Linear-interpolated percentile, p in [0,100]. */
  percentile(p) {
    const n = this.count;
    if (!n) return 0;
    const s = this.scratch;
    for (let i = 0; i < n; i++) s[i] = this.data[i];
    const view = s.subarray(0, n); // view creation is tiny; sort is in place
    view.sort();
    const r = Math.min(Math.max(p, 0), 100) / 100 * (n - 1);
    const lo = Math.floor(r);
    const hi = Math.min(lo + 1, n - 1);
    return view[lo] + (view[hi] - view[lo]) * (r - lo);
  }

  clear() {
    this.head = 0; this.count = 0; this.sum = 0;
  }
}

/** Accumulator-based fixed timestep. Usage: n = s.advance(dt); for (i<n) step(s.step); render(s.alpha). */
export class FixedStepper {
  constructor(stepSec = 1 / 60, maxSteps = 5) {
    this.step = stepSec;
    this.maxSteps = maxSteps;
    this.acc = 0;
    this.alpha = 0;
    this.dropped = 0; // seconds of simulation discarded by the clamp (spiral-of-death guard)
  }

  /** @param {number} dtSec real elapsed seconds. @returns {number} number of fixed steps to run */
  advance(dtSec) {
    this.acc += dtSec;
    let n = Math.floor(this.acc / this.step + 1e-9);
    if (n > this.maxSteps) {
      this.dropped += (n - this.maxSteps) * this.step;
      n = this.maxSteps;
      this.acc = 0;
    } else {
      this.acc -= n * this.step;
    }
    this.alpha = this.acc / this.step;
    return n;
  }

  reset() { this.acc = 0; this.alpha = 0; }
}
