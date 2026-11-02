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
const MODELS = {
  euca: () => mergeGeometries([part(new THREE.CylinderGeometry(0.22, 0.34, 9, 5), T, 4.5), part(new THREE.IcosahedronGeometry(2.3, 0), 0x55803f, 10.6, 1, 2.5, 1)]),
  broad: () => mergeGeometries([part(new THREE.CylinderGeometry(0.35, 0.5, 3.6, 5), T, 1.8), part(new THREE.IcosahedronGeometry(4.2, 1), 0x4f8a3f, 6.4, 1.1, 0.8, 1.1)]),
  pine: () => mergeGeometries([part(new THREE.CylinderGeometry(0.25, 0.35, 3, 5), T, 1.5), part(new THREE.ConeGeometry(3, 4.2, 7), 0x2f5f3c, 5), part(new THREE.ConeGeometry(2.4, 3.6, 7), 0x2f5f3c, 7.6), part(new THREE.ConeGeometry(1.6, 3, 7), 0x2f5f3c, 9.8)]),
  shrub: () => part(new THREE.IcosahedronGeometry(1.3, 0), 0x5b8f45, 0.8, 1.3, 0.8, 1.2),
  palm: () => mergeGeometries([part(new THREE.CylinderGeometry(0.2, 0.3, 7, 5), 0x8a7455, 3.5), part(new THREE.IcosahedronGeometry(2.4, 0), 0x6f9a3c, 7.4, 1, 0.35, 1)]),
};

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
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), ps = new THREE.Vector3(), col = new THREE.Color(), up = new THREE.Vector3(0, 1, 0);
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }), meshes = [];
  for (const [type, list] of Object.entries(lists)) {
    if (!list.length) continue;
    const mesh = new THREE.InstancedMesh(MODELS[type](), mat, list.length);
    list.forEach(([x, z, k], i) => {
      q.setFromAxisAngle(up, rnd() * 6.28); sc.set(k * (0.9 + rnd() * 0.2), k * (0.85 + rnd() * 0.3), k * (0.9 + rnd() * 0.2));
      mesh.setMatrixAt(i, m4.compose(ps.set(x, heightAt(x, z) - 0.2, z), q, sc));
      mesh.setColorAt(i, col.setHSL(0.02 * (rnd() - 0.5) + 0.0, 0, 0.85 + rnd() * 0.3)); // brightness variation (hue untouched)
    });
    mesh.castShadow = false; mesh.receiveShadow = false; mesh.userData.tree = true; outdoor.add(mesh); meshes.push(mesh); // tree shadows only on 'high' (see env.setQuality)
  }
  return { meshes, counts: Object.fromEntries(Object.entries(lists).map(([k, v]) => [k, v.length])) };
}
