// First-person camera: eye height with smoothed step-ups, trauma shake, FOV spring, landing dip, death camera,
// the menu orbit and the view-model rig push-back (so the hands never clip through nearby walls).
import { EYE_HEIGHT } from '../shared/constants.js';
import { ARENA } from '../shared/arena.js';

const TAU = Math.PI * 2;
const RIG_CLEARANCE = 0.8;

export function createCameraController({ gfx, settings }) {
  const camera = gfx.camera;
  camera.rotation.order = 'YXZ';
  const s = {
    eyeY: 0, hasEye: false, trauma: 0, fovK: 0, fovV: 0, dip: 0, dipV: 0, wasGround: true, airVy: 0,
    dead: 0, lastFov: 0, rigPush: 0, orbit: 0, focus: 0, kx: 0, kz: 0, hasKiller: false,
  };
  const ray = { origin: { x: 0, y: 0, z: 0 }, dir: { x: 0, y: 0, z: 0 } };
  let shakeSeed = 0;

  const ctl = {
    addTrauma(a) { s.trauma = Math.min(1, s.trauma + a); },
    kickFov(k) { s.fovV += k * 28; },
    /** Death camera turns toward the wizard who landed the killing blow. */
    lookAtKiller(x, z) { s.kx = x; s.kz = z; s.hasKiller = true; },
    /** 0..1 while the player is drawing a rune: the view narrows slightly. */
    setDrawFocus(v) { s.focus = v; },
    /** Snap to the entity next frame (respawn / mode start) and clear transient effects. */
    reset() {
      s.hasEye = false;
      s.trauma = 0;
      s.fovK = 0;
      s.fovV = 0;
      s.dip = 0;
      s.dipV = 0;
      s.dead = 0;
      s.hasKiller = false;
      s.rigPush = 0;
    },

    /** Menu backdrop: slow orbit around the arena. */
    orbit(dt, time) {
      const m = ARENA.menuCamera;
      s.orbit += dt * m.speed;
      const a = s.orbit % TAU;
      camera.position.set(Math.sin(a) * m.radius, m.height + Math.sin(time * 0.2) * 0.6, Math.cos(a) * m.radius);
      camera.lookAt(0, m.lookY, 0);
      camera.rotation.z = 0;
      if (s.lastFov !== settings.fov) { s.lastFov = settings.fov; gfx.setFov(settings.fov); }
      camera.updateMatrixWorld(true);
      camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
    },

    /**
     * Position the camera on the entity. (px,py,pz) is the interpolated feet position.
     * Returns nothing; read camera.position / rotation afterwards.
     */
    follow(frameDt, time, e, px, py, pz, yaw, pitch, rig, view) {
      // Explicit-Euler springs below stay stable only for small steps.
      const dt = frameDt > 1 / 45 ? 1 / 45 : frameDt;
      // Smooth only the vertical movement of ground-hugging steps (stairs / dais), never jumps or falls.
      const targetY = py + EYE_HEIGHT;
      if (!s.hasEye || !e.onGround) { s.eyeY = targetY; s.hasEye = true; } else {
        s.eyeY += (targetY - s.eyeY) * (1 - Math.exp(-dt * 22));
        if (Math.abs(targetY - s.eyeY) > 1.2) s.eyeY = targetY;
      }

      // Landing dip spring.
      if (!e.onGround) s.airVy = e.vel.y;
      else if (!s.wasGround && s.airVy < -4) s.dipV -= Math.min(2.4, -s.airVy * 0.22);
      s.wasGround = e.onGround;
      s.dipV += (-180 * s.dip - 16 * s.dipV) * dt;
      s.dip += s.dipV * dt;

      // Death camera: sink toward the floor and roll over.
      s.dead += ((e.alive ? 0 : 1) - s.dead) * (1 - Math.exp(-dt * 3.2));
      const eyeY = s.eyeY + s.dip - s.dead * (EYE_HEIGHT - 0.35);

      // Trauma shake: squared amplitude, summed sines (cheap, allocation free).
      s.trauma = Math.max(0, s.trauma - dt * 1.7);
      shakeSeed = time * 38;
      const k = s.trauma * s.trauma;
      const sy = Math.sin(shakeSeed * 1.3) * 0.045 * k;
      const sp = Math.sin(shakeSeed * 1.7 + 2) * 0.04 * k;
      const sr = Math.sin(shakeSeed * 1.1 + 5) * 0.05 * k;

      camera.position.set(px + Math.sin(shakeSeed * 2.1) * 0.02 * k, eyeY, pz + Math.cos(shakeSeed * 1.9) * 0.02 * k);
      let yawOut = yaw + sy;
      if (s.hasKiller && s.dead > 0.01) {
        let d = Math.atan2(px - s.kx, pz - s.kz) - yaw;
        d -= TAU * Math.round(d / TAU);
        yawOut += d * s.dead * 0.7;
      }
      camera.rotation.set(pitch + sp - s.dead * 0.25, yawOut, sr + s.dead * 0.9);

      // FOV spring back to the configured value.
      s.fovV += (-120 * s.fovK - 13 * s.fovV) * dt;
      s.fovK += s.fovV * dt;
      const fov = settings.fov + Math.max(-12, Math.min(14, s.fovK)) - 5 * s.focus;
      if (Math.abs(fov - s.lastFov) > 0.01) { s.lastFov = fov; gfx.setFov(fov); }

      // Keep the hands out of walls: push the rig back along the view axis when something is close ahead.
      if (rig && view && typeof view.raycast === 'function' && e.alive) {
        const cy = Math.cos(pitch);
        ray.origin.x = camera.position.x; ray.origin.y = camera.position.y; ray.origin.z = camera.position.z;
        ray.dir.x = -Math.sin(yaw) * cy; ray.dir.y = Math.sin(pitch); ray.dir.z = -Math.cos(yaw) * cy;
        const hit = view.raycast(ray.origin, ray.dir, RIG_CLEARANCE, e.id);
        const want = hit && hit.hit && hit.kind !== 'entity' ? Math.min(0.55, RIG_CLEARANCE - hit.dist) : 0;
        s.rigPush += (want - s.rigPush) * (1 - Math.exp(-dt * 18));
      } else {
        s.rigPush += (0 - s.rigPush) * (1 - Math.exp(-dt * 18));
      }
      camera.updateMatrixWorld(true);
      camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
    },

    /** Applied after rig.update (which rewrites the group position every frame). */
    applyRigPush(rig) {
      if (rig && s.rigPush > 0.002) rig.group.position.z += s.rigPush;
    },
    get rigPush() { return s.rigPush; },
    get deadAmount() { return s.dead; },
  };
  return ctl;
}
