# RUNE DUEL: Architecture Contract (v1)

Every agent follows this exactly. If something is unspecified, choose the simplest thing that satisfies it and
document it in your module's header comment. Never edit a file you do not own; if another module's contract is
wrong for you, adapt on your side and report the mismatch in your final report.

## 0. Ground rules

- Plain ES modules, no bundler, no TypeScript, no external network requests at runtime (no CDN, no web fonts).
- three.js is pinned at **0.170.0**, vendored in `/vendor/three`. Import as `import * as THREE from 'three'` and
  `import { X } from 'three/addons/...'` (import map in `index.html`). Available addons: `postprocessing/`,
  `shaders/`, `utils/` (BufferGeometryUtils), `math/`, `loaders/GLTFLoader.js`, `loaders/DRACOLoader.js`,
  `libs/meshopt_decoder.module.js`.
- `src/shared/**` is **isomorphic**: runs in the browser and in Node (server). No DOM, no three.js, no `window`.
- Coordinates: right-handed, **Y up**, metres. Ground y=0, arena centre at the origin, north = -Z.
  `yaw` = radians about +Y, yaw 0 looks down -Z, positive turns left. `pitch` positive looks up.
  Forward = `(-sin(yaw)cos(pitch), sin(pitch), -cos(yaw)cos(pitch))`. Entity `pos` is the FEET position.
- No allocations in per-frame code paths (reuse vectors/arrays/objects). Pool everything that spawns at runtime.
- Never add or remove lights at runtime, never change material `defines` at runtime (both recompile shaders).
- Zero console errors/warnings. No `TODO`, no placeholders, no stubs: everything complete.
- Every module exposes `dispose()` where it holds listeners/GPU resources, and registers bus listeners through
  a `bus.scope()` so they can be dropped.
- Style: 2 spaces, semicolons, single quotes, brief intent-only comments.
- Art direction "Small Magic": stylised, hand-painted, cozy-but-epic. Soft toon shading, chunky readable
  silhouettes, warm glowing magic against deep twilight blues/purples. Use `PALETTE` from
  `src/shared/constants.js`. No flat default grey anywhere. Magic is the brightest thing on screen
  (emissive colours > 1.0 in linear HDR so the luminance-threshold bloom picks up only magic).
- Dev/test harness pages go in `dev/<module>*.html`; screenshots via
  `node scripts/shot.mjs /dev/x.html .shots/x.png --wait 3000 [--eval "..."] [--mobile --w 740 --h 360]`
  (headless Chrome, software WebGL2: slow, so judge correctness/looks, not FPS). Look at your screenshots.

## 1. File ownership

| Path | Owner |
|---|---|
| `index.html`, `docs/CONTRACT.md`, `src/core/{bus,save,quality}.js`, `src/shared/{constants,arena,runes,spells}.js`, `scripts/*` | ARCHITECT (read-only for others; SPELL agent may tune numbers in `spells.js`) |
| `src/gfx/**` | GFX |
| `src/models/**` | MODEL |
| `src/vfx/**` | VFX |
| `src/gesture/**`, `src/input/**`, `css/input.css` | GESTURE |
| `src/shared/{world,movement,match,collision}.js` (+ helpers in `src/shared/sim/`) | SPELL |
| `src/shared/ai.js` | AI |
| `server.js`, `src/net/**` | NET |
| `src/modes/tutorial.js`, `src/modes/training.js` | TUTORIAL |
| `src/ui/**`, `css/ui.css` | UI |
| `src/audio/**` | AUDIO |
| `src/perf/**` | PERF |
| `src/main.js`, `src/game.js`, `src/modes/{botmatch,multiplayer}.js`, `src/render/**`, `README.md` | INTEGRATOR |

