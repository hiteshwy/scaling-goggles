// Tutorial: Lumen the guide orb teaches movement, Fireball, Mending Light and Aegis, then a gentle duel.
// A step only advances when the player succeeds; every step has a safety net so nobody gets stuck.
import { ARENA } from '../shared/arena.js';
import { SPELLS } from '../shared/spells.js';
import { createTimers, createTracker, createNarrator, yawTo, clearShot, runeName } from './common.js';

const TOTAL = 6;
// North of the low ruined wall at z=7.2 so practice fire has a clear line to and from the player.
const SPAWN = { x: 0, y: 0, z: 5.5, yaw: 0 };
const DUEL_SPAWNS = ARENA.duelSpawns;
// The player starts north of the wall (the stock duel spawn at z=12 hides behind it); the bot uses the stock spawn.
const DUEL_PLAYER = { x: 0, y: 0, z: 3.5, yaw: 0 };
const STARTERS = ['fireball', 'heal', 'shield'];
const HP_FLOOR = 0.2;
const RESPAWN_DELAY = 2;
const IDLE_NUDGE = 12;

const HIDDEN_LINES = [
  'Ooh, save that for later!',
  'A secret rune! Keep it for after the lesson.',
  'Clever! Remember that one for later.',
];
const FIZZLE_LINES = [
  'Almost! Draw it slowly and smoothly.',
  'Make the shape big: fill the screen!',
  'Runes take practice. Try again, you can do it!',
  'Follow the glowing outline with your cursor.',
  'No worries, even Lumen fizzled once. Again!',
];
const SHORT_LINES = [
  'Hold Cast a little longer and draw a bigger shape.',
  'Keep Cast held while you draw, then let go.',
];
const IDLE_LINES = {
  fireball: ['Hold Cast, then trace the glowing circle.', 'Smooth, round circles work best. Take your time!'],
  heal: ['Draw a cross: one line down, one line across.', 'A plus sign, big and centred, mends wounds.'],
  shield: ['Draw one straight line across, left to right.', 'A flat horizon line raises Aegis. Try it!'],
  duel: ['Circle to attack, line to guard, plus to heal.', 'Pip is gentle. You are doing great!'],
  finale: ['Try zigzags, stars, spirals, arrows...', 'Press B to peek at your Grimoire.'],
};
const FINALE_LINES = [
  'You did it! Tutorial complete, Apprentice!',
  'Eight hidden spells await. Try zigzags, stars, spirals, triangles...',
  'Press B for your Grimoire. Failed casts whisper hints. Off to the arena!',
];

const cooldownOf = (p, spellId) => (p.cooldowns && p.cooldowns[spellId]) || 0;

