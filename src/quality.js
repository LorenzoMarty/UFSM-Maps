// Single source of truth for the graphics presets. Every expensive feature must read its switch from here.
// Later phases add fields (cascades, grass density, tree LOD distances, TAA, ...); `ultra` is the "no compromise" tier.
export const QUALITY = {
  low:   { label: 'Baixa', aniso: 2, dpr: 1,    shadowMap: 0,    treeShadows: false, post: false, bloom: 0 },
  med:   { label: 'Média', aniso: 4, dpr: 1.25, shadowMap: 2048, treeShadows: false, post: false, bloom: 0 },
  high:  { label: 'Alta',  aniso: 8, dpr: 1.75, shadowMap: 4096, treeShadows: true,  post: true,  bloom: 0.12 },
  ultra: { label: 'Ultra', aniso: 16, dpr: 2,    shadowMap: 4096, treeShadows: true,  post: true,  bloom: 0.15, supersample: 1.5 },
};
// Effective pixel ratio: capped by the tier, floored by `supersample` on 1x screens (ultra renders above native resolution).
export const pixelRatioFor = (q, dpr = devicePixelRatio) => Math.min(Math.max(dpr, QUALITY[q].supersample ?? 0), QUALITY[q].dpr);