DOM layers (already in `index.html`): `canvas#game` (z0), `#gesture-layer` (z5, GESTURE draws its ribbon canvas
here), `#ui-root` (z10, UI builds everything inside; HUD is pointer-events none except buttons; menus sit above
the touch layer using z-index >= 30 inside their own stacking via `position:fixed`), `#touch-layer` (z20, INPUT
builds joystick/buttons here), `#boot` (static loading screen, UI's `setLoading` drives `#boot-fill`/`#boot-msg`
and hides it with class `hidden`).

## 2. Core services (already written, read them)

- `src/core/bus.js`: `bus.on(type, fn) -> off`, `bus.emit(type, payload)`, `bus.scope() -> {on, emit, dispose}`.
- `src/core/save.js`: `settings` (live object), `save.setSetting(key, value)` (emits `settings:changed`),
  `save.isDiscovered(id)`, `save.discover(id)` (emits `progress:discovered`), `save.progress`,
  `save.setTutorialDone(b)`, `save.addStats({...})`, `save.resetProgress()`.
- `src/core/quality.js`: `QUALITY_TIERS`, `QUALITY_ORDER`, `BUDGETS`, `isMobileDevice()`, `defaultTierName()`.
- `src/shared/constants.js`, `arena.js` (layout + `groundHeight`, `isOnIsland`, `lavaAt`), `runes.js`
  (`RUNES`, `runePointAt`, `runeSvgPath`), `spells.js` (`SPELLS`, `spellForRune`, id lists).

## 3. Simulation (SPELL agent): `src/shared/world.js`, `movement.js`, `match.js`

The same `World` runs offline in the browser (60 Hz) and on the server (30 Hz).

### WorldView (read interface; `World` and the net client replica both satisfy it)
```
view.time            seconds
view.localId         id of the local player's entity (set by the game) or null
view.entities        Map<id, Entity>
view.projectiles     Map<id, Projectile>
view.zones           Map<id, Zone>
view.beams           Map<id, Beam>
```
```
Entity  { id, name, kind:'wizard'|'dummy', isBot, team, color:'#hex',
          pos:{x,y,z}, vel:{x,y,z}, yaw, pitch, onGround, alive,
          hp, maxHp, mana, maxMana,
          cooldowns: { [spellId]: secondsRemaining },
          shieldHp, shieldTime,         // Aegis (0 when down)
          mirrorTime,                   // Mirror Reflect remaining
          healTime, healRate,           // heal over time remaining / hp per second
          burnTime, burnDps, poisonTime, poisonDps, slowTime, slowFactor,
          castAnim,                     // seconds since last cast (for animation), large when idle
          lastSpellId, lastDamagerId, lastDamageTime,
          damageMult, damageTakenMult, invulnerable, frozen (no movement), noRegen,
          stats: { casts, hits, damageDealt, damageTaken, kills, deaths, healed, fizzles },
          input: { mx, mz, jump, yaw, pitch } }
Projectile { id, spellId, ownerId, team, pos:{x,y,z}, vel:{x,y,z}, radius, age, life }
Zone    { id, kind:'icewall'|'meteor'|'nova', spellId, ownerId, team, pos:{x,y,z}, yaw,
          radius, width, height, thickness, age, duration, delay, hp, maxHp }
Beam    { id, spellId, casterId, targetId, age, duration }
```
### World API
```
new World({ emit(type, payload), rules })   rules = { infiniteMana, noCooldowns, friendlyFire, teams }
world.rules                                 mutable
world.addEntity({ id?, name, kind, isBot, team, color, pos, yaw, maxHp?, ...flags }) -> Entity
world.removeEntity(id)
world.setInput(id, { mx, mz, jump, yaw, pitch })     mx: strafe right +, mz: forward +, both -1..1
world.castSpell(id, spellId, aim?, opts?) -> { ok, reason? }   reason: 'mana'|'cooldown'|'dead'|'unknown'
       aim = { origin:{x,y,z}, dir:{x,y,z} } (default: eye + yaw/pitch); opts = { rewindMs } for lag comp
world.fizzle(id)                                     failed rune: small mana loss + w:fizzle
world.canCast(id, spellId) -> { ok, reason? }
world.step(dt)
world.respawn(id, {x,y,z,yaw})                       full hp/mana, clears statuses and cooldowns
world.clearTransient()                               removes projectiles, zones, beams
world.raycast(origin, dir, maxDist, ignoreId) -> { hit, dist, point:{x,y,z}, entityId|null, kind:'entity'|'world'|'zone'|'none' }
world.lineOfSight(idA, idB) -> boolean
world.aimRay(id, out?) -> { origin, dir }            eye ray of an entity
world.staffTip(id, out?) -> {x,y,z}                  where projectiles leave (eye + STAFF_OFFSET)
world.recordHistory() / rewind support               internal, used by opts.rewindMs
```
`movement.js`: `stepMovement(entity, input, dt)` pure (used for client prediction); handles accel/friction,
gravity, jump, slow status, knockback velocity, collision with `ARENA.colliders`, the dais/stairs
(`groundHeight` + `STEP_HEIGHT`), ice walls (passed in as an optional list) and falling off the island.
Projectiles leave from `staffTip` and fly toward the point the eye ray hits (convergent aim).

