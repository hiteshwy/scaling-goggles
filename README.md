# RUNE DUEL

A first-person 3D spellcasting duel for the browser. You cast by **drawing runes** on screen: a circle throws a
Fireball, a plus heals, a line raises a shield, and eight more runes are hidden for you to discover.

- Client: plain ES modules + three.js 0.170.0 (vendored in `vendor/`, no bundler, no CDN, no asset downloads).
- Server: Node.js + Socket.IO, authoritative at 30 ticks/s, for 2-10 player multiplayer.
- Everything is generated in code: models, shaders, particles, UI art, music and sound.

## Run it

Requires Node.js 18 or newer.

```bash
npm install
npm start            # game + multiplayer server on http://localhost:3000  (PORT=8080 npm start to change)
```

Client only (Tutorial, Training and Bot Match work; Multiplayer shows a friendly "server unreachable" message):

```bash
npm run dev          # static server on http://localhost:8080
```

Any static host works for the client (serve the repo root). Opening `index.html` from `file://` does not work
because browsers block ES modules there. To point a statically hosted client at a server elsewhere, set
`serverUrl` in the saved settings (`localStorage['runeduel.v1'].settings.serverUrl`, e.g. `https://duel.example.com`).

`vendor/` is committed; `npm run vendor` regenerates it from `node_modules/three`.

## Controls

| Action | PC | Mobile |
|---|---|---|
| Move | WASD / arrow keys | Left virtual joystick |
| Look | Mouse (click the game to lock the pointer) | Drag on the right side |
| Jump | Space | Jump button |
| Draw a rune | Hold right mouse, left mouse or Q, move the mouse, release to cast | Tap or hold Cast, draw anywhere, lift to cast |
| Grimoire | B or the book icon | Book icon |
| Scoreboard | Tab (hold) | |
| Fullscreen | F or the fullscreen button | Fullscreen button (also requested on first tap) |
| Pause | Esc or the menu icon | Menu icon |

While you draw, time slows down (offline modes) and the camera is steadied. Aim with the crosshair: projectiles
leave the staff crystal toward whatever the crosshair is on. A shape the recognizer does not know fizzles and
costs a little mana. Settings (sensitivity, FOV, volumes, graphics quality, FPS counter, left-handed layout,
haptics) are in the main menu and the pause menu.

## Modes

- **Tutorial**: the guide orb Lumen teaches Fireball, Heal and Shield, then a practice duel. Skippable, replayable.
- **Training Grounds**: sandbox with static, moving and shielding dummies, infinite mana and no cooldowns
  (toggleable), a live readout of the recognizer's top 3 guesses, "reveal all spells" and reset.
- **Bot Match**: 1v1 duel or free-for-all with up to 4 bots, Easy / Medium / Hard, best of 3. Bots use the same
  mana, cooldowns and spell rules as you.
- **Multiplayer**: Quick Match or a 4-letter room code, lobby with ready states, free-for-all or two teams,
  optional bot fill.

## Spells

Starter spells: **Fireball** (circle), **Mending Light** (plus), **Aegis** (horizontal line or shallow arc).
Eight more are hidden. Experiment with zigzags, stars, spirals and letters; after five failed casts in a row the
Grimoire gives you a cryptic hint. Progress is saved in `localStorage`.

## Project layout

```
index.html            client entry (loads src/main.js)
server.js             static file server + authoritative multiplayer server
src/shared/           isomorphic game rules: spells.js (spell table), runes.js, arena.js, world.js, match.js, ai.js
src/gfx/              renderer, toon/glow/water/lava shaders, sky, post-processing, light pool
src/models/           procedural models: arena, first-person hands + staff, wizards, dummies
src/vfx/              particles, trails and every spell effect
src/gesture/          rune recognizer and the drawing ribbon    src/input/   keyboard, mouse, touch
src/ui/               HUD, menus, Grimoire, settings            src/audio/   WebAudio music and SFX
src/perf/             pools, fixed stepper, adaptive quality    src/net/     client prediction, interpolation, rooms
src/modes/            tutorial, training, bot match, multiplayer
docs/CONTRACT.md      module interfaces, event names and performance budgets
```

## How to add a spell

Spells are data. One entry in `src/shared/spells.js` is enough for the simulation, bots, HUD, Grimoire, default
VFX and a fallback sound.

1. **Pick or add a rune** in `src/shared/runes.js` (`RUNES`). A rune is one or more polylines in a unit box
   (x right, y down). Each rune casts exactly one spell.

   ```js
   hook: { id: 'hook', name: 'Hook', strokes: [[[0.2, 0.05], [0.2, 0.75], [0.5, 0.95], [0.8, 0.75]]] },
   ```

   The recognizer builds its templates from `RUNES`; for a shape that people draw in several ways, add sloppy
   variants in `src/gesture/recognizer.js`, then run `node scripts/test-gesture.mjs` to check it does not collide
   with an existing rune.

