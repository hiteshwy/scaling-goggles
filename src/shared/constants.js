// Shared constants (client + server). Pure data: no DOM, no three.js.
// Coordinate system: right-handed, Y up, metres. Arena centre = origin, ground y = 0.
// yaw = rotation about +Y in radians, yaw 0 looks down -Z, positive yaw turns LEFT (three.js convention).
// pitch = radians, positive looks UP. Forward vector = (-sin(yaw)*cos(pitch), sin(pitch), -cos(yaw)*cos(pitch)).

export const TICK_RATE = 30;            // server authoritative ticks per second
export const TICK_DT = 1 / TICK_RATE;
export const LOCAL_TICK_RATE = 60;      // offline modes simulate at 60 Hz
export const LOCAL_DT = 1 / LOCAL_TICK_RATE;
export const SNAPSHOT_RATE = 30;
export const INTERP_DELAY_MS = 100;     // remote entities are rendered this far in the past

export const PLAYER_RADIUS = 0.45;
export const PLAYER_HEIGHT = 1.8;
export const EYE_HEIGHT = 1.6;
export const MOVE_SPEED = 6.2;          // m/s ground speed
export const AIR_CONTROL = 0.35;
export const GROUND_ACCEL = 60;         // m/s^2 toward wish velocity
export const GROUND_FRICTION = 10;
export const JUMP_SPEED = 7.2;
export const GRAVITY = 22;
export const STEP_HEIGHT = 0.45;        // max ledge a walker steps up without jumping
export const KILL_Y = -14;              // falling below this = death (floating island)
export const PITCH_LIMIT = 1.45;

export const MAX_HP = 100;
export const MAX_MANA = 100;
export const MANA_REGEN = 9;            // per second
export const FIZZLE_MANA_COST = 5;
export const RESPAWN_TIME = 3;
export const KILL_CREDIT_TIME = 6;      // seconds a damager keeps credit for a ring-out
export const STAFF_OFFSET = { right: 0.32, up: -0.22, forward: 0.7 }; // staff crystal relative to the eye

export const MAX_PLAYERS = 10;
export const ROUNDS_TO_WIN = 2;         // best of 3
export const ROUND_COUNTDOWN = 3;
export const ROUND_END_DELAY = 3.5;
export const ROUND_TIME_LIMIT = 150;

export const TEAM_NONE = 0;
export const TEAM_A = 1;                // "Ember" (warm)
export const TEAM_B = 2;                // "Frost" (cool)

export const DRAW_TIME_SCALE = 0.35;    // offline slow motion while drawing a rune
export const RUNE_CONFIDENCE = 0.75;
export const HINT_AFTER_FIZZLES = 5;

// Cohesive "Small Magic" palette. Use these, never default grey.
export const PALETTE = {
  night: '#141035', dusk: '#2b1f5c', violet: '#5b3fa8', twilight: '#3a4a9c', horizon: '#ff9e6b',
  moon: '#fff1c9', stone: '#8d86a8', stoneDark: '#4a4468', stoneWarm: '#b59f8c', moss: '#5fae5a',
  grass: '#3f9a63', grassLight: '#8fd974', dirt: '#6b4a3c', wood: '#8a5a3c', woodDark: '#4e2f25',
  gold: '#ffcf5c', parchment: '#f3e4c0', ink: '#3b2a20', lantern: '#ffb347', crystal: '#7fe7ff',
  crystalPink: '#ff8ae2', robeBlue: '#3f5bd8', robeRed: '#d8503f', robePurple: '#8a4fd8', robeGreen: '#3fae7a',
  skin: '#f2c6a0', teamA: '#ff8a4a', teamB: '#5ab8ff', hp: '#ff5a6e', mana: '#5aa8ff',
};

export const WIZARD_COLORS = ['#3f5bd8', '#d8503f', '#8a4fd8', '#3fae7a', '#e0a43a', '#d85aa8', '#3fb8c8', '#9a7a5a', '#6a7ae8', '#c84a4a'];
export const BOT_NAMES = ['Merrow', 'Thistle', 'Oswin', 'Brindle', 'Quill', 'Hazel', 'Fennick', 'Marrow', 'Sable', 'Wick', 'Juniper', 'Ember'];