### World events (`emit`): all positions are plain `{x,y,z}`; payloads are fresh objects (safe to keep)
```
w:cast       { casterId, spellId, origin, dir }
w:fizzle     { casterId }
w:projSpawn  { id, spellId, ownerId, pos, vel }
w:projHit    { id, spellId, ownerId, pos, normal, targetId|null, kind:'entity'|'world'|'shield'|'wall'|'reflect'|'expire' }
w:zoneSpawn  { id, kind, spellId, ownerId, pos, yaw, radius, width, height, duration, delay }
w:zoneHit    { id, kind, pos, amount }                (ice wall chipped)
w:zoneEnd    { id, kind, spellId, pos, reason:'expire'|'destroyed'|'impact' }   (meteor impact = 'impact')
w:beam       { casterId, spellId, from, to, targetId|null }                    (instant: lightning)
w:beamStart  { id, spellId, casterId, targetId, duration } / w:beamEnd { id, spellId, casterId, targetId }
w:damage     { targetId, sourceId, spellId, amount, absorbed, pos, hpAfter, kind:'direct'|'dot'|'lava'|'fall' }
w:heal       { targetId, sourceId, amount, hpAfter }
w:shield     { targetId, kind:'shield'|'mirror', on }
w:shieldHit  { targetId, kind:'shield'|'mirror', amount, pos, broken }
w:status     { targetId, status:'burn'|'poison'|'slow', on }
w:blink      { id, from, to }
w:knockback  { targetId, sourceId }
w:cone       { casterId, spellId, origin, dir, range, angle }
w:nova       { casterId, spellId, pos, radius, duration }
w:death      { targetId, killerId|null, spellId|null, pos, ringOut }
w:respawn    { id, pos }
```
### Match (`match.js`)
`new Match({ world, emit, mode:'duel'|'ffa'|'teams', roundsToWin, getSpawn })` with `start()`, `update(dt)`,
`state` (`'countdown'|'playing'|'roundEnd'|'matchEnd'`), `scores` (Map id/team -> rounds won), `round`.
Round = last wizard/team standing (no respawn within a round). Events:
```
m:countdown  { n }            (3,2,1 then 0 = "Duel!")
m:roundStart { round }
m:roundEnd   { round, winnerId|null, winnerTeam|null, scores:[{id|team, name, wins}] }
m:matchEnd   { winnerId|null, winnerTeam|null, scores, stats:{ [entityId]: Entity.stats } }
m:lastKill   { targetId, killerId }   (final kill of a round: triggers slow motion)
```