2. **Add the table entry** in `src/shared/spells.js`. `type` selects the behaviour the simulation already
   implements: `projectile`, `heal`, `shield`, `wall`, `hitscan`, `blink`, `meteor`, `beam`, `nova`, `cone`,
   `mirror`. The schema is documented at the top of the file.

   ```js
   frostbolt: {
     id: 'frostbolt', name: 'Frost Bolt', rune: 'hook', starter: false, type: 'projectile',
     manaCost: 16, cooldown: 1.2, damage: 14, speed: 40, radius: 0.3, life: 3, aoe: 1.5, aoeFalloff: 0.5,
     slow: { factor: 0.6, duration: 2 },
     color: '#9fe8ff', color2: '#ffffff', color3: '#2a5a9a', icon: '❄',
     cam: { shake: 0.2, fov: 2 }, sfx: { cast: 'iceCast', impact: 'iceShatter' },
     desc: 'A shard of winter that slows whatever it strikes.',
     hint: 'A fisherman\'s friend, drawn in ice.',
     ai: { role: 'attack', minRange: 0, maxRange: 40, weight: 0.9 },
   },
   ```

   That is a working spell: it is castable, validated by the server, used by bots (through the `ai` block),
   listed in the Grimoire as undiscovered, and drawn with a generic orb, trail and impact in its colours.

3. **Optional polish.** Give a projectile its own look by adding an entry to `STYLES` in
   `src/vfx/spells/projectile.js`. Reuse any sound preset name from `src/audio/sfx.js` in `sfx`, or add a new
   preset there; unknown names fall back to a soft generic blip rather than failing.

4. **A new behaviour** (a `type` that does not exist yet) needs code in `src/shared/world.js` (`castSpell`) and
   an effect in `src/vfx/spells/`. Cover it in `scripts/test-sim.mjs`.

## How to add or replace a model

All models are procedural and live in `src/models/`. Each builder returns a `group` plus the methods listed in
`docs/CONTRACT.md` section 7.

- **New arena prop:** add its position to `src/shared/arena.js` (in `colliders` if it should block movement and
  spells, so the visuals and the collision stay in one place), then build the mesh in `src/models/ruins.js` or
  `temple.js` with the helpers in `src/models/geo.js` (lathe, bevelled prisms, vertex-colour gradients and baked
  ambient occlusion). Merge static geometry per material so the arena stays within its draw-call budget.
- **New character or dummy:** add a builder next to `wizard.js` / `dummy.js` and expose it from
  `src/models/index.js`. Share geometry and materials between instances; the game pools them.
- **Use a glTF file instead:** `models.tryLoadGLB(url)` loads a `.glb` with GLTFLoader (meshopt supported) and
  resolves to `null` on any failure, so always keep the procedural mesh as the fallback:

  ```js
  const glb = await models.tryLoadGLB('assets/wizard.glb');
  const visual = glb ? glb.scene : models.buildWizard({ color }).group;
  ```

  DRACO-compressed files also need the decoder copied to `vendor/three/addons/libs/draco/`.

Preview models without starting the game: `npm run dev`, then open
`/dev/models.html?view=arena|rig|wizard|dummies&gfx=1`. `/dev/vfx.html?fx=<spell>` and `/dev/ui.html?screen=<name>`
do the same for effects and screens.

## Graphics quality

Low / Medium / High tiers (`src/core/quality.js`) set resolution cap, shadows, bloom, FXAA, particle counts and
grass density. On **Auto** the game watches frame time and lowers the render resolution first, then the tier,
and raises them again after a stable period. Switching tiers does not recompile shaders.

## Tests

```bash
npm test                   # simulation, bots, recognizer, modes, networking, audio, adaptive quality (Node)
node scripts/e2e.mjs       # boots the real game in headless Chrome against the real server
node scripts/e2e-tutorial.mjs   # plays the whole tutorial and casts sloppy circle / plus / line strokes
node scripts/e2e-net.mjs        # two browsers join one room by code; unreachable-server message
node scripts/e2e-mobile.mjs     # phone viewports: overlap and clipping checks, touch casting
node scripts/e2e-feel.mjs       # game-feel events fire in a scripted bot match
node scripts/e2e-soak.mjs       # repeated 4-bot matches: listeners, pools and GPU resources stay flat
node scripts/shot.mjs /index.html out.png --wait 9000   # screenshot + console errors for any page
```

The browser scripts expect Chrome at `/usr/local/bin/google-chrome`; set `CHROME=/path/to/chrome` otherwise.

## Known limitations

- Frame rate has only been exercised in headless Chrome with software rendering; it has not been profiled on
  phones or on a GPU, so the 60 / 120 FPS targets are unmeasured.
- Recognition accuracy was tuned on generated sloppy strokes, not on recordings of real players.
- No glTF assets ship with the game; the GLB path is an optional override.
- iOS Safari has no Fullscreen API for pages: add the game to the home screen for a fullscreen view.
- Room state lives in server memory: one process, no persistence, no matchmaking across servers.
