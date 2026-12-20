// Tests for src/perf: adaptive controller (synthetic traces), Pool, RingBuffer, FixedStepper.
// Usage: node scripts/test-perf.mjs
import { AdaptiveController } from '../src/perf/adaptive.js';
import { Pool, RingBuffer, FixedStepper } from '../src/perf/pool.js';
import { QUALITY_ORDER, QUALITY_TIERS, BUDGETS } from '../src/core/quality.js';

let failed = 0, passed = 0;
function ok(cond, msg) {
  if (cond) passed++; else { failed++; console.log('  FAIL: ' + msg); }
}
function section(n) { console.log(n); }

let seed = 7;
function rand() {
  seed = (seed + 0x6D2B79F5) >>> 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

const TIER_COST = { low: 0.5, medium: 0.75, high: 1 };

/** Simulated device: frame time = max(vsync, load * tierCost * res^2) with +-4% noise. */
function makeSim({ startTier = 'high', quality = 'auto', refresh = 16.67 } = {}) {
  const log = [];
  const sim = { tier: startTier, res: 1, t: 0, log, refresh };
  sim.ctl = new AdaptiveController({
    order: QUALITY_ORDER,
    minRes: (t) => QUALITY_TIERS[t].minResScale,
    budgets: BUDGETS,
    startTier,
    apply: (tier, res) => { sim.tier = tier; sim.res = res; log.push({ t: sim.t, tier, res }); },
  });
  sim.ctl.setQuality(quality);
  log.length = 0;
  /** loadFn(tSec) -> ms of work at high/res 1. Returns nothing; advances sim time. */
  sim.run = (seconds, loadFn) => {
    const end = sim.t + seconds * 1000;
    while (sim.t < end) {
      const work = loadFn(sim.t / 1000) * TIER_COST[sim.tier] * sim.res * sim.res;
      const dt = Math.max(sim.refresh, work * (0.96 + rand() * 0.08));
      sim.t += dt;
      sim.ctl.frame(dt);
    }
  };
  return sim;
}

section('stable 60 fps');
{
  const s = makeSim();
  s.run(40, () => 11);
  ok(s.log.length === 0, 'no changes at stable 60 fps (got ' + s.log.length + ')');
  ok(s.ctl.refreshMs > 16 && s.ctl.refreshMs < 17.5, 'refresh detected ~16.67 (' + s.ctl.refreshMs + ')');
}

section('stable 120 fps');
{
  const s = makeSim({ refresh: 8.33 });
  s.run(40, () => 6);
  ok(s.log.length === 0, 'no changes at stable 120 fps (got ' + s.log.length + ')');
  ok(Math.abs(s.ctl.refreshMs - 8.33) < 0.5, 'refresh detected ~8.33 (' + s.ctl.refreshMs + ')');
  ok(s.ctl.target === 16.6, 'target stays 16.6 on 120 Hz');
}

section('vsync-locked 60 fps with idle GPU is not judged against 13 ms');
{
  const s = makeSim();
  s.run(20, () => 14);
  ok(s.log.length === 0, 'no changes (got ' + s.log.length + ')');
}

section('gradual degradation to 25 ms');
{
  const s = makeSim();
  s.run(10, () => 12);
  const t0 = s.t;
  s.run(60, (t) => 12 + Math.min(13, (t - 10) * 0.5));
  ok(s.log.length > 0, 'controller reacted');
  ok(s.log[0].tier === 'high' && s.log[0].res < 1, 'first reaction is a resolution step');
  const firstTier = s.log.findIndex((e) => e.tier !== 'high');
  const resDownsBefore = s.log.slice(0, firstTier < 0 ? s.log.length : firstTier).filter((e) => e.res < 1).length;
  ok(firstTier < 0 || resDownsBefore >= 3, 'resolution reduced before any tier change (' + resDownsBefore + ' res steps)');
  const w = 25 * TIER_COST[s.tier] * s.res * s.res;
  ok(w < BUDGETS.frameMsMobileScaleDown, 'settles under budget (' + w.toFixed(1) + ' ms at ' + s.tier + ' x' + s.res + ')');
  ok(t0 > 0, 'ran');
}

section('sudden sustained 40 ms');
{
  const s = makeSim();
  s.run(5, () => 10);
  const onset = s.t;
  s.run(20, () => 40);
  ok(s.log.length > 0, 'reacted');
  ok(s.log[0].t - onset <= 1500, 'first scale-down within 1.5 s (' + (s.log[0].t - onset).toFixed(0) + ' ms)');
  ok(s.log[0].tier === 'high' && s.log[0].res < 1, 'resolution first');
  const lastRes = s.log.filter((e) => e.tier === 'high').pop();
  ok(lastRes.res === QUALITY_TIERS.high.minResScale, 'reached min res before tier drop');
  const w = 40 * TIER_COST[s.tier] * s.res * s.res;
  ok(w < BUDGETS.frameMsMobileScaleDown, 'ends under budget (' + w.toFixed(1) + ' ms, ' + s.tier + ')');
}

section('single hitches');
{
  const s = makeSim();
  let n = 0;
  s.run(10, () => 11);
  // inject: 300 ms (outlier) and a lone 90 ms frame, then 6 s of normal frames
  s.ctl.frame(300); s.t += 300;
  s.ctl.frame(90); s.t += 90;
  s.run(6, () => 11);
  s.ctl.frame(400); s.ctl.frame(1500);
  s.run(6, () => 11);
  ok(s.log.length === 0 && n === 0, 'hitches changed nothing (got ' + s.log.length + ')');
}

section('hold() suppresses decisions');
{
  const s = makeSim();
  s.run(5, () => 11);
  s.ctl.hold(2000);
  s.run(2, () => 60);
  ok(s.log.length === 0, 'no change during hold (got ' + s.log.length + ')');
  s.run(3, () => 11);
  ok(s.log.length === 0, 'no change after hold when load is fine');
}

section('oscillating near the threshold');
{
  const s = makeSim();
  s.run(60, (t) => (Math.floor(t / 2) % 2 ? 24 : 15));
  ok(s.log.length <= 14, 'bounded changes over 60 s (' + s.log.length + ')');
  const s2 = makeSim();
  s2.run(60, () => 21);  // borderline: just over budget at full res
  ok(s2.log.length <= 14, 'bounded changes under steady borderline load (' + s2.log.length + ')');
  const s3 = makeSim();
  s3.run(120, (t) => 19.5 + Math.sin(t) * 2);
  ok(s3.log.length <= 20, 'bounded changes under noisy borderline load (' + s3.log.length + ')');
  ok(s3.ctl.backoff >= 1 && s3.ctl.backoff <= 8, 'backoff capped');
}

section('recovery');
{
  const s = makeSim();
  s.run(15, () => 40);
  ok(s.tier !== 'high' || s.res < 1, 'degraded under load');
  s.run(240, () => 9);
  ok(s.tier === 'high' && s.res === 1, 'recovered to high x1 (' + s.tier + ' x' + s.res + ')');
}

section('mobile ceiling');
{
  const s = makeSim({ startTier: 'medium' });
  s.run(15, () => 40);
  s.run(240, () => 6);
  ok(s.tier === 'medium' && s.res === 1, 'never exceeds starting tier (' + s.tier + ')');
}

section('fixed quality never adapts');
{
  const s = makeSim({ quality: 'low' });
  ok(s.tier === 'low' && s.res === 1, 'applies fixed tier at res 1');
  s.run(30, () => 90);
  ok(s.log.length === 0 && s.tier === 'low' && s.res === 1, 'no further changes under overload');
  s.ctl.setQuality('high');
  s.run(20, () => 90);
  ok(s.tier === 'high' && s.res === 1, 'live switch to fixed high holds');
  s.ctl.setQuality('auto');
  s.run(10, () => 40);
  ok(s.ctl.auto && s.res < 1, 'auto resumes adapting');
}

section('Pool');
{
  let made = 0;
  const p = new Pool(() => ({ v: 0, live: false }), (o) => { o.live = false; }, 4);
  ok(p.freeCount === 4 && p.liveCount === 0, 'pre-warmed');
  const a = p.acquire(), b = p.acquire(), c = p.acquire();
  a.live = b.live = c.live = true;
  ok(p.liveCount === 3 && p.growth === 0, 'acquire without growth');
  ok(p.release(a) && !a.live, 'release resets');
  ok(!p.release(a), 'double release is a no-op');
  ok(p.liveCount === 2, 'live count after release');
  const seen = new Set();
  p.forEachLive((o) => seen.add(o));
  ok(seen.has(b) && seen.has(c) && seen.size === 2, 'forEachLive visits live only');
  p.forEachLive((o) => p.release(o));
  ok(p.liveCount === 0, 'release during iteration is safe');
  for (let i = 0; i < 6; i++) p.acquire();
  ok(p.growth === 2 && p.created === 6, 'growth counted (' + p.growth + ')');
  p.releaseAll();
  ok(p.liveCount === 0 && p.freeCount === 6, 'releaseAll');
  const x = p.acquire();
  p.release(x);
  ok(p.acquire() === x, 'objects are recycled');
  made++;
  ok(!new Pool(() => ({})).release({}), 'foreign object rejected');
  ok(made === 1, 'ran');
}

section('RingBuffer');
{
  const r = new RingBuffer(5);
  ok(r.average() === 0 && r.percentile(95) === 0 && r.max() === 0, 'empty is zero');
  for (let i = 1; i <= 3; i++) r.push(i);
  ok(r.length === 3 && r.average() === 2 && r.max() === 3, 'partial fill');
  for (let i = 4; i <= 8; i++) r.push(i);
  ok(r.length === 5 && r.average() === 6 && r.max() === 8, 'wraps (avg of 4..8)');
  ok(r.percentile(0) === 4 && r.percentile(100) === 8 && r.percentile(50) === 6, 'percentiles');
  ok(Math.abs(r.percentile(95) - 7.8) < 1e-5, 'interpolated p95');
  r.clear();
  ok(r.length === 0 && r.average() === 0, 'clear');
  const big = new RingBuffer(100);
  for (let i = 0; i < 100000; i++) big.push(i % 7);
  ok(Math.abs(big.sum - [...big.data].reduce((a, v) => a + v, 0)) < 1e-3, 'running sum stays exact');
}

section('FixedStepper');
{
  const f = new FixedStepper(1 / 60, 5);
  ok(f.advance(1 / 120) === 0 && Math.abs(f.alpha - 0.5) < 1e-6, 'half step: 0 steps, alpha 0.5');
  ok(f.advance(1 / 120) === 1, 'second half completes a step');
  let total = 0;
  for (let i = 0; i < 120; i++) total += f.advance(1 / 144);
  ok(Math.abs(total - 50) <= 1, 'long-run step count matches (' + total + ')');
  ok(f.advance(2) === 5 && f.dropped > 1.8, 'clamps to maxSteps and records dropped time');
  ok(f.advance(0.001) === 0, 'accumulator reset after clamp');
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
