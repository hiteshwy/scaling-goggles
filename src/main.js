// Boot: builds every subsystem behind the loading screen, warms all shaders, then hands over to the Game.
import { bus } from './core/bus.js';
import { save, settings } from './core/save.js';
import { ARENA } from './shared/arena.js';
import { createGfx } from './gfx/index.js';
import { createModels } from './models/index.js';
import { createVfx } from './vfx/index.js';
import { createGesture } from './gesture/index.js';
import { createInput } from './input/index.js';
import { createUI } from './ui/index.js';
import { createAudio } from './audio/index.js';
import { createPerf } from './perf/index.js';
import { createEntityVisuals } from './render/entities.js';
import { createGame } from './game.js';

const bootMsg = document.getElementById('boot-msg');

function fail(message) {
  if (bootMsg) bootMsg.textContent = message;
  const fill = document.getElementById('boot-fill');
  if (fill) fill.style.background = '#ff6a80';
}

function hasWebGL2() {
  try {
    return !!document.createElement('canvas').getContext('webgl2');
  } catch (e) {
    return false;
  }
}

const tick = () => new Promise((r) => setTimeout(r, 0));

async function boot() {
  if (!hasWebGL2()) {
    fail('RUNE DUEL needs WebGL 2. Please use a recent Chrome, Edge, Firefox or Safari with hardware acceleration enabled.');
    return;
  }
  const canvas = document.getElementById('game');
  const ui = createUI({ root: document.getElementById('ui-root'), bus, save, settings });
  const step = async (p, text) => { ui.setLoading(p, text); await tick(); };

  await step(0.05, 'Kindling the aether…');
  const gfx = createGfx({ canvas, settings });
  gfx.scene.add(gfx.camera);

  let vfx = null;
  let models = null;
  const perf = createPerf({
    gfx, bus, settings,
    onQuality(tier) {
      if (vfx) vfx.setQuality(tier);
      if (models) models.setQuality(tier);
    },
  });

  await step(0.15, 'Raising the Sunken Observatory…');
  models = createModels({ mats: gfx.mats, quality: gfx.quality });
  const arena = models.buildArena(ARENA);
  gfx.scene.add(arena.group);
  const rig = models.buildFirstPersonRig();
  gfx.camera.add(rig.group);

  await step(0.35, 'Weaving spell effects…');
  const EMPTY = { time: 0, localId: null, entities: new Map(), projectiles: new Map(), zones: new Map(), beams: new Map() };
  let g = null;
  vfx = createVfx({ gfx, bus, getView: () => (g && g.view) || EMPTY, quality: gfx.quality });
  vfx.setAmbient(arena.anchors);
  vfx.setLocalRig(rig);

  await step(0.5, 'Summoning wizards…');
  const visuals = createEntityVisuals({ gfx, models, bus });
  visuals.prebuild();

  await step(0.6, 'Tuning your wand hand…');
  const gesture = createGesture({ layer: document.getElementById('gesture-layer'), bus });
  const input = createInput({ canvas, layer: document.getElementById('touch-layer'), bus, settings, gesture });
  input.setEnabled(false);
  const audio = createAudio({ bus, settings });

  g = createGame({
    bus, gfx, vfx, gesture, input, ui, audio, perf, visuals, rig, save, settings, anchors: arena.anchors, arena,
  });

  await step(0.7, 'Warming the shaders…');
  vfx.prewarm();
  visuals.showAllForWarmup();
  await gfx.warmUp((p) => ui.setLoading(0.7 + p * 0.28, 'Warming the shaders…'));
  visuals.hideAll();
  rig.setVisible(false);
  perf.hold(2500);

  await step(1, 'Ready!');
  window.__rd = { game: g, bus, gfx, ui, vfx, input, gesture, audio, perf, visuals, models, rig, save, settings };
  g.run();
  g.showMenu();
  audio.setMusicState('menu');
  ui.hideLoading();
  window.__runeDuelBooted = true;
}

boot().catch((e) => {
  console.error(e);
  fail('Something went wrong while loading: ' + (e && e.message ? e.message : e));
});
