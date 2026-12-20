# SPELL agent report

Files: src/shared/world.js, movement.js, collision.js, match.js, scripts/test-sim.mjs (31 tests pass).

Exports
- world.js: `World`, `SIM_VERSION`. Constructor, API, entity fields and `w:*` events follow the contract.
- movement.js: `stepMovement(e, input, dt, extraColliders?)`, `wallColliders(zones, outArray)`, `zoneToCollider(zone)`.
- collision.js: `makeCylinder`, `makeBox`, `STATIC_COLLIDERS`, `pushOutCircle`, `circleOverlaps`, `rayVsVCylinder`, `rayVsCollider`, `rayVsGround`, `ENTITY_RADIUS` (0.5).
- match.js: `Match` with `start()`, `update(dt)`, `dispose()`, `state`, `scores`, `round`. Options `{ world, emit, mode, roundsToWin, getSpawn(index, entity), countdown?, timeLimit? }`.

Deviations / additions
- `canCast` also returns `reason: 'locked'` while `world.castLock` is set (Match sets it during countdowns).
- `world.onEvent(fn)` returns an unsubscribe function (Match uses it to see deaths).
- Entities never respawn on their own; Match, tutorial or training must call `world.respawn`.
- Dots, lava and falls bypass shields.
- `m:matchEnd` fires `ROUND_END_DELAY` after the final `m:roundEnd` so the final-kill slow motion can play.
- A match is capped at `roundsToWin * 3` rounds if rounds keep being drawn.
- Dummy yaw comes from `input.yaw`: set it through `setInput`.
- Cast aim origins more than 2.5 m from the eye are ignored (server-side sanity).