## 4. Bots (AI agent): `src/shared/ai.js` (isomorphic)
`createBot(world, entityId, difficulty:'easy'|'medium'|'hard'|'tutorial', opts?) -> { update(dt), dispose() }`.
Bots only call `world.setInput` and `world.castSpell` (same mana/cooldowns as players, no cheating), with
human-like reaction delay, aim error and a per-cast "drawing time". `opts.allowedSpells` restricts spells.

## 5. Net (NET agent): `server.js`, `src/net/client.js`
Server: Node http static file server (serves the repo root) + Socket.IO, authoritative `World` + `Match` at 30
ticks/s per room. `createNetClient({ bus, settings }) -> net`:
```
net.connect() -> Promise (rejects with a friendly Error if unreachable; loads /socket.io/socket.io.js dynamically)
net.quickMatch(), net.createRoom(opts), net.joinRoom(code), net.leaveRoom()
net.setReady(bool), net.setOption(key, value) (host: mode 'ffa'|'teams', botFill, botDifficulty), net.setTeam(t), net.startMatch()
net.sendInput(input, dt)        every local tick; client prediction + reconciliation handled inside
net.castSpell(spellId, aim)     net.fizzle()
net.update(dt)                  advances interpolation; keeps net.view current
net.view (WorldView), net.localId, net.connected, net.inMatch, net.ping
net.disconnect(), net.dispose()
```
Bus events: `net:status {state:'connecting'|'connected'|'error'|'disconnected', message}`,
`net:lobby {code, hostId, selfId, mode, botFill, botDifficulty, players:[{id,name,ready,team,isBot,color}]}`,
`net:matchStart {localId}`, `net:matchEnd`, and it re-emits the server's `w:*` / `m:*` events on the bus.

## 6. GFX: `src/gfx/index.js`
```
createGfx({ canvas, settings }) -> gfx
gfx.renderer, gfx.scene, gfx.camera (PerspectiveCamera), gfx.uniforms.uTime ({value})
gfx.mats = { toon(opts), glow(opts), water(opts), lava(opts), rune(opts), foliage(opts) }   (see below)
gfx.sky                                   stylised sky dome (gradient, stars, clouds, giant moon); follows the camera
gfx.lights = { key, hemi }                key directional light with tuned soft shadows over the arena
gfx.lightPool.acquire({ color, intensity, distance, x, y, z, ttl?, decay? }) -> handle|null
gfx.lightPool.release(handle); handle.set(x,y,z); handle.intensity = n   (fixed pool of BUDGETS.maxPointLights)
gfx.setQuality(tierName)                  applies QUALITY_TIERS[tier] without recompiling shaders where possible
gfx.setResolutionScale(s)                 adaptive resolution inside the tier
gfx.quality                               current tier object
gfx.resize()                              call on resize/orientation change (also self-listens)
gfx.setFov(deg)
gfx.fx = { chroma: 0..1, vignette: 0..1 extra, lowHp: 0..1 (red pulse), drawMode: 0..1 (cool desaturate),
           flash: 0..1, saturation: 1 }   plain numbers the game writes each frame; gfx reads them in render
gfx.warmUp(onProgress(0..1)) -> Promise   compiles every material in the scene (renderer.compileAsync) + renders once
gfx.render(dt, time)                      updates uTime, sky, post, renders
gfx.info() -> { drawCalls, triangles, geometries, textures }
gfx.dispose()
```
Material factories (all return THREE.Material; all support `vertexColors` multiplied in as baked AO/gradient):
`toon({ color, vertexColors=true, rimColor, rimPower, rimStrength, emissive, emissiveIntensity, steps=3,
sway=0 (cloth/grass vertex sway amount, uses uTime + position), side, transparent, opacity })`,
`glow({ color, intensity=2, flow=0 (animated emissive flow speed), fresnel=0, additive=true, opacity })`,
`water({ color, color2 })`, `lava({ color, color2 })`, `rune({ color, intensity })` (animated glowing rune ring,
uv-based), `foliage({ color, color2 })` (grass tufts with wind). Post: bloom (luminance threshold ~1.0, HDR
half-float), vignette, colour grade, FXAA, chromatic aberration on hits; disabled passes per tier.

