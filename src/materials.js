import * as THREE from 'three';
import { TEX } from './textures.js';

// Shared GLSL helpers (value noise) and the three PBR materials built on the KTX2 sets.
export const GLSL_NOISE = `
float hh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hh(i), hh(i + vec2(1, 0)), f.x), mix(hh(i + vec2(0, 1)), hh(i + vec2(1, 1)), f.x), f.y); }`;
const flatN = (() => { const t = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1); t.needsUpdate = true; return t; })();
const replaceAll = (src, pairs) => pairs.reduce((s, [a, b]) => { if (!s.includes(a)) throw new Error('shader chunk not found: ' + a.slice(0, 50)); return s.replace(a, b); }, src);

// ---- Terrain: 5-layer splat (grass / soil / gravel / forest floor / rock on steep slopes) driven by a control map,
// anti-tiling (second sample at another scale), triplanar rock, macro noise. Hue comes from the palette tint map, detail from the photos.
export function makeGroundMaterial({ tint, control, metersPerTile = 3, mapMeters }) {
  const m = new THREE.MeshStandardMaterial({ map: tint, normalMap: flatN, roughness: 1 });
  flatN.wrapS = flatN.wrapT = THREE.RepeatWrapping; m.normalMap = flatN.clone(); m.normalMap.repeat.set(mapMeters / metersPerTile, mapMeters / metersPerTile); m.normalMap.needsUpdate = true;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uCtl: { value: control }, uG: { value: TEX.grass.a }, uGN: { value: TEX.grass.n }, uS: { value: TEX.soil.a }, uSN: { value: TEX.soil.n }, uV: { value: TEX.gravel.a }, uVN: { value: TEX.gravel.n }, uF: { value: TEX.forest.a }, uFN: { value: TEX.forest.n }, uR: { value: TEX.rock.a } });
    sh.vertexShader = replaceAll(sh.vertexShader, [
      ['#include <common>', '#include <common>\nvarying vec3 vWP; varying vec3 vWN;'],
      ['#include <begin_vertex>', '#include <begin_vertex>\nvWP = (modelMatrix * vec4(transformed, 1.0)).xyz; vWN = normalize(mat3(modelMatrix) * objectNormal);'],
    ]);
    sh.fragmentShader = replaceAll(sh.fragmentShader, [
      ['#include <common>', `#include <common>
varying vec3 vWP; varying vec3 vWN;
uniform sampler2D uCtl, uG, uGN, uS, uSN, uV, uVN, uF, uFN, uR;
${GLSL_NOISE}
vec3 splatN; float splatR;
vec4 aa(sampler2D t, vec2 uv){ return mix(texture2D(t, uv), texture2D(t, uv * 0.137 + vec2(0.37, 0.71)), 0.38); } // anti-tiling
vec4 tri(sampler2D t, vec3 p, vec3 n){ vec3 w = pow(abs(n), vec3(4.0)); w /= (w.x + w.y + w.z); return texture2D(t, p.zy * 0.25) * w.x + texture2D(t, p.xz * 0.25) * w.y + texture2D(t, p.xy * 0.25) * w.z; }`],
      ['#include <map_fragment>', `
  vec3 tintC = texture2D(map, vMapUv).rgb;
  vec4 ctl = texture2D(uCtl, vMapUv); float sum = ctl.r + ctl.g + ctl.b;
  float wGrass = ctl.r, wSoil = ctl.g, wGrav = ctl.b, wFor = clamp(1.0 - sum, 0.0, 1.0);
  if (sum > 2.5) { wGrass = 0.0; wSoil = 1.0; wGrav = 0.0; wFor = 0.0; } // water: the plane above supplies the look
  vec2 uv = vNormalMapUv;
  vec4 cG = aa(uG, uv), cS = aa(uS, uv), cV = texture2D(uV, uv), cF = aa(uF, uv);
  float ny = normalize(vWN).y, wRock = smoothstep(0.80, 0.62, ny);
  vec4 cR = tri(uR, vWP, normalize(vWN));
  float mac = vn(vWP.xz * 0.045) * 0.6 + vn(vWP.xz * 0.19) * 0.4;
  vec3 alb = (cG.rgb * wGrass * (0.8 + 0.5 * mac) + cS.rgb * wSoil + cV.rgb * wGrav * 0.55 + cF.rgb * wFor);
  float ws = max(wGrass + wSoil + wGrav + wFor, 0.001); alb /= ws;
  float lum = dot(tintC, vec3(0.333)) + 1e-3; vec3 hue = tintC / lum;
  alb *= mix(vec3(1.0), hue, 0.65);
  alb = mix(alb, cR.rgb, wRock);
  diffuseColor.rgb *= alb * 1.35;
  splatR = (cG.a * wGrass + cS.a * wSoil + cV.a * wGrav + cF.a * wFor) / ws; splatR = mix(splatR, cR.a, wRock);
  vec3 nG = texture2D(uGN, uv).xyz, nS = texture2D(uSN, uv).xyz, nV = texture2D(uVN, uv).xyz, nF = texture2D(uFN, uv).xyz;
  splatN = normalize(((nG * wGrass + nS * wSoil + nV * wGrav + nF * wFor) / ws) * 2.0 - 1.0);
  splatN = normalize(mix(splatN, vec3(0.0, 0.0, 1.0), wRock * 0.6));`],
      ['#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(splatR, 0.35, 1.0);'],
      ['#include <normal_fragment_maps>', 'vec3 mapN = splatN; mapN.xy *= normalScale; normal = normalize( tbn * mapN );'],
    ]);
  };
  return m;
}

