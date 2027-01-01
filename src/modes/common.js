// Helpers shared by the tutorial and training modes: dt-driven timers, entity tracking, the guide narrator.
import { RUNES } from '../shared/runes.js';

/** Small dt-driven scheduler (modes never use setTimeout so pausing the game pauses them). */
export function createTimers() {
  let list = [];
  let nextId = 1;
  return {
    after(sec, fn) {
      const id = nextId++;
      list.push({ id, left: sec, fn });
      return id;
    },
    cancel(id) {
      list = list.filter((t) => t.id !== id);
    },
    clear() {
      list = [];
    },
    update(dt) {
      for (let i = 0; i < list.length; i++) list[i].left -= dt;
      for (let i = 0; i < list.length;) {
        if (list[i].left <= 0) {
          const t = list.splice(i, 1)[0];
          t.fn();
        } else {
          i++;
        }
      }
    },
  };
}

/** Remembers every entity a mode adds so stop() can remove them all, whatever happens in between. */
export function createTracker(ctx) {
  const ids = new Set();
  return {
    dummy(opts) {
      const e = ctx.addDummy(opts);
      if (e) ids.add(e.id);
      return e;
    },
    bot(opts) {
      const e = ctx.addBot(opts);
      if (e) ids.add(e.id);
      return e;
    },
    remove(id) {
      if (!ids.delete(id)) return;
      if (ctx.removeEntity) ctx.removeEntity(id);
      if (ctx.world.entities.has(id)) ctx.world.removeEntity(id);
    },
    removeAll() {
      Array.from(ids).forEach((id) => this.remove(id));
    },
    has(id) {
      return ids.has(id);
    },
  };
}

/** Yaw that makes an entity at (ax, az) look at (bx, bz). */
export function yawTo(ax, az, bx, bz) {
  return Math.atan2(-(bx - ax), -(bz - az));
}

/** Walk an entity toward world direction (dx, dz) at `speed` (0..1 of full speed) while facing `yaw`. */
export function drive(world, id, dx, dz, yaw, speed) {
  const l = Math.hypot(dx, dz) || 1;
  const sy = Math.sin(yaw);
  const cy = Math.cos(yaw);
  const ux = (dx / l) * speed;
  const uz = (dz / l) * speed;
  world.setInput(id, { mx: ux * cy - uz * sy, mz: -ux * sy - uz * cy, jump: false, yaw });
}

/** Aim direction from (ox, oy, oz) to (tx, ty, tz). */
export function dirTo(ox, oy, oz, tx, ty, tz, out) {
  const dx = tx - ox;
  const dy = ty - oy;
  const dz = tz - oz;
  const l = Math.hypot(dx, dy, dz) || 1;
  out.x = dx / l;
  out.y = dy / l;
  out.z = dz / l;
  return out;
}

/** True when a bolt from the shooter's eye toward the target's chest reaches the target before anything else. */
export function clearShot(world, shooter, target, out) {
  const ox = shooter.pos.x;
  const oy = shooter.pos.y + 1.6;
  const oz = shooter.pos.z;
  const tx = target.pos.x;
  const ty = target.pos.y + 1.3;
  const tz = target.pos.z;
  dirTo(ox, oy, oz, tx, ty, tz, out);
  const r = world.raycast({ x: ox, y: oy, z: oz }, out, Math.hypot(tx - ox, ty - oy, tz - oz) + 1, shooter.id);
  return r.entityId === target.id;
}

const LESSON_SHAPES = { circle: 'circle', plus: 'plus (+)', line: 'straight line' };
export function runeName(runeId) {
  return LESSON_SHAPES[runeId] || (RUNES[runeId] ? RUNES[runeId].name : runeId);
}

/**
 * Guide narrator: one persistent line plus short-lived nudges, and the ghost rune that is shown while the rune
 * has not been drawn yet and hidden while the player is drawing.
 */
export function createNarrator(ctx) {
  const guide = ctx.ui && ctx.ui.guide;
  const gesture = ctx.gesture;
  let main = null;
  let tempUntil = 0;
  let clock = 0;
  let lastNudge = -999;
  let ghostRune = null;
  let ghostOn = null;
  let drawing = false;
  const cursors = new Map();

  function render() {
    if (!main || !guide) return;
    const m = main;
    guide.show(clock < tempUntil && m.temp ? m.temp : m.text, m.opts);
  }

  function syncGhost() {
    const want = ghostRune && !drawing ? ghostRune : null;
    if (want === ghostOn) return;
    ghostOn = want;
    if (!gesture) return;
    if (want) {
      if (gesture.showGhost) gesture.showGhost(want, { loop: true });
    } else if (gesture.hideGhost) {
      gesture.hideGhost();
    }
  }

  return {
    get clock() { return clock; },
    /** Set the persistent line. opts: { runeId, step, total } (skippable is always true). */
    show(text, opts) {
      main = { text, temp: null, opts: Object.assign({ skippable: true }, opts || {}) };
      tempUntil = 0;
      render();
    },
    /** Replace the persistent line's text only when it changed (cheap to call every frame). */
    set(text) {
      if (main && main.text !== text) {
        main.text = text;
        render();
      }
    },
    /** Show a kind one-off line for `sec` seconds, then fall back to the persistent line. */
    flash(text, sec) {
      if (!main) return;
      main.temp = text;
      tempUntil = clock + (sec || 3);
      render();
    },
    /** Rate-limited encouragement. Returns true when it was shown. */
    nudge(text, cooldown, sec) {
      if (clock - lastNudge < (cooldown === undefined ? 6 : cooldown)) return false;
      lastNudge = clock;
      this.flash(text, sec || 3.2);
      return true;
    },
    /** Next line of a rotating list (one cursor per list). */
    rotate(list) {
      const i = cursors.get(list) || 0;
      cursors.set(list, i + 1);
      return list[i % list.length];
    },
    /** Change (or clear) the rune diagram on the guide scroll without touching the text. */
    setRune(runeId) {
      if (!main) return;
      main.opts = Object.assign({}, main.opts, { runeId: runeId || null });
      render();
    },
    setGhost(runeId) {
      ghostRune = runeId || null;
      syncGhost();
    },
    setDrawing(v) {
      drawing = !!v;
      syncGhost();
    },
    update(dt) {
      clock += dt;
      if (main && main.temp && clock >= tempUntil) {
        main.temp = null;
        render();
      }
    },
    hide() {
      main = null;
      ghostRune = null;
      drawing = false;
      syncGhost();
      if (guide && guide.hide) guide.hide();
    },
  };
}
