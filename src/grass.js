import * as THREE from 'three';

// 3D grass: blades instanced in a disc around the camera (re-generated when the camera moves ~10 m), only where the land cover is grass
// (OSM grass/pitch + unmapped ground at lower density; never on roads, buildings, forest, water, parking). Wind bends the tips; density fades with distance.
const GRASS = new Set(['grass', 'pitch']), NONE = new Set(['forest', 'water', 'parking', 'farm', 'track']);
export function createGrass({ parent, areas, getHeight, blocked, inPoly, half, windTime }) {
  // density raster, 4 m cells: 1 grass/pitch, 0.45 unmapped, 0 elsewhere
  const C = 4, N = Math.ceil((2 * half) / C), dens = new Float32Array(N * N).fill(0.45);
  for (const a of areas) {
    const v = GRASS.has(a.kind) ? 1 : NONE.has(a.kind) ? 0 : -1; if (v < 0) continue;
    const xs = a.pts.map((p) => p[0]), zs = a.pts.map((p) => p[1]);
    for (let j = Math.max(0, Math.floor((Math.min(...zs) + half) / C)); j <= Math.min(N - 1, Math.floor((Math.max(...zs) + half) / C)); j++)
      for (let i = Math.max(0, Math.floor((Math.min(...xs) + half) / C)); i <= Math.min(N - 1, Math.floor((Math.max(...xs) + half) / C)); i++)
        if (inPoly(a.pts, -half + (i + 0.5) * C, -half + (j + 0.5) * C)) dens[j * N + i] = v;
  }
  const densAt = (x, z) => { const i = Math.floor((x + half) / C), j = Math.floor((z + half) / C); return i < 0 || j < 0 || i >= N || j >= N ? 0 : dens[j * N + i]; };
  // blade: 3 segments, tapered, slightly bent; vertex color dark root -> light tip
  const H = 0.55, pos = [], col = [], idx = [], rows = 4;
  for (let r = 0; r <= rows; r++) { const t = r / rows, w = 0.045 * (1 - t * 0.85); pos.push(-w, t * H, t * t * 0.08, w, t * H, t * t * 0.08); const c = new THREE.Color().setHSL(0.24, 0.45, 0.1 + t * 0.3); col.push(c.r, c.g, c.b, c.r, c.g, c.b); }
  for (let r = 0; r < rows; r++) { const a = r * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); geo.setIndex(idx); geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = windTime;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>' + String.fromCharCode(10) + 'uniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
#ifdef USE_INSTANCING
  vec3 wp = instanceMatrix[3].xyz; float t = position.y / 0.55;
  transformed.x += (sin(uTime * 2.1 + wp.x * 0.35 + wp.z * 0.2) * 0.07 + sin(uTime * 4.0 + wp.z * 0.9) * 0.02) * t * t;
#endif`);
  };
  const MAX = 32000, mesh = new THREE.InstancedMesh(geo, mat, MAX); mesh.count = 0; mesh.frustumCulled = false; mesh.receiveShadow = true; mesh.setColorAt(0, new THREE.Color(1, 1, 1)); parent.add(mesh);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s3 = new THREE.Vector3(), p3 = new THREE.Vector3(), c3 = new THREE.Color(), up = new THREE.Vector3(0, 1, 0);
  const hash = (x, z, k) => { const v = Math.sin(x * 127.1 + z * 311.7 + k * 74.7) * 43758.5453; return v - Math.floor(v); };
  let lx = 1e9, lz = 1e9, lr = 0;
  return {
    mesh,
    update(cam, R) { // R = radius in meters (0 = off)
      if (!R || cam.y > 60) { mesh.count = 0; lr = 0; return; }
      if (Math.hypot(cam.x - lx, cam.z - lz) < 8 && R === lr) return; lx = cam.x; lz = cam.z; lr = R;
      const cell = 1.15, i0 = Math.floor((cam.x - R) / cell), i1 = Math.ceil((cam.x + R) / cell), j0 = Math.floor((cam.z - R) / cell), j1 = Math.ceil((cam.z + R) / cell); let n = 0;
      for (let j = j0; j <= j1 && n < MAX - 4; j++) for (let i = i0; i <= i1 && n < MAX - 4; i++) {
        const cx = (i + hash(i, j, 1)) * cell, cz = (j + hash(i, j, 2)) * cell, d = Math.hypot(cx - cam.x, cz - cam.z); if (d > R) continue;
        const dn = densAt(cx, cz); if (dn <= 0 || blocked(cx, cz)) continue;
        const fade = Math.min(1, (R - d) / (R * 0.3)), blades = hash(i, j, 3) < dn ? 3 : hash(i, j, 4) < dn ? 1 : 0;
        const y = getHeight(cx, cz); if (Math.abs(getHeight(cx + 0.8, cz) - y) > 0.6 || Math.abs(getHeight(cx, cz + 0.8) - y) > 0.6) continue; // skip steep ground
        for (let b = 0; b < blades; b++) {
          const ox = (hash(i, j, 10 + b) - 0.5) * cell, oz = (hash(i, j, 20 + b) - 0.5) * cell, k = (0.7 + hash(i, j, 30 + b) * 0.9) * fade;
          q.setFromAxisAngle(up, hash(i, j, 40 + b) * 6.28); s3.set(1, k, 1); mesh.setMatrixAt(n, m4.compose(p3.set(cx + ox, y, cz + oz), q, s3));
          const t = 0.75 + hash(i, j, 50 + b) * 0.5; mesh.setColorAt(n, c3.setRGB(t, t * (0.95 + hash(i, j, 60 + b) * 0.1), t * 0.8)); n++;
        }
      }
      mesh.count = n; mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    },
  };
}
