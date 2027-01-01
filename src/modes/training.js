// Training Grounds: a sandbox with dummies, optional turret, free casting and a live rune reader.
import { ARENA } from '../shared/arena.js';
import { RESPAWN_TIME } from '../shared/constants.js';
import { createTimers, createTracker, yawTo, drive, clearShot } from './common.js';

const T = ARENA.training;
const DUMMY_HP = 150;
const DUMMY_RESPAWN = 2;
const PATROL_SPEED = 0.4;
const TURRET_PERIOD = 3.5;
const SHIELD_LOOKAHEAD = 0.7;
const SHIELD_MISS = 2.2;

export function createTrainingMode() {
  let ctx = null;
  let sc = null;
  let timers = null;
  let tracker = null;
  let slots = [];
  let rules = null;
  let revealAll = false;
  let turretOn = false;
  let turretClock = 0;
  let drawing = false;
  let playerDown = 0;
  let patrolDir = 1;
  const aim = { x: 0, y: 0, z: 0 };

  const world = () => ctx.world;
  const me = () => ctx.world.entities.get(ctx.localId);

  function makeSlots() {
    const list = T.dummies.map((d) => ({ kind: 'static', home: d, id: null, down: 0 }));
    const m = T.movingTrack;
    list.push({ kind: 'moving', home: { x: (m.x1 + m.x2) / 2, z: (m.z1 + m.z2) / 2 }, id: null, down: 0 });
    list.push({ kind: 'shield', home: T.shieldDummy, id: null, down: 0 });
    return list;
  }

  function spawnSlot(s) {
    const e = tracker.dummy({ kind: s.kind, pos: { x: s.home.x, z: s.home.z }, maxHp: DUMMY_HP });
    s.id = e ? e.id : null;
    s.down = 0;
    if (e) {
      if (s.kind === 'turret') e.damageMult = 0.4;
      world().setInput(e.id, { yaw: yawTo(s.home.x, s.home.z, T.player.x, T.player.z) });
    }
    return e;
  }

  function clearSlot(s) {
    if (s.id !== null) tracker.remove(s.id);
    s.id = null;
  }

  function applyRules() {
    ctx.setRules({ infiniteMana: rules.infiniteMana, noCooldowns: rules.noCooldowns });
  }

  function setTurret(on) {
    if (on === turretOn) return;
    turretOn = on;
    turretClock = 0;
    if (on) {
      slots.push({ kind: 'turret', home: T.turret, id: null, down: 0 });
      if (ctx.ui.toast) ctx.ui.toast('Turret on: it fires when it can see you. Try Aegis!', 'info');
    } else {
      slots = slots.filter((s) => {
        if (s.kind !== 'turret') return true;
        clearSlot(s);
        return false;
      });
    }
  }

  function setRevealAll(v) {
    revealAll = !!v;
    if (ctx.ui.setRevealAll) ctx.ui.setRevealAll(revealAll);
  }

  function pushGuesses(top3) {
    const t = ctx.ui.training;
    if (t && t.setGuesses) t.setGuesses(top3 && top3.length ? top3 : null);
  }

  function reset() {
    world().clearTransient();
    slots.forEach((s) => { clearSlot(s); spawnSlot(s); });
    ctx.respawnLocal(T.player);
    pushGuesses(null);
    if (ctx.ui.toast) ctx.ui.toast('Arena reset. Fresh dummies!', 'info');
  }

  function onTraining(e) {
    switch (e.key) {
      case 'infiniteMana': rules.infiniteMana = !!e.value; applyRules(); break;
      case 'noCooldowns': rules.noCooldowns = !!e.value; applyRules(); break;
      case 'revealAll': setRevealAll(e.value); break;
      case 'turret': setTurret(e.value === undefined ? !turretOn : !!e.value); break;
      case 'reset': reset(); break;
      default: break;
    }
  }

  // Walks the moving dummy back and forth along the track, easing back onto it after knockback.
  function patrol(e) {
    const m = T.movingTrack;
    const p = me();
    const tx = patrolDir > 0 ? m.x2 : m.x1;
    if (Math.abs(e.pos.x - tx) < 0.4) patrolDir = -patrolDir;
    const minX = Math.min(m.x1, m.x2) - 1;
    const maxX = Math.max(m.x1, m.x2) + 1;
    if (e.pos.x < minX || e.pos.x > maxX || Math.abs(e.pos.z - m.z1) > 2) {
      e.pos.x = Math.max(minX, Math.min(maxX, e.pos.x));
      e.pos.z = m.z1;
      e.vel.x = 0;
      e.vel.z = 0;
    }
    const yaw = p ? yawTo(e.pos.x, e.pos.z, p.pos.x, p.pos.z) : e.yaw;
    drive(world(), e.id, tx - e.pos.x, (m.z1 - e.pos.z) * 2, yaw, PATROL_SPEED);
  }

  // Raises Aegis when a hostile projectile is about to reach the shielding dummy.
  function guard(e) {
    e.mana = e.maxMana;
    e.cooldowns.shield = 0;
    if (!e.alive || e.shieldTime > 0) return;
    for (const pr of world().projectiles.values()) {
      if (pr.ownerId === e.id) continue;
      const rx = e.pos.x - pr.pos.x;
      const rz = e.pos.z - pr.pos.z;
      const v2 = pr.vel.x * pr.vel.x + pr.vel.z * pr.vel.z;
      const dot = rx * pr.vel.x + rz * pr.vel.z;
      if (dot <= 0 || v2 < 1e-6) continue;
      const k = dot / v2;
      const mx = rx - pr.vel.x * k;
      const mz = rz - pr.vel.z * k;
      if (k < SHIELD_LOOKAHEAD && Math.hypot(mx, mz) < SHIELD_MISS) {
        world().castSpell(e.id, 'shield');
        return;
      }
    }
  }

  function fireTurret(e) {
    const p = me();
    if (!p || !p.alive) return;
    const t = world();
    if (!clearShot(t, e, p, aim)) return;
    e.mana = e.maxMana;
    e.cooldowns.fireball = 0;
    t.setInput(e.id, { yaw: yawTo(e.pos.x, e.pos.z, p.pos.x, p.pos.z), pitch: Math.asin(aim.y) });
    t.castSpell(e.id, 'fireball', { dir: aim });
  }

  function start(c) {
    ctx = c;
    sc = ctx.bus.scope();
    timers = createTimers();
    tracker = createTracker(ctx);
    rules = { infiniteMana: true, noCooldowns: true };
    revealAll = false;
    turretOn = false;
    turretClock = 0;
    drawing = false;
    playerDown = 0;
    patrolDir = 1;
    slots = makeSlots();

    if (ctx.setAllowedSpells) ctx.setAllowedSpells(null);
    applyRules();
    ctx.respawnLocal(T.player);
    slots.forEach(spawnSlot);

    sc.on('ui:training', onTraining);
    sc.on('input:drawStart', () => { drawing = true; pushGuesses(null); });
    sc.on('input:drawEnd', () => { drawing = false; });
    sc.on('gesture:result', (r) => pushGuesses(r && r.top3));

    if (ctx.ui.training && ctx.ui.training.show) {
      ctx.ui.training.show({ infiniteMana: true, noCooldowns: true, revealAll: false });
    }
    if (ctx.ui.setRevealAll) ctx.ui.setRevealAll(false);
    if (ctx.ui.toast) ctx.ui.toast('Welcome to the Training Grounds! Draw any rune, nothing can hurt you here.', 'info');
  }

  function update(dt) {
    if (!ctx) return;
    timers.update(dt);
    const w = world();

    const p = me();
    if (p && !p.alive) {
      playerDown += dt;
      if (playerDown >= Math.min(2, RESPAWN_TIME)) {
        playerDown = 0;
        ctx.respawnLocal(T.player);
      }
    } else {
      playerDown = 0;
    }

    for (let i = 0; i < slots.length; i++) {
      const s = slots[i];
      const e = s.id !== null ? w.entities.get(s.id) : null;
      if (!e) {
        spawnSlot(s);
        continue;
      }
      if (!e.alive) {
        s.down += dt;
        if (s.down >= DUMMY_RESPAWN) {
          tracker.remove(s.id);
          spawnSlot(s);
        }
        continue;
      }
      if (s.kind === 'moving') patrol(e);
      else if (s.kind === 'shield') guard(e);
      else if (s.kind === 'turret') {
        turretClock += dt;
        if (turretClock >= TURRET_PERIOD) {
          turretClock = 0;
          fireTurret(e);
        }
      }
    }

    if (drawing && ctx.gesture && ctx.gesture.livePeek) {
      const pk = ctx.gesture.livePeek();
      if (pk && pk.top3) pushGuesses(pk.top3);
    }
  }

  function stop() {
    if (!ctx) return;
    if (sc) sc.dispose();
    if (timers) timers.clear();
    if (tracker) tracker.removeAll();
    if (ctx.ui.training) {
      if (ctx.ui.training.setGuesses) ctx.ui.training.setGuesses(null);
      if (ctx.ui.training.hide) ctx.ui.training.hide();
    }
    if (ctx.ui.setRevealAll) ctx.ui.setRevealAll(false);
    if (ctx.setAllowedSpells) ctx.setAllowedSpells(null);
    ctx.setRules({ infiniteMana: false, noCooldowns: false });
    ctx.world.clearTransient();
    slots = [];
    sc = null;
    ctx = null;
  }

  return { id: 'training', start, update, stop };
}
