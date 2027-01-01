// Arena layout: the single source of truth for BOTH the visuals (MODEL agent) and the collision/sim (SPELL agent).
// "The Sunken Observatory": a ruined temple on a floating island at twilight.
// Units are metres, ground is y = 0, the island is a disc of radius ARENA.radius around the origin.
// North = -Z. Everything here is plain data + pure helpers (no DOM, no three.js).

const TAU = Math.PI * 2;

function ring(count, radius, phase, fn) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const a = phase + (i / count) * TAU;
    out.push(fn(Math.sin(a) * radius, -Math.cos(a) * radius, a, i));
  }
  return out;
}

// Inner colonnade: 8 pillars on a ring of radius 10. Alternating intact (tall cover) and broken (low cover).
const colonnade = ring(8, 10, TAU / 16, (x, z, a, i) => ({
  type: 'cyl', tag: i % 2 === 0 ? 'pillar' : 'brokenPillar', x, z, r: 0.75, h: i % 2 === 0 ? 5.2 : 1.25 + (i % 3) * 0.35, seed: i,
}));

export const ARENA = {
  name: 'The Sunken Observatory',
  radius: 24,            // walkable island radius; beyond it wizards fall (ring-out)
  visualRadius: 26.5,    // the mesh may extend this far with an irregular rocky rim
  islandDepth: 16,       // how far the rocky underside tapers below the ground

  // Raised temple dais in the north with a stair ramp on its south side.
  dais: { x: 0, z: -15, r: 6, h: 1.2 },
  stairs: { x: 0, zTop: -9.2, zBottom: -6.2, halfWidth: 2.6, steps: 5 }, // ramp from dais height (zTop) to 0 (zBottom)

  // Glowing rune circles (decor + gameplay landmarks). The centre one is the duel circle.
  runeCircles: [
    { x: 0, z: 0, r: 5.0, color: '#7fe7ff' },
    { x: 0, z: -15, r: 3.2, color: '#ffcf5c' },
    { x: -15, z: 9, r: 2.2, color: '#ff8ae2' },
    { x: 15, z: 9, r: 2.2, color: '#9dff8a' },
  ],

  // Solid colliders. cyl: {x,z,r,h}. box: {x,z,hw,hd,rot,h} (hw/hd = half extents, rot = yaw radians).
  // All bases sit on the local ground height. h = top height above that base.
  colliders: [
    ...colonnade,
    // South gate arch (legs are solid, you walk under the lintel).
    { type: 'cyl', tag: 'archLeg', x: -2.6, z: 16, r: 0.8, h: 5.6, arch: 'south' },
    { type: 'cyl', tag: 'archLeg', x: 2.6, z: 16, r: 0.8, h: 5.6, arch: 'south' },
    // East and west side arches.
    { type: 'cyl', tag: 'archLeg', x: 17, z: -2.4, r: 0.7, h: 4.8, arch: 'east' },
    { type: 'cyl', tag: 'archLeg', x: 17, z: 2.4, r: 0.7, h: 4.8, arch: 'east' },
    { type: 'cyl', tag: 'archLeg', x: -17, z: -2.4, r: 0.7, h: 4.8, arch: 'west' },
    { type: 'cyl', tag: 'archLeg', x: -17, z: 2.4, r: 0.7, h: 4.8, arch: 'west' },
    // Ruined wall segments (mossy stone, chest-to-head-high cover).
    { type: 'box', tag: 'wall', x: -11.5, z: 8.5, hw: 2.6, hd: 0.5, rot: 0.6, h: 2.4 },
    { type: 'box', tag: 'wall', x: 11.5, z: 8.5, hw: 2.6, hd: 0.5, rot: -0.6, h: 2.4 },
    { type: 'box', tag: 'wall', x: -12.5, z: -8, hw: 2.2, hd: 0.5, rot: -0.5, h: 1.9 },
    { type: 'box', tag: 'wall', x: 12.5, z: -8, hw: 2.2, hd: 0.5, rot: 0.5, h: 1.9 },
    { type: 'box', tag: 'wall', x: 0, z: 7.2, hw: 1.8, hd: 0.45, rot: 0, h: 1.3 },
    // Guardian statues flanking the dais (stand on the dais).
    { type: 'cyl', tag: 'statue', x: -4.2, z: -17.2, r: 0.9, h: 4.2 },
    { type: 'cyl', tag: 'statue', x: 4.2, z: -17.2, r: 0.9, h: 4.2 },
    // Braziers.
    { type: 'cyl', tag: 'brazier', x: -3.6, z: -5.4, r: 0.55, h: 1.5 },
    { type: 'cyl', tag: 'brazier', x: 3.6, z: -5.4, r: 0.55, h: 1.5 },
    { type: 'cyl', tag: 'brazier', x: -6.2, z: 13.5, r: 0.55, h: 1.5 },
    { type: 'cyl', tag: 'brazier', x: 6.2, z: 13.5, r: 0.55, h: 1.5 },
    // Giant crystal clusters.
    { type: 'cyl', tag: 'crystal', x: -19, z: -9, r: 1.3, h: 3.6, color: '#7fe7ff' },
    { type: 'cyl', tag: 'crystal', x: 19.5, z: -8, r: 1.1, h: 3.0, color: '#ff8ae2' },
    { type: 'cyl', tag: 'crystal', x: -9, z: 19, r: 1.0, h: 2.6, color: '#b48aff' },
    { type: 'cyl', tag: 'crystal', x: 10, z: 19.5, r: 1.2, h: 3.2, color: '#7fe7ff' },
  ],

  // Decorative only (no collision).
  lanterns: [ // hanging lanterns: world position of the lantern body
    { x: 0, y: 4.3, z: 16 }, { x: 17, y: 3.6, z: 0 }, { x: -17, y: 3.6, z: 0 },
    { x: -7.6, y: 3.4, z: -6.4 }, { x: 7.6, y: 3.4, z: -6.4 }, { x: -9.5, y: 3.2, z: 3.5 }, { x: 9.5, y: 3.2, z: 3.5 },
  ],
  water: [{ x: -15.5, z: 9, r: 3.6 }],                 // shallow reflecting pool (walkable, no effect)
  lava: [{ x: 15.5, z: -14.5, r: 2.6, dps: 14 }],      // lava fissure: burns anyone standing in it
  floatingRocks: [ // small islets drifting around the arena (decor, out of reach)
    { x: -34, y: 6, z: -12, s: 5 }, { x: 36, y: 3, z: 8, s: 6.5 }, { x: 10, y: 10, z: -40, s: 8 },
    { x: -22, y: -4, z: 34, s: 4.5 }, { x: 30, y: 12, z: -30, s: 4 }, { x: -40, y: 9, z: 20, s: 7 },
    { x: 4, y: -2, z: 42, s: 5.5 },
  ],

  // Spawn points (feet position) on a ring, each faces the centre. Index order alternates sides for fair duels.
  spawns: [0, 5, 2, 7, 4, 9, 1, 6, 3, 8].map((i) => {
    const a = (i / 10) * TAU + 0.31;
    const x = Math.sin(a) * 17.5;
    const z = -Math.cos(a) * 17.5;
    return { x, y: 0, z, yaw: Math.atan2(x, z) }; // yaw that looks at the origin
  }),
  duelSpawns: [{ x: 0, y: 0, z: 12, yaw: 0 }, { x: 0, y: 0, z: -4.5, yaw: Math.PI }],

  // Training / tutorial anchor points.
  training: {
    player: { x: 0, y: 0, z: 11, yaw: 0 },
    dummies: [{ x: -4, z: 1 }, { x: 0, z: -1 }, { x: 4, z: 1 }],
    movingTrack: { x1: -7, z1: -3.5, x2: 7, z2: -3.5 },
    shieldDummy: { x: 0, z: 4.2 },
    turret: { x: 0, z: -2.5 },
  },

  // Menu backdrop camera orbit.
  menuCamera: { radius: 31, height: 9, lookY: 2.2, speed: 0.045 },
};

/** Walkable ground height at (x, z). Returns -Infinity outside the island (nothing to stand on). */
export function groundHeight(x, z) {
  if (x * x + z * z > ARENA.radius * ARENA.radius) return -Infinity;
  const d = ARENA.dais;
  const dx = x - d.x;
  const dz = z - d.z;
  if (dx * dx + dz * dz <= d.r * d.r) return d.h;
  const s = ARENA.stairs;
  if (Math.abs(x - s.x) <= s.halfWidth && z >= s.zTop - 0.6 && z <= s.zBottom) {
    const t = (z - s.zTop) / (s.zBottom - s.zTop);
    return d.h * (1 - Math.min(1, Math.max(0, t)));
  }
  return 0;
}

export function isOnIsland(x, z) {
  return x * x + z * z <= ARENA.radius * ARENA.radius;
}

/** Index of the lava pool at (x, z), or -1. */
export function lavaAt(x, z) {
  for (let i = 0; i < ARENA.lava.length; i++) {
    const l = ARENA.lava[i];
    const dx = x - l.x;
    const dz = z - l.z;
    if (dx * dx + dz * dz <= l.r * l.r) return i;
  }
  return -1;
}
