// THE SPELL TABLE. Every spell in RUNE DUEL is defined here as data; the simulation (world.js), VFX, audio,
// UI and bots are all driven from this table. To add a spell: add an entry here (see README "Adding a spell"),
// give it a rune id from src/shared/runes.js, and optionally register a custom VFX/SFX under the same id.
//
// Schema
//   id          unique string
//   name        display name
//   rune        rune id (src/shared/runes.js) that casts it
//   starter     true = taught by the tutorial and known from the start; false = hidden, must be discovered
//   type        behaviour implemented by the sim:
//                 'projectile' travels from the staff, explodes on contact (damage, aoe, dot)
//                 'heal'       heal over time on the caster
//                 'shield'     absorb barrier on the caster (shield hp for duration)
//                 'wall'       spawns a blocking wall zone in front of the caster
//                 'hitscan'    instant ray (lag compensated on the server)
//                 'blink'      teleport along the aim direction
//                 'meteor'     delayed AoE at the aimed ground point with a warning circle
//                 'beam'       channelled beam locked to the aimed target (damage + lifesteal)
//                 'nova'       expanding ring around the caster applying a dot
//                 'cone'       instant cone in front of the caster (knockback, deflects projectiles)
//                 'mirror'     short reflect barrier on the caster (returns projectiles/hitscans to sender)
//   manaCost, cooldown (s)
//   damage      direct damage (per second for 'beam')
//   speed, radius, life      projectile kinematics (m/s, m, s); gravity (m/s^2, optional)
//   aoe         splash/blast radius (m); aoeFalloff = fraction of damage at the edge
//   range       max range (m) for hitscan/beam/blink/meteor/cone/wall placement
//   duration    seconds for heal/shield/wall/beam/mirror/nova expansion
//   delay       seconds before a meteor lands
//   dot         {status:'burn'|'poison', dps, duration}
//   slow        {factor (speed multiplier), duration}
//   heal        total HP restored (heal), lifesteal = fraction of beam damage returned to the caster
//   shieldHp    absorb amount (shield); wallHp, wallWidth, wallHeight (wall)
//   knockback   impulse speed m/s; coneAngle (radians, half-angle)
//   color/color2/color3   colour language: primary glow, secondary, dark accent (VFX, UI, lights)
//   icon        single glyph used on the hotbar/Grimoire when a rune diagram is not shown
//   cam         {shake 0..1, fov degrees kick} applied to the caster on cast; impacts scale by distance
//   sfx         {cast, travel, impact} audio preset names (AUDIO agent implements each)
//   desc        Grimoire text; hint = cryptic hint shown after repeated fizzles (hidden spells)
//   ai          {role:'attack'|'defend'|'heal'|'mobility'|'control', minRange, maxRange, weight}

