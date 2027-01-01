// Per-socket token buckets with a decaying strike counter for sustained flooding (DOM-free).

export const DEFAULT_RATES = {
  input: { rate: 70, burst: 100 },
  cast: { rate: 8, burst: 14 },
  lobby: { rate: 10, burst: 16 },
};

const STRIKE_DECAY = 25;   // strikes forgiven per second
const KICK_STRIKES = 300;

export class RateLimiter {
  constructor(rates = DEFAULT_RATES, now = () => Date.now()) {
    this.now = now;
    this.rates = rates;
    this.buckets = {};
    this.strikes = 0;
    this.last = now();
    const t = this.last;
    for (const k in rates) this.buckets[k] = { tokens: rates[k].burst, t };
  }

  /** true when the message may be processed. */
  take(kind) {
    const b = this.buckets[kind];
    const cfg = this.rates[kind];
    if (!b) return false;
    const t = this.now();
    b.tokens = Math.min(cfg.burst, b.tokens + ((t - b.t) / 1000) * cfg.rate);
    b.t = t;
    this.strikes = Math.max(0, this.strikes - ((t - this.last) / 1000) * STRIKE_DECAY);
    this.last = t;
    if (b.tokens >= 1) {
      b.tokens -= 1;
      return true;
    }
    this.strikes++;
    return false;
  }

  get flooding() {
    return this.strikes >= KICK_STRIKES;
  }
}
