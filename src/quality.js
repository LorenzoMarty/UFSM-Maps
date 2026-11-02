// Single source of truth for the graphics presets. Every expensive feature must read its switch from here.
//   shadowMap  size of each shadow map (0 = off)         cascades  cascaded shadow maps (0 = single map following the focus)
//   post       post-processing chain (SMAA, bloom, grading, tone map)   ao  'none' | 'medium' | 'high'   motionBlur  radial blur at speed
//   msaa       samples of the post-processing target      aniso  texture anisotropy        treeShadows  trees cast shadows
export const QUALITY = {
  low:   { label: 'Baixa', aniso: 2,  dpr: 1,    shadowMap: 0,    cascades: 0, treeShadows: false, post: false, ao: 'none',   motionBlur: false, msaa: 0, bloom: 0, grass: 0 },
  med:   { label: 'Média', aniso: 4,  dpr: 1.25, shadowMap: 2048, cascades: 0, treeShadows: false, post: false, ao: 'none',   motionBlur: false, msaa: 0, bloom: 0, grass: 28 },
  high:  { label: 'Alta',  aniso: 8,  dpr: 1.75, shadowMap: 2048, cascades: 3, treeShadows: true,  post: true,  ao: 'medium', motionBlur: true,  msaa: 4, bloom: 0.15, grass: 45 },
  ultra: { label: 'Ultra', aniso: 16, dpr: 2,    shadowMap: 4096, cascades: 3, treeShadows: true,  post: true,  ao: 'high',   motionBlur: true,  msaa: 8, bloom: 0.2, grass: 65 },
};
export const pixelRatioFor = (q, dpr = devicePixelRatio) => Math.min(Math.max(dpr, QUALITY[q].supersample ?? 0), QUALITY[q].dpr);