## 7. Models (MODEL agent): `src/models/index.js`
All procedural, authored multi-part meshes (lathe/extrude/tube/bevelled), vertex-colour AO + gradients, merged
with `mergeGeometries` into few draw calls, instanced where repeated. Optional GLB override via
`tryLoadGLB(url)` with the procedural mesh as the always-present fallback.
```
createModels({ mats, quality }) -> models          mats = gfx.mats (use an internal MeshToonMaterial fallback if absent)
models.buildArena(ARENA) -> { group, update(dt, time), setQuality(tier),
        anchors: { lanterns:[{x,y,z}], braziers:[{x,y,z}], crystals:[{x,y,z,color}], runeCircles:[...] } }
models.buildFirstPersonRig() -> { group (attach to camera), crystal (Object3D at the staff crystal),
        update(dt, time, { moveSpeed, drawing, drawX, drawY (-1..1 screen), onGround }),
        playCast(spellColor), playRecoil(strength), playFizzle(), setCrystalColor(hex), setVisible(b) }
models.buildWizard({ color, accent }) -> { group (origin at feet), staffTip (Object3D), headHeight,
        update(dt, time, { speed, castAnim, alive, drawing }), playCast(), playHit(), setDead(bool),
        setColor(hex), setLod(level 0|1|2), dispose() }
models.buildDummy(kind:'static'|'moving'|'shield'|'turret') -> { group, update(dt, time), playHit(), setDead(bool), dispose() }
models.dispose()
```
Wizards/dummies must be poolable (10+ on screen): share geometry + materials between instances.

## 8. VFX: `src/vfx/index.js`
Owns every spell visual, including spell object meshes (orbs, ice wall, meteor rock, shield dome).
```
createVfx({ gfx, bus, getView, quality }) -> vfx
vfx.update(dt, time)        syncs with getView(): projectiles, zones, beams, shields/statuses on entities
vfx.prewarm()               instantiates every pooled effect once (invisible) so gfx.warmUp compiles all shaders
vfx.setAmbient(anchors)     ambient embers (braziers), fireflies, pollen, lantern/crystal glow sprites
vfx.setLocalRig(rig)        first-person rig, so local casts originate at rig.crystal
vfx.setQuality(tier), vfx.clear() (drop all live effects, e.g. leaving a mode), vfx.dispose()
vfx.fizzle(pos), vfx.discoveryBurst(color)   direct calls for non-world effects
```
Subscribes to `w:*` events itself. Emits screen-feedback requests (the game applies them):
`fx:shake {amount 0..1}`, `fx:fov {kick deg}`, `fx:flash {color, alpha}`, `fx:chroma {amount}`.
Particles: one or two global instanced/Points systems with custom shaders, soft sprites from a canvas atlas,
additive blending, pooled, zero allocations per frame. Dynamic lights only through `gfx.lightPool`.