// ---- Asphalt: photo + wheel tracks, edge grit, patches. Ribbon UV = (lateral/4 m, along/4 m); `lat` attribute = (lateral meters, half width).
export function makeAsphaltMaterial() {
  const m = new THREE.MeshStandardMaterial({ map: TEX.asphalt.a, normalMap: TEX.asphalt.n, roughness: 1 });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = replaceAll(sh.vertexShader, [
      ['#include <common>', '#include <common>\nattribute vec2 lat; varying vec2 vLat; varying vec3 vWP;'],
      ['#include <begin_vertex>', '#include <begin_vertex>\nvLat = lat; vWP = (modelMatrix * vec4(transformed, 1.0)).xyz;'],
    ]);
    sh.fragmentShader = replaceAll(sh.fragmentShader, [
      ['#include <common>', `#include <common>\nvarying vec2 vLat; varying vec3 vWP;\n${GLSL_NOISE}\nfloat gWear = 0.0;`],
      ['#include <map_fragment>', `#include <map_fragment>
{
  float a = max(vLat.y, 0.5), l = abs(vLat.x), lane = a * 0.5;
  float trk = exp(-pow((l - (lane - 0.8)) / 0.30, 2.0)) + exp(-pow((l - (lane + 0.8)) / 0.30, 2.0)); // wheel paths
  float edge = smoothstep(a - 0.9, a, l);                                                              // grit near the curb
  float pat = smoothstep(0.60, 0.64, vn(vWP.xz * 0.16 + 5.0)) * 0.5 + smoothstep(0.70, 0.73, vn(vWP.xz * 0.5)) * 0.25;
  float grain = vn(vWP.xz * 3.0) * 0.12;
  diffuseColor.rgb *= (1.0 - 0.30 * trk) * (1.0 - 0.18 * pat) * (1.0 - 0.15 * edge) * (0.94 + grain) * 0.7;
  gWear = clamp(trk * 0.5 + edge * 0.3 + pat * 0.2, 0.0, 1.0);
}`],
      ['#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(texture2D(map, vMapUv).a * (1.0 - 0.25 * gWear), 0.3, 1.0);'],
    ]);
  };
  return m;
}

// ---- Plain tiled PBR (sidewalk paving, footway concrete)
export function makePbr(name, { tone = 1.2, normal = true } = {}) {
  const m = new THREE.MeshStandardMaterial({ map: TEX[name].a, normalMap: normal ? TEX[name].n : null, roughness: 1, color: new THREE.Color(tone, tone, tone) });
  m.onBeforeCompile = (sh) => { sh.fragmentShader = replaceAll(sh.fragmentShader, [['#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(texture2D(map, vMapUv).a, 0.6, 1.0);']]); };
  return m;
}

// ---- Water: reflective (sky environment map) with two scrolling normal layers; ponds use shape coordinates as UV, streams use world x/z.
const waterN = await new THREE.TextureLoader().loadAsync('/tex/waternormals.jpg');
waterN.wrapS = waterN.wrapT = THREE.RepeatWrapping; waterN.repeat.set(0.16, 0.16);
export function makeWaterMaterial(color) {
  const m = new THREE.MeshStandardMaterial({ color, roughness: 0.04, metalness: 0.0, normalMap: waterN, normalScale: new THREE.Vector2(0.55, 0.55), transparent: true, opacity: 0.88, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  m.userData.tick = (t) => { waterN.offset.set((t * 0.012) % 1, (t * 0.007) % 1); };
  return m;
}
