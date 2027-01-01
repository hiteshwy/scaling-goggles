// Quality tiers. GFX applies them, PERF chooses between them (adaptive) when settings.quality === 'auto'.
// resScale multiplies the capped devicePixelRatio and is additionally nudged by the adaptive controller
// inside [minResScale, 1].

export const QUALITY_ORDER = ['low', 'medium', 'high'];

export const QUALITY_TIERS = {
  low: {
    name: 'low', dprCap: 1.0, minResScale: 0.6,
    shadows: false, shadowMapSize: 0,
    bloom: false, fxaa: false, chroma: false, vignette: true, colorGrade: true, composer: false,
    pointLights: 2, particleScale: 0.4, ambientParticles: 0.35, grassDensity: 0.3,
    lodBias: 0.6, skyClouds: false, clothSway: false, maxTrailSegments: 12,
  },
  medium: {
    name: 'medium', dprCap: 1.5, minResScale: 0.65,
    shadows: true, shadowMapSize: 1024,
    bloom: true, fxaa: true, chroma: true, vignette: true, colorGrade: true, composer: true,
    pointLights: 4, particleScale: 0.7, ambientParticles: 0.7, grassDensity: 0.65,
    lodBias: 1.0, skyClouds: true, clothSway: true, maxTrailSegments: 20,
  },
  high: {
    name: 'high', dprCap: 2.0, minResScale: 0.7,
    shadows: true, shadowMapSize: 2048,
    bloom: true, fxaa: true, chroma: true, vignette: true, colorGrade: true, composer: true,
    pointLights: 6, particleScale: 1.0, ambientParticles: 1.0, grassDensity: 1.0,
    lodBias: 1.4, skyClouds: true, clothSway: true, maxTrailSegments: 32,
  },
};

/** Hard budgets every module must respect (High tier, 10 wizards, heavy combat). */
export const BUDGETS = {
  drawCalls: 220,
  triangles: 450000,
  maxPointLights: 6,          // fixed pool, always in the scene (never add/remove lights at runtime)
  maxParticles: 6000,         // across all pooled emitters
  frameMsTarget: 16.6,
  frameMsMobileScaleDown: 19, // adaptive quality scales down above this (averaged)
  frameMsScaleUp: 13,         // ... and back up below this
};

export function isMobileDevice() {
  if (typeof navigator === 'undefined') return false;
  const coarse = typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
  return coarse || /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
}

export function defaultTierName() {
  return isMobileDevice() ? 'medium' : 'high';
}
