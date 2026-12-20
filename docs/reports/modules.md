# Module agent reports (integration notes)

Deviations from docs/CONTRACT.md that the integrator must honour. See also spell.md and gfx.md.

## MODEL (src/models)
- `buildArena`, `buildFirstPersonRig`, `buildWizard`, `buildDummy` also return `dispose()`; `models.setQuality(tier)` applies to built arenas.
- Budgets (High): arena 19 draw calls / ~168k tris, rig 4 / 10.5k, wizard LOD0 6 / 3.9k, dummies 2-3 / 1-3.8k.
- Arena build takes ~0.8 s: keep it behind the loading screen.
- Dummies face +z. Two lanterns were moved clear of pillars: use `anchors.lanterns`.
- Rig `drawY` is treated as screen-down positive (unverified against the gesture module).
- `tryLoadGLB` was never exercised; no DRACO decoder files are vendored.
- Dev harness: dev/models.html?view=arena|arenaTop|underside|dais|south|pool|rig|wizard|wizardClose|dummies|all (&gfx=1).

## GESTURE + INPUT (src/gesture, src/input, css/input.css)
- recognizer.js: `recognize(strokes, {screen, threshold})`, `analyze`, `templateCount` (502 templates); min stroke length clamp(0.1*screen, 40, 140) px.
- gesture extras: `resize`, `dispose`, `hasInk`, `strokeCount`, `inkLength`, `idleTime`, `setCursor`. input extra: `enabled` getter.
- A cancelled draw emits `input:drawEnd` with a 'short' result and `cancelled:true`: do NOT charge fizzle mana when `reason === 'short'`.
- PC cursor starts at screen centre; a failed single stroke is retried without its lead-in.
- Touch controls need the bottom-right ~170x150 px and the bottom-left joystick zone free.
- Accuracy (synthetic): circle 100, plus 99.6/100, line 98, others 94-98.8; junk false accepts ~4.1%.

## VFX (src/vfx)
- Contract API plus `vfx.stats()`. Per-id overrides: `STYLES` in src/vfx/spells/projectile.js.
- `vfx.prewarm()` MUST be followed by `gfx.warmUp()`; the first `update()` hides the warm-up meshes.
- Emits fx:shake / fx:fov / fx:flash / fx:chroma; the local camera kick fires from `w:cast`.
- First-person heal/shield/mirror shells and burn/poison were never captured in the harness: verify in game.
- Dev harness: dev/vfx.html?fx=<spell>|ambient|statuses|misc|stress|all&t=seconds&fp=1&q=low|medium|high.

## UI (src/ui, css/ui.css)
- Additions: `ui.closeOverlay()`, `ui.leaveLobby()`, `ui.revealHint(id)`, `ui.hasHint(id)`, `ui.touch`, `ui.compact`, `ui.revealAll`, `ui.netStatus`, `ui.guide.active`, `ui.hud.flash(color, alpha)`, `ui.hud.rebuildHotbar()`, `ui.hud.visible`; `createUI({touch:true})` forces touch layout.
- New event `ui:screen {name, prev}`: the integrator disables input while a screen is open. Also `ui:pauseRequest`.
- `ui:mp` payloads: create `{options}`, join `{code}`, ready `{ready}`, option `{key, value}`, team `{team}`.
- The HUD announces countdown and round results itself (do not also call `announce` for those). Escape is handled on every screen (Pause emits `ui:resume`). `net:lobby` on the mp menu opens the lobby.
- Not wired to events (integrator must call): `hud.scoreboard`, `hud.showRune`, `hud.setScore`, `hud.setTimer`.
- `project()` must return CSS pixels. HUD buttons stop pointer events reaching the canvas.

## AUDIO (src/audio)
- Contract API plus `audio.setLowHp(0..1)`, `audio.setMusicState('menu'|'game'|'off')`; 45 presets; scripts/test-audio.mjs passes.

## PERF (src/perf)
- Contract API plus `perf.hold(ms)`, `perf.memory()`; pool.js exports `Pool`, `RingBuffer`, `FixedStepper`; controller in adaptive.js; scripts/test-perf.mjs passes (54).