export const SPELLS = {
  fireball: {
    id: 'fireball', name: 'Fireball', rune: 'circle', starter: true, type: 'projectile',
    manaCost: 14, cooldown: 0.7, damage: 20, speed: 34, radius: 0.35, life: 3, aoe: 2.6, aoeFalloff: 0.4,
    dot: { status: 'burn', dps: 3, duration: 3 },
    color: '#ff7a2a', color2: '#ffd27a', color3: '#7a1c0a', icon: '🔥',
    cam: { shake: 0.25, fov: 3 }, sfx: { cast: 'fireCast', travel: 'fireLoop', impact: 'fireImpact' },
    desc: 'A roaring bolt of flame. Explodes on impact and leaves the target burning.',
    hint: 'A sun has no corners.',
    ai: { role: 'attack', minRange: 0, maxRange: 40, weight: 1.0 },
  },
  heal: {
    id: 'heal', name: 'Mending Light', rune: 'plus', starter: true, type: 'heal',
    manaCost: 25, cooldown: 6, heal: 30, duration: 1.5,
    color: '#7dff8a', color2: '#eaffb0', color3: '#1f6a3a', icon: '✚',
    cam: { shake: 0, fov: -2 }, sfx: { cast: 'healCast', impact: 'healTick' },
    desc: 'Spirals of living light knit your wounds: 30 health over a moment and a half.',
    hint: 'Two paths cross where the healer stands.',
    ai: { role: 'heal', minRange: 0, maxRange: 999, weight: 1.0 },
  },
  shield: {
    id: 'shield', name: 'Aegis', rune: 'line', starter: true, type: 'shield',
    manaCost: 18, cooldown: 5, shieldHp: 40, duration: 3,
    color: '#6fd0ff', color2: '#d9f6ff', color3: '#1b3f8a', icon: '🛡',
    cam: { shake: 0.05, fov: -1 }, sfx: { cast: 'shieldCast', impact: 'shieldHit' },
    desc: 'A honeycomb barrier that swallows up to 40 damage for three seconds.',
    hint: 'The horizon holds back the sea.',
    ai: { role: 'defend', minRange: 0, maxRange: 999, weight: 1.0 },
  },
  icewall: {
    id: 'icewall', name: 'Ice Wall', rune: 'zigzag', starter: false, type: 'wall',
    manaCost: 25, cooldown: 8, range: 6, duration: 5, wallHp: 90, wallWidth: 6, wallHeight: 3.2, wallThickness: 0.9,
    damage: 8, slow: { factor: 0.55, duration: 2 },
    color: '#9fe8ff', color2: '#ffffff', color3: '#2a5a9a', icon: '❄',
    cam: { shake: 0.3, fov: 1 }, sfx: { cast: 'iceCast', impact: 'iceShatter' },
    desc: 'Jagged ice erupts in front of you, blocking spells and footsteps. Chills anyone it catches.',
    hint: 'Mountains rise and fall, rise and fall.',
    ai: { role: 'defend', minRange: 4, maxRange: 30, weight: 0.6 },
  },
  lightning: {
    id: 'lightning', name: 'Lightning Bolt', rune: 'bolt', starter: false, type: 'hitscan',
    manaCost: 30, cooldown: 3.5, damage: 26, range: 48, slow: { factor: 0.6, duration: 0.8 },
    color: '#c9b6ff', color2: '#ffffff', color3: '#4a2aa8', icon: '⚡',
    cam: { shake: 0.45, fov: 5 }, sfx: { cast: 'boltCast', impact: 'boltImpact' },
    desc: 'Instant. Unerring. A lance of stormlight strikes whatever your eye rests on.',
    hint: 'The last letter falls from the storm.',
    ai: { role: 'attack', minRange: 0, maxRange: 45, weight: 0.9 },
  },
  blink: {
    id: 'blink', name: 'Blink', rune: 'arrow', starter: false, type: 'blink',
    manaCost: 18, cooldown: 4.5, range: 10,
    color: '#b48aff', color2: '#f0d9ff', color3: '#3a1a7a', icon: '➶',
    cam: { shake: 0.1, fov: 12 }, sfx: { cast: 'blinkCast', impact: 'blinkArrive' },
    desc: 'Step through the space between heartbeats and reappear ten paces ahead.',
    hint: 'Point the way and you are already there.',
    ai: { role: 'mobility', minRange: 0, maxRange: 999, weight: 0.7 },
  },
  meteor: {
    id: 'meteor', name: 'Meteor', rune: 'triangle', starter: false, type: 'meteor',
    manaCost: 40, cooldown: 9, damage: 48, aoe: 4.8, aoeFalloff: 0.4, range: 42, delay: 1.4,
    dot: { status: 'burn', dps: 4, duration: 3 }, knockback: 9,
    color: '#ff4a1c', color2: '#ffb35a', color3: '#3a0a0a', icon: '☄',
    cam: { shake: 0.9, fov: 6 }, sfx: { cast: 'meteorCast', travel: 'meteorFall', impact: 'meteorImpact' },
    desc: 'Call a burning star down on the marked ground. Slow to arrive, impossible to ignore.',
    hint: 'Three corners point to the sky that falls.',
    ai: { role: 'attack', minRange: 6, maxRange: 40, weight: 0.7 },
  },
  drain: {
    id: 'drain', name: 'Life Drain', rune: 'spiral', starter: false, type: 'beam',
    manaCost: 30, cooldown: 7, damage: 15, duration: 2, range: 20, lifesteal: 0.6,
    color: '#ff3d7a', color2: '#ffb0c8', color3: '#4a0a2a', icon: '🌀',
    cam: { shake: 0.12, fov: -3 }, sfx: { cast: 'drainCast', travel: 'drainLoop', impact: 'drainEnd' },
    desc: 'A crimson tether siphons your foe\'s vitality into you while you keep them in sight.',
    hint: 'Wind inward, and what is theirs becomes yours.',
    ai: { role: 'attack', minRange: 0, maxRange: 18, weight: 0.8 },
  },
  poisonnova: {
    id: 'poisonnova', name: 'Poison Nova', rune: 'star', starter: false, type: 'nova',
    manaCost: 35, cooldown: 9, damage: 6, aoe: 7.5, duration: 0.55,
    dot: { status: 'poison', dps: 6, duration: 5 },
    color: '#a6ff3d', color2: '#e6ff9a', color3: '#2a4a0a', icon: '✶',
    cam: { shake: 0.35, fov: 4 }, sfx: { cast: 'novaCast', impact: 'poisonTick' },
    desc: 'A ring of venom bursts outward from your feet. Everything it touches withers.',
    hint: 'Five points, one unbroken line, and the air turns sour.',
    ai: { role: 'attack', minRange: 0, maxRange: 6.5, weight: 0.8 },
  },
  windpush: {
    id: 'windpush', name: 'Wind Push', rune: 'swirl', starter: false, type: 'cone',
    manaCost: 20, cooldown: 4, damage: 6, range: 11, coneAngle: 0.6, knockback: 17,
    color: '#d6fff2', color2: '#ffffff', color3: '#3a8a7a', icon: '༄',
    cam: { shake: 0.3, fov: 7 }, sfx: { cast: 'windCast', impact: 'windHit' },
    desc: 'A gale hurls foes and their spells away from you. Mind the island\'s edge.',
    hint: 'The serpent\'s letter carries the gale.',
    ai: { role: 'control', minRange: 0, maxRange: 9, weight: 0.7 },
  },
  mirror: {
    id: 'mirror', name: 'Mirror Reflect', rune: 'vee', starter: false, type: 'mirror',
    manaCost: 25, cooldown: 8, duration: 1.6,
    color: '#ffe9a6', color2: '#ffffff', color3: '#8a6a1a', icon: '◈',
    cam: { shake: 0.08, fov: -2 }, sfx: { cast: 'mirrorCast', impact: 'mirrorReflect' },
    desc: 'For a breath, you are a mirror: spells that strike you fly back at their maker.',
    hint: 'A valley returns every shout.',
    ai: { role: 'defend', minRange: 0, maxRange: 999, weight: 0.6 },
  },
};

export const SPELL_IDS = Object.keys(SPELLS);
export const STARTER_SPELL_IDS = SPELL_IDS.filter((id) => SPELLS[id].starter);
export const HIDDEN_SPELL_IDS = SPELL_IDS.filter((id) => !SPELLS[id].starter);

const byRune = {};
for (const id of SPELL_IDS) byRune[SPELLS[id].rune] = SPELLS[id];

/** Spell cast by a rune id, or null. */
export function spellForRune(runeId) {
  return byRune[runeId] || null;
}
