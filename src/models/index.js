// MODEL agent entry point. See docs/CONTRACT.md section 7.
import * as THREE from 'three';
import { QUALITY_TIERS } from '../core/quality.js';
import { makeMaterialKit } from './mat.js';
import { buildArenaModel } from './arena.js';
import { buildFirstPersonRigModel } from './hands.js';
import { createWizardFactory } from './wizard.js';
import { createDummyFactory } from './dummy.js';

/** Optional GLB override. Resolves to a THREE.Group, or null on any failure (procedural meshes are the default). */
export async function tryLoadGLB(url, { timeoutMs = 4000 } = {}) {
  try {
    const [{ GLTFLoader }, meshopt] = await Promise.all([
      import('three/addons/loaders/GLTFLoader.js'),
      import('three/addons/libs/meshopt_decoder.module.js'),
    ]);
    const loader = new GLTFLoader();
    if (meshopt && meshopt.MeshoptDecoder) loader.setMeshoptDecoder(meshopt.MeshoptDecoder);
    try {
      const { DRACOLoader } = await import('three/addons/loaders/DRACOLoader.js');
      const draco = new DRACOLoader();
      draco.setDecoderPath('./vendor/three/addons/libs/draco/');
      loader.setDRACOLoader(draco);
    } catch (e) { /* DRACO is optional */ }
    const result = await Promise.race([
      loader.loadAsync(url),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), timeoutMs)),
    ]);
    return result && result.scene ? result.scene : null;
  } catch (e) {
    return null;
  }
}

export function createModels({ mats, quality } = {}) {
  const kit = makeMaterialKit(mats);
  let tier = typeof quality === 'string' ? (QUALITY_TIERS[quality] || QUALITY_TIERS.high) : (quality || QUALITY_TIERS.high);
  const arenas = [];
  const rigs = [];
  let wizards = null;
  let dummies = null;

  const models = {
    kit,
    tryLoadGLB,
    buildArena(ARENA) {
      const a = buildArenaModel(ARENA, kit, tier);
      const baseUpdate = a.update;
      a.update = (dt, time) => { kit.update(time); baseUpdate(dt, time); };
      arenas.push(a);
      return a;
    },
    buildFirstPersonRig() {
      const r = buildFirstPersonRigModel(kit);
      rigs.push(r);
      return r;
    },
    buildWizard(opts) {
      if (!wizards) wizards = createWizardFactory(kit);
      return wizards.build(opts);
    },
    buildDummy(kind) {
      if (!dummies) dummies = createDummyFactory(kit);
      return dummies.build(kind);
    },
    setQuality(t) {
      tier = typeof t === 'string' ? (QUALITY_TIERS[t] || tier) : (t || tier);
      for (const a of arenas) a.setQuality(tier);
    },
    dispose() {
      for (const a of arenas) a.dispose();
      arenas.length = 0;
      for (const r of rigs) r.dispose();
      rigs.length = 0;
      if (wizards) wizards.dispose();
      if (dummies) dummies.dispose();
      wizards = dummies = null;
      kit.dispose();
    },
  };
  return models;
}
