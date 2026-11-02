import * as THREE from 'three';
import { TEX } from './textures.js';

// Procedural facades: windows per floor (3.4 m) and 3.2 m bay, slab lines, concrete roofs.
// Geometry needs `wuv` (u = meters along the wall, v = height above base; v < 0 marks roof/bottom) and `fkind`
// (integer part = style 0 ribbon windows / 1 punched windows / 2 none, fraction = per-building random seed).
export function addWallAttributes(geo, y0, kind, seed, pts) {
  const pos = geo.attributes.position, nor = geo.attributes.normal, n = pos.count, wuv = new Float32Array(n * 2);
  // u = distance along the building outline (continuous even when the wall is made of many short segments)
  const cum = [0]; for (let i = 0; i < pts.length; i++) { const q = pts[(i + 1) % pts.length]; cum.push(cum[i] + Math.hypot(q[0] - pts[i][0], q[1] - pts[i][1])); }
  for (let i = 0; i < n; i++) {
    if (Math.abs(nor.getY(i)) > 0.5) { wuv[i * 2 + 1] = -1; continue; }
    const x = pos.getX(i), z = pos.getZ(i); let bd = Infinity, u = 0;
    for (let k = 0; k < pts.length; k++) {
      const [ax, az] = pts[k], [bx, bz] = pts[(k + 1) % pts.length], dx = bx - ax, dz = bz - az, L = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L)), d = Math.hypot(x - ax - t * dx, z - az - t * dz);
      if (d < bd) { bd = d; u = cum[k] + t * Math.sqrt(L); }
    }
    wuv[i * 2] = u; wuv[i * 2 + 1] = pos.getY(i) - y0;
  }
  const per = cum[pts.length]; // the outline closes: a triangle straddling the start vertex sees u jump 0 <-> perimeter; unwrap it
  for (let t = 0; t + 2 < n; t += 3) {
    const u = [wuv[t * 2], wuv[(t + 1) * 2], wuv[(t + 2) * 2]];
    if (Math.max(...u) - Math.min(...u) > per / 2) for (let k = 0; k < 3; k++) if (u[k] < per / 2) wuv[(t + k) * 2] += per;
  }
  geo.setAttribute('wuv', new THREE.BufferAttribute(wuv, 2));
  geo.setAttribute('fkind', new THREE.BufferAttribute(new Float32Array(n).fill(kind + seed * 0.99), 1));
}

export function makeFacadeMaterial() {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 });
  m.userData.uNight = { value: 0 };
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uNight: m.userData.uNight, uConc: { value: TEX.concrete.a }, uBrick: { value: TEX.brick.a } });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 wuv; attribute float fkind; varying vec2 vW; flat varying float vK; varying vec3 vWP; varying vec3 vWN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvW = wuv; vK = fkind; vWP = (modelMatrix * vec4(transformed, 1.0)).xyz; vWN = normalize(mat3(modelMatrix) * objectNormal);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec2 vW; flat varying float vK; varying vec3 vWP; varying vec3 vWN; uniform float uNight; uniform sampler2D uConc, uBrick;
float gWin = 0.0, gLit = 0.0;
float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
vec3 triS(sampler2D t, vec3 p, vec3 n, float s){ vec3 w = pow(abs(n), vec3(6.0)); w /= (w.x + w.y + w.z); return texture2D(t, p.zy * s).rgb * w.x + texture2D(t, p.xz * s).rgb * w.y + texture2D(t, p.xy * s).rgb * w.z; }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  float kind = floor(vK), seed = fract(vK);
  vec3 n = normalize(vWN), tone = diffuseColor.rgb;
  // photographic material: brick for houses/schools, concrete for the rest; the OSM-derived tone only tints it
  vec3 tx = kind > 0.5 && kind < 1.5 ? triS(uBrick, vWP, n, 0.33) : triS(uConc, vWP, n, 0.33);
  diffuseColor.rgb = tx * mix(vec3(1.0), tone / 0.78, 0.55) * 1.35;
  if (vW.y < 0.0) {
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.52, 0.53, 0.56) * (0.9 + 0.2 * h21(floor(vWP.xz * 0.5))), 0.7);
  } else if (kind < 1.5) {
    float rowF = vW.y / 3.4, row = floor(rowF), fy = fract(rowF);
    float colF = vW.x / 3.2, col = floor(colF), fx = fract(colF);
    float wy = step(0.36, fy) * step(fy, 0.80);
    float wx = kind < 0.5 ? step(0.04, fx) * step(fx, 0.96) : step(0.22, fx) * step(fx, 0.78);
    float r = h21(vec2(row, col) + seed * 37.0);
    vec3 glass = mix(vec3(0.22, 0.31, 0.40), vec3(0.50, 0.63, 0.72), r);
    float fade = 1.0 - smoothstep(250.0, 700.0, length(vViewPosition)); // avoid moire at distance
    float fw = max(fwidth(colF), fwidth(rowF)); // grazing angles / far away: replace the pattern by its average (no moire)
    float cov = mix(wy * wx, 0.42, smoothstep(0.25, 0.7, fw));
    diffuseColor.rgb = mix(diffuseColor.rgb, glass, cov * 0.92 * fade);
    diffuseColor.rgb *= 1.0 - 0.12 * step(fy, 0.07) * fade;
    gWin = wy * wx * fade; gLit = step(0.55, h21(vec2(row, col) + seed * 91.0));
  }
}`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += uNight * gWin * gLit * vec3(1.0, 0.78, 0.45) * 1.6;');
  };
  return m;
}
