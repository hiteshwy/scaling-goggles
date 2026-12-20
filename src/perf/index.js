// PERF: adaptive quality + FPS badge. See docs/CONTRACT.md section 12.
import { QUALITY_ORDER, QUALITY_TIERS, BUDGETS, defaultTierName } from '../core/quality.js';
import { AdaptiveController } from './adaptive.js';

export { Pool, RingBuffer, FixedStepper } from './pool.js';

const BADGE_CSS =
  'position:fixed;left:calc(env(safe-area-inset-left,0px) + 8px);bottom:calc(env(safe-area-inset-bottom,0px) + 8px);' +
  'z-index:9000;pointer-events:none;user-select:none;-webkit-user-select:none;white-space:pre;' +
  'font:600 11px/1.35 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:#d9ffe4;' +
  'background:rgba(10,8,24,.55);border:1px solid rgba(160,140,255,.25);border-radius:6px;padding:4px 7px;' +
  'text-shadow:0 1px 2px #000;display:none;';

export function createPerf({ gfx, bus, settings, onQuality } = {}) {
  const cfg = settings || {};
  const startTier = defaultTierName();
  let disposed = false;
  let lastTier = null;
  let lastRes = -1;

  function apply(tier, res) {
    if (disposed) return;
    const tierChanged = tier !== lastTier;
    lastTier = tier; lastRes = res;
    if (gfx) {
      if (tierChanged && typeof gfx.setQuality === 'function') gfx.setQuality(tier);
      if (typeof gfx.setResolutionScale === 'function') gfx.setResolutionScale(res);
    }
    if (tierChanged && onQuality) onQuality(tier);
    if (bus) bus.emit('perf:quality', { tier, resScale: res });
  }

  const ctl = new AdaptiveController({
    order: QUALITY_ORDER,
    minRes: (t) => QUALITY_TIERS[t].minResScale,
    budgets: BUDGETS,
    startTier,
    apply,
  });
  ctl.setQuality(cfg.quality || 'auto');

  // ---- FPS badge (DOM written at 4 Hz only) ----
  let badge = null;
  let badgeAcc = 0;
  function showBadge(on) {
    if (on && !badge && typeof document !== 'undefined') {
      badge = document.createElement('div');
      badge.setAttribute('aria-hidden', 'true');
      badge.style.cssText = BADGE_CSS;
      document.body.appendChild(badge);
    }
    if (badge) badge.style.display = on ? 'block' : 'none';
    if (on) { badgeAcc = 1e9; }
  }
  function renderBadge() {
    const d = ctl.display;
    const inf = gfx && typeof gfx.info === 'function' ? gfx.info() : null;
    const mode = ctl.auto ? 'auto' : 'fixed';
    let t = Math.round(ctl.fps()) + ' fps  ' + d.average().toFixed(1) + ' / ' + d.percentile(95).toFixed(1) + ' ms\n' +
      ctl.tier + ' x' + ctl.resScale.toFixed(2) + ' (' + mode + ')';
    if (inf) t += '\n' + inf.drawCalls + ' calls  ' + Math.round(inf.triangles / 1000) + 'k tris';
    badge.textContent = t;
  }
  showBadge(!!cfg.showFps);

  const offs = [];
  if (bus) {
    offs.push(bus.on('settings:changed', (e) => {
      if (!e || disposed) return;
      if (e.key === 'quality') ctl.setQuality(e.value);
      else if (e.key === 'showFps') showBadge(!!e.value);
    }));
  }

  const perf = {
    /** Call once per rendered frame with the real frame time in ms. */
    frame(dtMs) {
      if (disposed) return;
      ctl.frame(dtMs);
      if (badge && badge.style.display !== 'none') {
        badgeAcc += dtMs;
        if (badgeAcc >= 250) { badgeAcc = 0; renderBadge(); }
      }
    },
    /** Ignore frame times for ms (mode switch, warm-up, scene load). */
    hold(ms) { ctl.hold(ms); },
    stats() {
      const d = ctl.display;
      return {
        fps: ctl.fps(), avgMs: d.average(), p95Ms: d.percentile(95), maxMs: d.max(),
        tier: ctl.tier, resScale: ctl.resScale, auto: ctl.auto, refreshMs: ctl.refreshMs,
        changes: ctl.changes, downgrades: ctl.downs, upgrades: ctl.ups, backoff: ctl.backoff,
        lastReason: ctl.lastReason,
      };
    },
    /** Used JS heap in bytes (Chromium only), else null. */
    memory() {
      const m = typeof performance !== 'undefined' ? performance.memory : null;
      return m && typeof m.usedJSHeapSize === 'number' ? m.usedJSHeapSize : null;
    },
    get fpsCounter() { return badge; },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (let i = 0; i < offs.length; i++) offs[i]();
      offs.length = 0;
      if (badge && badge.parentNode) badge.parentNode.removeChild(badge);
      badge = null;
    },
  };
  return perf;
}