## 9. Gesture + Input (GESTURE agent): `src/gesture/index.js`, `src/input/index.js`
```
createGesture({ layer: #gesture-layer, bus }) -> gesture
gesture.begin()                         enter draw mode (clears, shows ribbon canvas)
gesture.addPoint(x, y)                  CSS px; continues the current stroke
gesture.penUp()                         ends the current stroke (multi-stroke runes)
gesture.end() -> Result                 recognises, emits `gesture:result`, fades the ribbon
gesture.cancel(), gesture.update(dt), gesture.active
gesture.recognize(strokes) -> Result    pure: strokes = [[{x,y},...],...]
gesture.showGhost(runeId, { loop }) / gesture.hideGhost()    tutorial ghost trail demonstrating a rune
gesture.livePeek() -> Result|null       recognition of the in-progress stroke (training pad top-3)
Result = { runeId|null, score 0..1, ok (score >= RUNE_CONFIDENCE && long enough), reason:'ok'|'short'|'unknown',
           top3:[{ runeId, score }], length (px) }
```
Recognizer: $P/$1-style, 64-point resampling, several template variants per rune (directions, rotations,
sloppy), direction-independent, threshold 0.75, min stroke length. Must be reliable for sloppy circle/plus/line.
```
createInput({ canvas, layer: #touch-layer, bus, settings, gesture }) -> input
input.state = { mx, mz, jump, yaw, pitch, drawing }      yaw/pitch are the authoritative look angles
input.setEnabled(bool)       gameplay on/off (off in menus: releases pointer lock, hides touch controls)
input.setLook(yaw, pitch)    (respawn / mode start)
input.update(dt)             call every frame
input.isTouch, input.dispose()
```
PC: WASD/arrows move, Space jump, mouse look via pointer lock (fallback: drag-look when lock is refused),
hold RMB / LMB / Q = draw mode (virtual cursor from screen centre driven by mouse movement, ink always on,
release = cast), Esc = pause, B = Grimoire, F = fullscreen, Tab = scoreboard. Mobile: virtual joystick (left),
touch-look (right half), Cast button (hold or tap to enter draw mode, then draw anywhere; lifting the finger +
350 ms grace casts), Jump button; `settings.leftHanded` mirrors the layout; safe-area insets.
Bus events emitted: `input:drawStart`, `input:drawEnd {result}`, `gesture:result {…Result}`, `input:pause`,
`input:grimoire`, `input:fullscreen`, `input:scoreboard {down}`, `input:firstGesture` (first user tap/click:
used for audio unlock + auto fullscreen). While drawing, look sensitivity is damped x0.25.

## 10. UI: `src/ui/index.js`, `css/ui.css`
Cozy-fantasy: parchment panels, gold trim, glowing runes, large touch-friendly buttons, smooth transitions,
system serif stack (no web fonts). No overlap on a 568x320 landscape phone; respects safe-area insets and the
touch-control zones (joystick: bottom-left 42% x 55%; cast/jump: bottom-right 30% x 55%; mirrored if left-handed).
```
createUI({ root: #ui-root, bus, save, settings }) -> ui
ui.setLoading(progress 0..1, text) / ui.hideLoading()
ui.showScreen(name, data?)   'menu'|'botSetup'|'mpMenu'|'lobby'|'settings'|'grimoire'|'pause'|'results'|'none'
ui.screen                    current screen name
ui.hud.show(mode) / ui.hud.hide()
ui.hud.update(dt, localEntity, view)     per frame: orbs, cooldown rings, statuses (no allocations)
ui.hud.setContext({ project(pos{x,y,z}, out) -> {x,y,visible}, getLocalId(), getYaw() })   for damage numbers etc.
ui.hud.showRune(runeId, label, ok)       recognised rune flash with its name
ui.hud.announce(text, sub?, ms?)         big centre banner (countdown, round results, discovery)
ui.hud.setScore(text) / ui.hud.setTimer(seconds|null)
ui.hud.scoreboard(rows|null)
ui.guide.show(text, { runeId?, step?, total?, skippable? }) / ui.guide.hide()    tutorial guide panel
ui.training.show({ infiniteMana, noCooldowns, revealAll }) / hide() / setGuesses(top3)
ui.lobby.update(lobbyState)  ui.toast(text, kind?)  ui.celebrateDiscovery(spell)
ui.results.show({ victory, title, rows:[{name, kills, deaths, damage, accuracy}], stats:{ casts, accuracy, discovered } })
ui.dispose()
```
The HUD listens to `w:*`/`m:*` itself for kill feed, damage numbers, hit markers, directional damage
indicators, low-HP vignette. UI emits:
```
ui:start     { mode:'tutorial'|'training'|'bots'|'mp', options }
             bots options = { layout:'duel'|'ffa', bots:1..4, difficulty:'easy'|'medium'|'hard' }
ui:resume, ui:quit (back to main menu), ui:restart, ui:fullscreen, ui:skipTutorial
ui:training  { key:'infiniteMana'|'noCooldowns'|'revealAll'|'reset', value }
ui:mp        { action:'connect'|'quick'|'create'|'join'|'leave'|'ready'|'start'|'option'|'team', ...data }
ui:sound     { name:'click'|'hover'|'open'|'close'|'error' }
```
Settings UI writes through `save.setSetting`. Grimoire: discovered spells = animated rune diagram + stats,
undiscovered = dark silhouette "???" (reveal-all flag supported: `ui.setRevealAll(bool)`).