export function createTutorialMode() {
  let ctx = null;
  let sc = null;
  let timers = null;
  let tracker = null;
  let nar = null;
  let cur = null;
  let idx = -1;
  let ended = false;
  let idle = 0;
  let deadFor = 0;
  let lowMana = 0;
  let touch = false;
  let lesson = null; // { spellId, runeId, learned }
  const aim = { x: 0, y: 0, z: 0 };

  const world = () => ctx.world;
  const me = () => ctx.world.entities.get(ctx.localId);
  const play = (name) => { if (ctx.audio && ctx.audio.play) ctx.audio.play(name); };
  const stepOpts = (runeId) => ({ runeId: runeId || null, step: idx + 1, total: TOTAL });

  function setAllowed(list) {
    if (ctx.setAllowedSpells) ctx.setAllowedSpells(list);
  }

  function resetCooldowns(p) {
    for (const k in p.cooldowns) p.cooldowns[k] = 0;
  }

  /** Begin teaching one spell: restrict casting, show the rune ghost until it has been drawn once. */
  function beginLesson(spellId, text) {
    const spell = SPELLS[spellId];
    lesson = { spellId, runeId: spell.rune, learned: false };
    setAllowed([spellId]);
    const p = me();
    if (p) {
      p.cooldowns[spellId] = 0;
      if (p.mana < spell.manaCost) p.mana = Math.min(p.maxMana, spell.manaCost + 10);
    }
    nar.show(text, stepOpts(spell.rune));
    nar.setGhost(spell.rune);
  }

  function markLearned() {
    if (!lesson || lesson.learned) return;
    lesson.learned = true;
    nar.setGhost(null);
    nar.setRune(null);
  }

  /** Celebrate, then move on after `delay` seconds. Extra success events during the pause are ignored. */
  function finish(text, delay) {
    if (!cur || cur.finished || ended) return;
    cur.finished = true;
    nar.setGhost(null);
    nar.show(text, stepOpts(null));
    play('runeOk');
    timers.after(delay === undefined ? 2.6 : delay, () => goto(idx + 1));
  }

  function goto(i) {
    if (ended) return;
    if (cur && cur.exit) cur.exit();
    timers.clear();
    idle = 0;
    lowMana = 0;
    lesson = null;
    idx = i;
    cur = STEPS[i];
    cur.finished = false;
    nar.setGhost(null);
    cur.enter();
  }

  function addPracticeDummy(kind, pos, maxHp, facing) {
    const e = tracker.dummy({ kind, pos: { x: pos.x, z: pos.z }, maxHp });
    if (e) {
      const t = facing || SPAWN;
      world().setInput(e.id, { yaw: yawTo(pos.x, pos.z, t.x, t.z) });
    }
    return e;
  }

  /** Keeps practice turrets gentle: they hurt a little, never kill. */
  function addTurret(damageMult) {
    const t = ARENA.training.turret;
    const e = addPracticeDummy('turret', t, 500);
    if (e) e.damageMult = damageMult;
    return e;
  }

  function aimTurret(turret) {
    const p = me();
    if (!turret || !p) return;
    const w = world();
    const t = w.entities.get(turret.id);
    if (!t) return;
    w.setInput(t.id, { yaw: yawTo(t.pos.x, t.pos.z, p.pos.x, p.pos.z) });
  }

  /** The turret only shoots when its bolt would actually reach the player (not a wall or another dummy). */
  function turretSees(turret) {
    const p = me();
    const t = turret && world().entities.get(turret.id);
    return !!(t && p && p.alive && clearShot(world(), t, p, aim));
  }

  /** Hiding behind cover too long: ask politely, then walk the player back to the training spot. */
  function hiddenTick(hidden, dt) {
    const h = hidden + dt;
    nar.nudge('Step out into the open so the turret can see you!', 6);
    if (h < 20) return h;
    ctx.respawnLocal(SPAWN);
    nar.nudge('Let me bring you back to the training spot!', 0);
    return 0;
  }

  function fireTurret(turret) {
    if (!turretSees(turret)) return false;
    const w = world();
    const t = w.entities.get(turret.id);
    const p = me();
    t.mana = t.maxMana;
    t.cooldowns.fireball = 0;
    w.setInput(t.id, { yaw: yawTo(t.pos.x, t.pos.z, p.pos.x, p.pos.z), pitch: Math.asin(aim.y) });
    return w.castSpell(t.id, 'fireball', { dir: aim }).ok;
  }

  /** Never let the player be stuck without mana for the lesson spell, or be hurt badly by practice fire. */
  function safetyNet(dt, floorFrac) {
    const p = me();
    if (!p || !p.alive) return;
    if (floorFrac && p.hp < p.maxHp * floorFrac) p.hp = p.maxHp * floorFrac;
    if (lesson) {
      const cost = SPELLS[lesson.spellId].manaCost;
      if (p.mana < cost) {
        lowMana += dt;
        if (lowMana > 3) {
          p.mana = Math.min(p.maxMana, cost + 15);
          lowMana = 0;
        }
      } else {
        lowMana = 0;
      }
    }
  }

  // ------------------------------------------------------------------------------------------ steps

  const welcome = {
    enter() {
      ctx.setRules({ infiniteMana: false, noCooldowns: false });
      setAllowed([]);
      ctx.respawnLocal(SPAWN);
      touch = !!(ctx.input && ctx.input.isTouch);
      const p = me();
      this.t = 0;
      this.phase = 0;
      this.x = p ? p.pos.x : 0;
      this.z = p ? p.pos.z : 0;
      this.yaw = p ? p.yaw : 0;
      nar.show(touch
        ? 'Welcome, little mage! I am Lumen. Drag left to walk, drag right to look around.'
        : 'Welcome, apprentice! I am Lumen. Walk with WASD and look around with the mouse.', stepOpts(null));
    },
    update(dt) {
      this.t += dt;
      const p = me();
      if (this.phase === 0) {
        let moved = false;
        if (p) {
          const dy = Math.atan2(Math.sin(p.yaw - this.yaw), Math.cos(p.yaw - this.yaw));
          moved = Math.hypot(p.pos.x - this.x, p.pos.z - this.z) > 1.5 || Math.abs(dy) > 0.6;
        }
        if ((moved && this.t > 2) || this.t > 6) {
          this.phase = 1;
          this.t = 0;
          play('runeOk');
          nar.show(touch
            ? 'Lovely! Magic is drawn: press and hold Cast, trace a rune with your finger, then let go.'
            : 'Lovely! Magic is drawn: hold right mouse (or Q), sketch a rune, then release.', stepOpts(null));
        }
      } else if (this.t > 4.5 && !this.finished) {
        this.finished = true;
        goto(1);
      }
    },
    blockedText() {
      return 'Not just yet! Let me finish saying hello.';
    },
  };

  const fireball = {
    anchors: ARENA.training.dummies,
    enter() {
      this.kills = 0;
      this.slots = this.anchors.map((a) => ({ x: a.x, z: a.z, id: null, dead: false }));
      this.fill();
      beginLesson('fireball', 'Hold Cast and trace a circle to hurl a Fireball. Knock down 3 dummies!');
    },
    fill() {
      for (let i = 0; i < this.slots.length; i++) {
        const s = this.slots[i];
        if (s.dead) continue;
        const e = s.id !== null ? world().entities.get(s.id) : null;
        if (e && e.alive) continue;
        if (e) tracker.remove(s.id);
        const d = addPracticeDummy('static', s, 30);
        s.id = d ? d.id : null;
      }
    },
    update(dt) {
      safetyNet(dt, HP_FLOOR);
      if (!this.finished) this.fill();
    },
    onDeath(e) {
      const s = this.slots.find((q) => q.id === e.targetId);
      if (!s || s.dead) return;
      s.dead = true;
      this.kills++;
      const id = s.id;
      timers.after(1.4, () => tracker.remove(id));
      if (this.kills >= this.slots.length) {
        finish('Wonderful! Fireball mastered. Now let us learn to heal.');
      } else {
        play('runeOk');
        nar.set('Dummy down! ' + this.kills + '/3. Draw another circle!');
      }
    },
    exit() {
      this.slots.forEach((s) => { if (s.id !== null) tracker.remove(s.id); });
    },
  };

  const heal = {
    enter() {
      this.phase = 0;
      this.t = 0;
      this.shots = 0;
      this.telegraphed = false;
      this.fired = false;
      this.hidden = 0;
      this.turret = addTurret(0.7);
      setAllowed([]);
      lesson = null;
      nar.show('Uh-oh, a practice turret! It throws a gentle bolt. Brace yourself!', stepOpts(null));
    },
    update(dt) {
      const p = me();
      if (this.phase === 0) {
        safetyNet(dt, 0.5);
        this.t += dt;
        aimTurret(this.turret);
        if (!this.telegraphed && this.t > 2.5) {
          if (turretSees(this.turret)) {
            this.telegraphed = true;
            nar.show('Incoming! A gentle practice bolt...', stepOpts(null));
            play('countdown');
          } else {
            this.hidden = hiddenTick(this.hidden, dt);
          }
        }
        if (this.telegraphed && !this.fired && this.t > 3.6) {
          if (fireTurret(this.turret)) {
            this.fired = true;
            this.shots++;
          } else {
            this.t = 2;
            this.telegraphed = false;
            nar.show('Uh-oh, a practice turret! It throws a gentle bolt. Brace yourself!', stepOpts(null));
          }
        }
        if (this.fired && this.t > 7.2 && p && p.alive) {
          const hurt = p.hp <= p.maxHp * 0.65;
          if (hurt || this.shots >= 5) {
            if (!hurt) p.hp = p.maxHp * 0.6;
            else if (p.hp < p.maxHp * 0.55) p.hp = p.maxHp * 0.58;
            this.startTeaching();
          } else {
            this.t = 2;
            this.telegraphed = false;
            this.fired = false;
          }
        }
      } else {
        safetyNet(dt, HP_FLOOR);
      }
    },
    startTeaching() {
      this.phase = 1;
      tracker.remove(this.turret.id);
      beginLesson('heal', 'Ouch! Draw a plus (+) to cast Mending Light and heal.');
    },
    onCast(e) {
      if (this.phase === 1 && e.spellId === 'heal') {
        markLearned();
        finish('Ahh, much better! Healing is your best friend.');
      }
    },
    blockedText() {
      return this.phase === 0 ? 'Brace yourself first, then you can heal!' : null;
    },
    exit() {
      if (this.turret) tracker.remove(this.turret.id);
    },
  };

  const shield = {
    enter() {
      this.blocks = 0;
      this.phase = 'wait';
      this.t = 0;
      this.gap = 3;
      this.open = false;
      this.blockedThis = false;
      this.hidden = 0;
      this.turret = addTurret(0.15);
      beginLesson('shield', 'Draw a line to raise Aegis. Block 3 practice fireballs when I say Incoming!');
    },
    update(dt) {
      safetyNet(dt, HP_FLOOR);
      aimTurret(this.turret);
      if (this.finished) return;
      const p = me();
      if (!p || !p.alive) return;
      this.t += dt;
      if (this.phase === 'wait') {
        const ready = cooldownOf(p, 'shield') <= 0 && !(p.shieldTime > 0);
        const due = this.t >= this.gap && (ready || this.t >= this.gap + 6);
        if (due && !turretSees(this.turret)) {
          this.hidden = hiddenTick(this.hidden, dt);
        } else if (due) {
          this.phase = 'tele';
          this.t = 0;
          nar.flash('Incoming! Draw the line NOW!', 1.6);
          play('countdown');
        }
      } else if (this.phase === 'tele') {
        if (this.t >= 1.1) {
          this.phase = 'flight';
          this.t = 0;
          this.open = true;
          this.blockedThis = false;
          if (!fireTurret(this.turret)) {
            this.open = false;
            this.phase = 'wait';
            this.gap = 1.5;
          }
        }
      } else if (this.t >= 2.2) {
        if (this.open && !this.blockedThis) {
          nar.nudge(nar.rotate(['Almost! Draw the line as soon as I shout.', 'No harm done! Try the line sooner.']), 0);
        }
        this.open = false;
        this.phase = 'wait';
        this.t = 0;
        this.gap = 3;
      }
    },
    onShieldHit(e) {
      if (e.targetId !== ctx.localId || !this.open || this.blockedThis || this.finished) return;
      this.blockedThis = true;
      this.blocks++;
      markLearned();
      if (this.blocks >= 3) {
        finish('Perfect blocks! You are a natural shield bearer.');
      } else {
        play('runeOk');
        nar.show('Blocked! ' + this.blocks + '/3. Get ready for the next one...', stepOpts(null));
      }
    },
    exit() {
      if (this.turret) tracker.remove(this.turret.id);
    },
  };

  const duel = {
    spawn: () => DUEL_PLAYER,
    enter() {
      this.t = 0;
      this.phase = 'intro';
      this.deaths = 0;
      this.bot = null;
      this.elapsed = 0;
      lesson = null;
      setAllowed(STARTERS);
      world().clearTransient();
      ctx.respawnLocal(DUEL_PLAYER);
      nar.show('Final trial: a friendly duel! Circle attacks, line guards, plus heals.', stepOpts(null));
    },
    addBot() {
      this.bot = tracker.bot({
        name: 'Pip', difficulty: 'tutorial', team: 0, spawn: DUEL_SPAWNS[1], allowedSpells: STARTERS, maxHp: 70, damageMult: 0.5,
      });
    },
    update(dt) {
      this.t += dt;
      if (this.phase === 'intro') {
        if (this.t > 3.5) {
          this.phase = 'fight';
          this.t = 0;
          this.addBot();
          nar.show('Defeat Pip! Fireball to attack, Aegis to block, Mending Light when hurt.', stepOpts(null));
        }
        return;
      }
      if (this.finished) return;
      this.elapsed += dt;
      const b = this.bot && world().entities.get(this.bot.id);
      if (!b) {
        this.addBot();
      } else {
        if (this.elapsed > 60) b.damageMult = Math.min(b.damageMult, 0.2);
        if (this.elapsed > 90 && !b.frozen) {
          b.frozen = true;
          nar.nudge('Pip is tired and holds still. Take your shot!', 0, 4);
        }
      }
    },
    exit() {
      if (this.bot) tracker.remove(this.bot.id);
    },
    onDeath(e) {
      if (this.phase !== 'fight' || this.finished) return;
      if (this.bot && e.targetId === this.bot.id) {
        finish('Victory! Pip bows to you. Well fought!', 2.4);
      } else if (e.targetId === ctx.localId) {
        this.deaths++;
        nar.show('Oops, Pip got lucky! No worries, let us go again.', stepOpts(null));
      }
    },
    onRespawn() {
      const b = this.bot && world().entities.get(this.bot.id);
      world().clearTransient();
      if (b) {
        world().respawn(b.id, DUEL_SPAWNS[1]);
        if (this.deaths >= 2) b.damageMult = Math.min(b.damageMult, 0.3);
        nar.show('Fresh start! Defeat Pip with Fireball, Aegis and Mending Light.', stepOpts(null));
      }
    },
  };

  const finale = {
    enter() {
      this.t = 0;
      this.line = 0;
      setAllowed(null);
      ctx.setRules({ infiniteMana: true, noCooldowns: true });
      ctx.save.setTutorialDone(true);
      play('victory');
      if (ctx.ui.hud && ctx.ui.hud.announce) ctx.ui.hud.announce('Tutorial complete!', 'Welcome to the Sunken Observatory', 3400);
      const a = ARENA.training.dummies;
      for (let i = 0; i < a.length; i += 2) addPracticeDummy('static', a[i], 400, DUEL_PLAYER);
      nar.show(FINALE_LINES[0], stepOpts(null));
    },
    update(dt) {
      this.t += dt;
      const want = this.t > 6 ? 2 : this.t > 3 ? 1 : 0;
      if (want !== this.line) {
        this.line = want;
        nar.show(FINALE_LINES[want], stepOpts(null));
      }
      if (this.t > 8.5) endTutorial();
    },
    blockedText() {
      return null;
    },
  };

  const STEPS = [welcome, fireball, heal, shield, duel, finale];
  const LESSON_KEYS = ['', 'fireball', 'heal', 'shield', 'duel', 'finale'];

  function endTutorial() {
    if (ended) return;
    ended = true;
    ctx.endMode();
  }

  function skip() {
    if (ended) return;
    ctx.save.setTutorialDone(true);
    endTutorial();
  }

  // -------------------------------------------------------------------------------------- reactions

  function onFizzle(r) {
    if (ended || !cur || cur.finished) return;
    if (r.ok) return;
    if (r.reason === 'short') {
      if (r.length > 0) nar.nudge(nar.rotate(SHORT_LINES), 5);
      return;
    }
    nar.nudge(idx === 5 ? 'Not quite... experiment! Zigzags, stars, spirals, arrows.' : nar.rotate(FIZZLE_LINES), 5);
  }

  function onBlocked(e) {
    if (ended || !cur) return;
    idle = 0;
    const spell = SPELLS[e.spellId];
    if (!spell) return;
    let text = null;
    if (!spell.starter) {
      text = nar.rotate(HIDDEN_LINES);
    } else if (cur.blockedText) {
      text = cur.blockedText(spell);
    } else if (lesson) {
      text = spell.name + ' comes soon! For now, draw the ' + runeName(lesson.runeId) + '.';
    }
    if (text) nar.nudge(text, 2.5);
  }

  function watchPlayer(dt) {
    const p = me();
    if (!p) return;
    if (p.alive) {
      deadFor = 0;
      return;
    }
    deadFor += dt;
    if (deadFor < RESPAWN_DELAY) return;
    deadFor = 0;
    ctx.respawnLocal(cur && cur.spawn ? cur.spawn() : SPAWN);
    if (cur && cur.onRespawn) cur.onRespawn();
  }

  function start(c) {
    ctx = c;
    ended = false;
    idle = 0;
    deadFor = 0;
    lowMana = 0;
    lesson = null;
    sc = ctx.bus.scope();
    timers = createTimers();
    tracker = createTracker(ctx);
    nar = createNarrator(ctx);

    sc.on('w:cast', (e) => {
      if (e.casterId !== ctx.localId || !cur) return;
      idle = 0;
      if (lesson && e.spellId === lesson.spellId) markLearned();
      if (cur.onCast && !cur.finished) cur.onCast(e);
    });
    sc.on('w:death', (e) => { if (cur && cur.onDeath) cur.onDeath(e); });
    sc.on('w:shieldHit', (e) => { if (cur && cur.onShieldHit) cur.onShieldHit(e); });
    sc.on('gesture:result', onFizzle);
    sc.on('game:spellBlocked', onBlocked);
    sc.on('input:drawStart', () => { idle = 0; nar.setDrawing(true); });
    sc.on('input:drawEnd', () => { idle = 0; nar.setDrawing(false); });
    sc.on('ui:skipTutorial', skip);

    goto(0);
  }

  function update(dt) {
    if (!ctx || ended) return;
    timers.update(dt);
    nar.update(dt);
    if (ended) return;
    watchPlayer(dt);
    if (cur && cur.update) cur.update(dt);
    idle += dt;
    if (idle > IDLE_NUDGE && cur && !cur.finished && idx > 0) {
      idle = 0;
      const lines = IDLE_LINES[LESSON_KEYS[idx]];
      if (lines) nar.nudge(nar.rotate(lines), 0, 3.6);
    }
  }

  function stop() {
    if (!ctx) return;
    ended = true;
    if (sc) sc.dispose();
    if (timers) timers.clear();
    if (tracker) tracker.removeAll();
    if (nar) nar.hide();
    if (ctx.ui && ctx.ui.training && ctx.ui.training.hide) ctx.ui.training.hide();
    setAllowed(null);
    ctx.setRules({ infiniteMana: false, noCooldowns: false });
    ctx.world.clearTransient();
    sc = null;
    cur = null;
    idx = -1;
    ctx = null;
  }

  return { id: 'tutorial', start, update, stop, get step() { return idx; } };
}
