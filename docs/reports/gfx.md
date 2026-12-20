# GFX agent report

Files: src/gfx/index.js, materials.js, sky.js, lights.js, post.js, noise.js, dev/gfx.html (?q=low|medium|high).

mats.* options
- `toon({color, vertexColors=true, rimColor='#9fb2ff', rimPower=2.6, rimStrength=0.55, emissive, emissiveIntensity, steps=3, sway=0, swayFrom=0, swayTo=1, side, transparent, opacity})`
  - Sway grows from local y=`swayFrom` to y=`swayTo`; a robe hem uses swayFrom=top, swayTo=0.
  - Geometry without a `color` attribute must pass `vertexColors:false`, or it renders black.
- `glow({color, intensity=2, flow=0, fresnel=0, additive=true, opacity=1, vertexColors, side, depthTest, depthWrite})`. Supports instancing and instanceColor; not fogged.
- `water({color, color2})`, `lava({color, color2})`: world-space xz, for flat meshes.
- `rune({color, intensity=2.2, speed=1, side})`: uv from a disc.
- `foliage({color, color2, height=0.6, wind=0.12, vertexColors=false, side})`.

gfx.fx: `{chroma, vignette, lowHp, drawMode, flash, saturation}`.

Added / changed vs contract
- `gfx.getResolutionScale()`, `gfx.sky.moonDirection`.
- `gfx.uniforms` also has `uShadowOn`, `uSwayOn`.
- `info()` adds `postCalls`, `programs`.
- `lightPool.acquire` evicts the oldest ttl light when full, never a persistent one; returns null only if the tier limit is 0 or nothing can be evicted. `handle.intensity` 1-4 is a typical spell flash.
- Low renders through the HDR target + a final grade pass (no bloom/FXAA), so tone mapping is always done in that pass.

Tier switching: renderer state never changes; tiers toggle uniforms, shadow autoUpdate, which post passes run, resolution, shadow-map + MSAA target sizes. No recompiles.

Limitations
- `warmUp` only compiles meshes that are VISIBLE when it runs: hidden pooled VFX objects must be made visible first.
- Shadow-caster depth pass ignores cloth sway.
