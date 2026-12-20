// DOM-free adaptive quality controller. Time is driven only by the dt passed to frame(), so it is
// deterministic and testable in Node.
import { RingBuffer } from './pool.js';

export const ADAPT = {
  shortSamples: 45,      // ~0.75 s at 60 Hz
  longSamples: 240,      // ~4 s at 60 Hz
  outlierMs: 250,        // tab switch / debugger: ignored entirely
  evalEveryMs: 125,
  minShortFill: 24,      // samples needed before acting on the short window
  graceAfterChangeMs: 450,
  resStep: 0.1,
  tierDropOverMs: 1500,  // continuously over budget at min res before dropping a tier
  p95Factor: 1.8,        // p95 above target*factor counts as over budget (visible jank)
  upStableMs: 6000,      // stable time (after window refill) before an upgrade, times backoff
  upGoodAvgFactor: 1.08, // "good" = averaging within 8% of the display refresh (vsync locked)
  upGoodP95Factor: 1.3,
  backoffMax: 8,
  quickRegretMs: 20000,  // downgrade this soon after an upgrade doubles the backoff
  backoffResetMs: 90000,
  tierUpRes: 0.85,
  tierDownRes: 0.9,
};

const REFRESH_SNAPS = [4.17, 6.94, 8.33, 11.11, 13.33, 16.67, 20];

export class AdaptiveController {
  /**
   * @param {object} o
   * @param {string[]} o.order tier names, lowest first
   * @param {(tier: string) => number} o.minRes minResScale per tier
   * @param {{frameMsMobileScaleDown:number, frameMsScaleUp:number, frameMsTarget:number}} o.budgets
   * @param {string} o.startTier
   * @param {(tier: string, res: number) => void} o.apply
   */
  constructor(o) {
    this.order = o.order;
    this.minRes = o.minRes;
    this.budgets = o.budgets;
    this.startTier = o.startTier;
    this.applyFn = o.apply;
    this.cfg = Object.assign({}, ADAPT, o.config || {});

    this.short = new RingBuffer(this.cfg.shortSamples);
    this.long = new RingBuffer(this.cfg.longSamples);
    this.display = new RingBuffer(60); // every non-outlier frame, for the FPS badge

    this.auto = false;
    this.tier = o.startTier;
    this.resScale = 1;
    this.refreshMs = 16.67;
    this.clock = 0;
    this.graceUntil = 0;
    this.nextEval = 0;
    this.overMs = 0;
    this.stableMs = 0;
    this.backoff = 1;
    this.lastUpAt = -1e9;
    this.lastChangeAt = 0;
    this.changes = 0;
    this.downs = 0;
    this.ups = 0;
    this.lastReason = '';
  }

  get target() { return Math.max(this.budgets.frameMsTarget, this.refreshMs); }
  get overAvgMs() { return this.budgets.frameMsMobileScaleDown + (this.target - this.budgets.frameMsTarget); }
  get ceilingIndex() { return this.order.indexOf(this.startTier); }

  /** quality: 'auto' or a fixed tier name. Applies immediately. */
  setQuality(quality) {
    if (quality === 'auto' || this.order.indexOf(quality) < 0) {
      this.auto = true;
      this.tier = this.startTier;
    } else {
      this.auto = false;
      this.tier = quality;
    }
    this.resScale = 1;
    this._reset('setQuality ' + quality);
    this.applyFn(this.tier, this.resScale);
  }

  /** Suppress decisions (and sampling) for ms: mode switches, warm-up, scene loads. */
  hold(ms) {
    const until = this.clock + ms;
    if (until > this.graceUntil) this.graceUntil = until;
    this.short.clear(); this.long.clear();
    this.overMs = 0; this.stableMs = 0;
  }

  _reset(reason) {
    this.short.clear(); this.long.clear();
    this.overMs = 0; this.stableMs = 0;
    this.graceUntil = this.clock + this.cfg.graceAfterChangeMs;
    this.nextEval = this.graceUntil;
    this.lastChangeAt = this.clock;
    this.lastReason = reason;
  }

  _change(tier, res, reason, down) {
    this.tier = tier;
    this.resScale = Math.round(res * 100) / 100;
    this.changes++;
    if (down) {
      this.downs++;
      if (this.clock - this.lastUpAt < this.cfg.quickRegretMs) {
        this.backoff = Math.min(this.cfg.backoffMax, this.backoff * 2);
      }
    } else {
      this.ups++;
      this.lastUpAt = this.clock;
    }
    this._reset(reason);
    this.applyFn(this.tier, this.resScale);
  }

  _detectRefresh() {
    if (this.long.length < 90) return;
    const p10 = this.long.percentile(10);
    for (let i = 0; i < REFRESH_SNAPS.length; i++) {
      const s = REFRESH_SNAPS[i];
      if (Math.abs(p10 - s) / s < 0.07) { this.refreshMs = s; return; }
    }
  }

  frame(dtMs) {
    if (!(dtMs > 0) || dtMs > this.cfg.outlierMs) return;
    this.clock += dtMs;
    this.display.push(dtMs);
    if (!this.auto || this.clock < this.graceUntil) return;
    this.short.push(dtMs);
    this.long.push(dtMs);
    if (this.clock < this.nextEval) return;
    this.nextEval = this.clock + this.cfg.evalEveryMs;
    this._evaluate();
  }

  _evaluate() {
    const c = this.cfg;
    this._detectRefresh();
    if (this.clock - this.lastUpAt > c.backoffResetMs && this.backoff > 1) this.backoff = 1;

    const target = this.target;
    let over = false;
    if (this.short.length >= c.minShortFill) {
      over = this.short.average() > this.overAvgMs || this.short.percentile(95) > target * c.p95Factor;
    }

    if (over) {
      this.stableMs = 0;
      this.overMs += c.evalEveryMs;
      const floor = this.minRes(this.tier);
      if (this.resScale > floor + 1e-3) {
        this._change(this.tier, Math.max(floor, this.resScale - c.resStep), 'res down', true);
        return;
      }
      const ti = this.order.indexOf(this.tier);
      if (ti > 0 && this.overMs >= c.tierDropOverMs) {
        this._change(this.order[ti - 1], Math.min(1, c.tierDownRes), 'tier down', true);
      }
      return;
    }
    this.overMs = 0;

    if (this.long.length < this.long.size * 0.75) return;
    const goodAvg = Math.max(this.budgets.frameMsScaleUp, this.refreshMs * c.upGoodAvgFactor);
    const good = this.long.average() <= goodAvg &&
      this.long.percentile(95) <= Math.max(this.refreshMs * c.upGoodP95Factor, this.budgets.frameMsScaleUp);
    if (!good) { this.stableMs = 0; return; }

    this.stableMs += c.evalEveryMs;
    if (this.stableMs < c.upStableMs * this.backoff) return;
    if (this.resScale < 1 - 1e-3) {
      this._change(this.tier, Math.min(1, this.resScale + c.resStep), 'res up', false);
    } else if (this.order.indexOf(this.tier) < this.ceilingIndex) {
      const nt = this.order[this.order.indexOf(this.tier) + 1];
      this._change(nt, Math.max(this.minRes(nt), c.tierUpRes), 'tier up', false);
    } else {
      this.stableMs = 0;
    }
  }

  fps() {
    const a = this.display.average();
    return a > 0 ? 1000 / a : 0;
  }
}