## 11. Audio: `src/audio/index.js`
`createAudio({ bus, settings }) -> audio` : `audio.unlock()` (on `input:firstGesture`), `audio.update(dt)`,
`audio.setListener(x, y, z, yaw)`, `audio.setIntensity(0..1)` (combat intensity drives music layers),
`audio.play(name, { x, y, z, volume, pitch }?)`, `audio.setLocalId(id)`, `audio.getEntityPos = fn(id)->{x,y,z}`,
`audio.dispose()`. All WebAudio synthesis. Subscribes itself to `w:*`, `m:*`, `ui:sound`, `gesture:result`,
`progress:discovered`, `settings:changed` (master/music/sfx/muted). Implements every `sfx` preset named in
`SPELLS` plus: `fizzle`, `runeOk`, `discovery` fanfare, `heartbeat`, `countdown`, `roundWin`, `roundLose`,
`victory`, `defeat`, `hitMarker`, `hurt`, `death`, `uiClick`, `uiHover`, `uiOpen`, `uiClose`, `uiError`.

## 12. Perf: `src/perf/index.js`
`createPerf({ gfx, bus, settings, onQuality(tierName) }) -> perf` : `perf.frame(dtMs)` each frame (adaptive
controller with hysteresis: first resolution scale, then tier down/up; only when `settings.quality==='auto'`),
`perf.fpsCounter` (DOM, shown when `settings.showFps`), `perf.stats() -> { fps, ms, tier, resScale, drawCalls,
triangles }`, `perf.dispose()`. Also exports `Pool` (`src/perf/pool.js`: `new Pool(factory, reset, initial)`,
`acquire()`, `release(obj)`, `forEachLive`) and `RingBuffer`. Emits `perf:quality { tier, resScale }`.

## 13. Game loop (INTEGRATOR)
`requestAnimationFrame` loop: input.update -> fixed-step sim (offline `World` at 60 Hz with timeScale, or
`net.update`) -> mode.update -> entity visuals interpolation -> vfx.update -> audio.update -> ui.hud.update ->
gfx.render -> perf.frame. Modes implement `{ start(ctx), update(dt), stop() }` with
```
ctx = { bus, ui, save, settings, world, view, localId, gesture, audio,
        addBot({ name, difficulty, team, spawn, allowedSpells }) -> Entity,
        addDummy({ kind, pos:{x,z}, maxHp }) -> Entity, removeEntity(id),
        setAllowedSpells(arrayOrNull), setRules({ infiniteMana, noCooldowns }),
        respawnLocal(spawn), endMode() }
```
Screen feedback bus events consumed by the game: `fx:shake {amount}`, `fx:fov {kick}`, `fx:flash {color, alpha}`
(UI draws the flash overlay), `fx:chroma {amount}`, `fx:slowmo {scale, duration}`, `fx:haptic {ms|pattern}`.

## 14. Performance budgets
60 FPS mid-range phone / 120 PC. High tier with 10 wizards in heavy combat: <= 220 draw calls, <= 450k
triangles, <= 6 pooled point lights, <= 6000 particles, one 2048 shadow map (static arena casters + wizards).
Arena static geometry merged per material (target < 25 draw calls for the whole arena). See `BUDGETS`.
