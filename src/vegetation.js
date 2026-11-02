import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

let seed = 11;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

// ---- tree models (vertex-colored, low poly) ----
const part = (geo, hex, y = 0, sx = 1, sy = 1, sz = 1) => {
  geo.scale(sx, sy, sz); geo.translate(0, y, 0); const c = new THREE.Color(hex), n = geo.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(a, 3)); geo.deleteAttribute('uv'); return geo.index ? geo.toNonIndexed() : geo;
};
const T = 0x6b5a45;
// lod 0 = full model, lod 1 = simplified (fewer sides / lower subdivision)
const MODELS = {
  euca: (l) => mergeGeometries([part(new THREE.CylinderGeometry(0.22, 0.34, 9, l ? 4 : 5), T, 4.5), part(new THREE.IcosahedronGeometry(2.3, 0), 0x55803f, 10.6, 1, 2.5, 1)]),
  broad: (l) => mergeGeometries([part(new THREE.CylinderGeometry(0.35, 0.5, 3.6, l ? 4 : 5), T, 1.8), part(new THREE.IcosahedronGeometry(4.2, l ? 0 : 1), 0x4f8a3f, 6.4, 1.1, 0.8, 1.1)]),
  pine: (l) => mergeGeometries([part(new THREE.CylinderGeometry(0.25, 0.35, 3, 4), T, 1.5), part(new THREE.ConeGeometry(3, 4.2, l ? 5 : 7), 0x2f5f3c, 5), part(new THREE.ConeGeometry(2.4, 3.6, l ? 5 : 7), 0x2f5f3c, 7.6), part(new THREE.ConeGeometry(1.6, 3, l ? 5 : 7), 0x2f5f3c, 9.8)]),
  shrub: () => part(new THREE.IcosahedronGeometry(1.3, 0), 0x5b8f45, 0.8, 1.3, 0.8, 1.2),
  palm: (l) => mergeGeometries([part(new THREE.CylinderGeometry(0.2, 0.3, 7, l ? 4 : 5), 0x8a7455, 3.5), part(new THREE.IcosahedronGeometry(2.4, 0), 0x6f9a3c, 7.4, 1, 0.35, 1)]),
};
const HEIGHT = { euca: 13, broad: 9, pine: 11.5, shrub: 2, palm: 9.5 }, WIDTH = { euca: 5, broad: 9.5, pine: 6.5, shrub: 3, palm: 5 };
// Billboard (LOD2): a crossed pair of quads with a baked silhouette (green blob + trunk) -- cheap enough for the whole forest
function billboardTexture(color) {
  const c = document.createElement('canvas'); c.width = 64; c.height = 128; const g = c.getContext('2d');
  g.fillStyle = '#6b5a45'; g.fillRect(29, 80, 6, 48); const grad = g.createRadialGradient(32, 52, 4, 32, 52, 34); grad.addColorStop(0, color); grad.addColorStop(1, '#2d5a35');
  g.fillStyle = grad; g.beginPath(); g.ellipse(32, 52, 28, 46, 0, 0, 7); g.fill(); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
const BB_COLOR = { euca: '#6a9a50', broad: '#5f9a48', pine: '#3d7048', shrub: '#6a9a50', palm: '#79a845' };
export const windTime = { value: 0 }; // seconds, advanced by the render loop; drives the sway

// Bridson-style blue-noise sampling inside a polygon (dart throwing on a background grid).
function poisson(pts, r, inside, cap) {
  const xs = pts.map((p) => p[0]), zs = pts.map((p) => p[1]), x0 = Math.min(...xs), z0 = Math.min(...zs), w = Math.max(...xs) - x0, d = Math.max(...zs) - z0;
  const cs = r / Math.SQRT2, gw = Math.ceil(w / cs) + 1, gh = Math.ceil(d / cs) + 1, grid = new Int32Array(gw * gh).fill(-1), out = [];
  const near = (x, z) => { const gx = ((x - x0) / cs) | 0, gz = ((z - z0) / cs) | 0; for (let j = Math.max(0, gz - 2); j <= Math.min(gh - 1, gz + 2); j++) for (let i = Math.max(0, gx - 2); i <= Math.min(gw - 1, gx + 2); i++) { const k = grid[j * gw + i]; if (k >= 0 && Math.hypot(out[k][0] - x, out[k][1] - z) < r) return true; } return false; };
  const tries = Math.min(cap * 6, Math.ceil((w * d) / (r * r)) * 8);
  for (let t = 0; t < tries && out.length < cap; t++) {
    const x = x0 + rnd() * w, z = z0 + rnd() * d; if (!inside(x, z) || near(x, z)) continue;
    grid[(((z - z0) / cs) | 0) * gw + (((x - x0) / cs) | 0)] = out.length; out.push([x, z]);
  }
  return out;
}

// blocked(x,z): true where a tree must not stand (buildings, roads). Returns the added instanced meshes.
export function addVegetation({ outdoor, heightAt, areas, trees, roads, roadW, blocked, inPoly, quality = 1 }) {
  const lists = { euca: [], broad: [], pine: [], shrub: [], palm: [] };
  const put = (type, x, z, k = 1) => { if (!blocked(x, z)) lists[type].push([x, z, k]); };
  const pick = (w) => { let r = rnd(), s = 0; for (const [t, p] of Object.entries(w)) if (r < (s += p)) return t; return 'broad'; };
  for (const [x, z] of trees) put(pick({ broad: 0.55, euca: 0.2, palm: 0.1, pine: 0.15 }), x, z, 0.9 + rnd() * 0.5);
  let forestTotal = 0;
  for (const a of areas) {
    if (a.kind === 'forest') for (const [x, z] of poisson(a.pts, 5.2 / Math.sqrt(quality), (px, pz) => inPoly(a.pts, px, pz), 12000 - forestTotal)) { forestTotal++; put(pick({ euca: 0.55, broad: 0.28, pine: 0.17 }), x, z, 0.8 + rnd() * 0.55); }
    else if (a.kind === 'grass' || a.kind === 'pitch') {
      if (a.kind === 'pitch') continue;
      for (const [x, z] of poisson(a.pts, 24, (px, pz) => inPoly(a.pts, px, pz), 60)) if (rnd() < 0.35) put(pick({ broad: 0.7, euca: 0.15, palm: 0.15 }), x, z, 0.8 + rnd() * 0.5);
    }
  }
  // avenue trees: both sides of the main roads
  for (const r of roads) {
    if (r.bridge || !/^(secondary|tertiary|primary)$/.test(r.type)) continue;
    const off = roadW(r) / 2 + 3.2; let acc = 0, next = 6;
    for (let i = 1; i < r.pts.length; i++) {
      const [ax, az] = r.pts[i - 1], [bx, bz] = r.pts[i], L = Math.hypot(bx - ax, bz - az) || 1, nx = -(bz - az) / L, nz = (bx - ax) / L;
      while (next <= acc + L) { const t = (next - acc) / L, x = ax + (bx - ax) * t, z = az + (bz - az) * t; for (const s of [-1, 1]) put(rnd() < 0.8 ? 'broad' : 'palm', x + nx * off * s, z + nz * off * s, 0.7 + rnd() * 0.3); next += 17; }
      acc += L;
    }
  }
  // ---- LOD manager: every ~0.4 s re-bucket instances by distance into 3 InstancedMeshes per species (full / simplified / billboard)
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }), meshes = [], groups = [];
  mat.onBeforeCompile = (sh) => { // wind: sway grows with height, phase from the instance position
    sh.uniforms.uTime = windTime;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
#ifdef USE_INSTANCING
  vec3 wp = instanceMatrix[3].xyz; float hgt = clamp(position.y / 10.0, 0.0, 1.5);
  float sw = sin(uTime * 1.4 + wp.x * 0.07 + wp.z * 0.05) + 0.5 * sin(uTime * 2.7 + wp.x * 0.13);
  transformed.x += sw * 0.28 * hgt * hgt; transformed.z += cos(uTime * 1.1 + wp.z * 0.06) * 0.2 * hgt * hgt;
#endif`);
  };
  const bbMat = {}; for (const t of Object.keys(lists)) bbMat[t] = new THREE.MeshLambertMaterial({ map: billboardTexture(BB_COLOR[t]), alphaTest: 0.5, side: THREE.DoubleSide });
  const cross = (w, h) => { const a = new THREE.PlaneGeometry(w, h).translate(0, h / 2, 0), b = a.clone().rotateY(Math.PI / 2); return mergeGeometries([a, b]); };
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), ps = new THREE.Vector3(), col = new THREE.Color(), up = new THREE.Vector3(0, 1, 0);
  for (const [type, list] of Object.entries(lists)) {
    if (!list.length) continue;
    const inst = list.map(([x, z, k]) => ({ x, z, y: heightAt(x, z) - 0.2, k, ry: rnd() * 6.28, sx: 0.9 + rnd() * 0.2, sy: 0.85 + rnd() * 0.3, tone: 0.85 + rnd() * 0.3 }));
    const lod = [0, 1, 2].map((l) => {
      const geo = l < 2 ? MODELS[type](l) : cross(WIDTH[type], HEIGHT[type]), mesh = new THREE.InstancedMesh(geo, l < 2 ? mat : bbMat[type], inst.length);
      mesh.count = 0; mesh.frustumCulled = false; mesh.castShadow = false; mesh.receiveShadow = false; mesh.userData.tree = true; mesh.userData.lod = l; if (l < 2) mesh.setColorAt(0, col.setRGB(1, 1, 1));
      outdoor.add(mesh); meshes.push(mesh); return mesh;
    });
    groups.push({ type, inst, lod });
  }
  const R0 = 85 * 85, R1 = 320 * 320, R2 = 1100 * 1100;
  let lastX = 1e9, lastZ = 1e9, lastT = -1;
  function update(cam, now) {
    if (Math.hypot(cam.x - lastX, cam.z - lastZ) < 12 && now - lastT < 1.5) return; lastX = cam.x; lastZ = cam.z; lastT = now;
    for (const g of groups) {
      const n = [0, 0, 0];
      for (const t of g.inst) {
        const dx = t.x - cam.x, dz = t.z - cam.z, d2 = dx * dx + dz * dz, l = d2 < R0 ? 0 : d2 < R1 ? 1 : d2 < R2 ? 2 : -1; if (l < 0) continue;
        const mesh = g.lod[l], i = n[l]++;
        if (l < 2) { q.setFromAxisAngle(up, t.ry); sc.set(t.k * t.sx, t.k * t.sy, t.k * t.sx); mesh.setColorAt(i, col.setRGB(t.tone, t.tone, t.tone)); }
        else { q.setFromAxisAngle(up, Math.atan2(dx, dz)); sc.setScalar(t.k); }
        mesh.setMatrixAt(i, m4.compose(ps.set(t.x, t.y, t.z), q, sc));
      }
      for (let l = 0; l < 3; l++) { const m = g.lod[l]; m.count = n[l]; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
    }
  }
  update({ x: 0, z: 0 }, 0);
  return { meshes, update, counts: Object.fromEntries(Object.entries(lists).map(([k, v]) => [k, v.length])) };
}
