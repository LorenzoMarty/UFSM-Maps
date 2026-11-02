import * as THREE from 'three';
import { getHeight, TERRAIN } from './terrain.js';

// Terrain as 128 m tiles with 3 LODs (2 m / 4 m / 8 m grid) sampled from getHeight(). LOD0 is built lazily, with skirts to hide cracks.
// Far LODs sit slightly below the true surface so coarse triangles never poke through the (fine) road ribbons.
const TILE = 128, LOD_OFFSET = [0, -0.3, -0.7], LOD_DIST = [260, 900]; // lod 2 = one coarse base mesh for the whole map (16 m grid), always drawn below the tiles
export function createTerrainTiles({ parent, material }) {
  const { half } = TERRAIN, count = Math.ceil((2 * half) / TILE), tiles = [], group = new THREE.Group(); group.name = 'terrain'; parent.add(group);
  const origin = -count * TILE / 2;
  function build(tx, tz, lod) {
    const step = 2 << lod, cells = TILE / step, x0 = origin + tx * TILE, z0 = origin + tz * TILE, nv = cells + 1, skirt = lod === 0 ? 2.5 : 4;
    const vcount = nv * nv + 4 * nv, pos = new Float32Array(vcount * 3), nor = new Float32Array(vcount * 3), uv = new Float32Array(vcount * 2), idx = [];
    const put = (k, x, z, y, drop) => {
      const e = step, nx = getHeight(x - e, z) - getHeight(x + e, z), nz = getHeight(x, z - e) - getHeight(x, z + e), l = Math.hypot(nx, 2 * e, nz);
      pos.set([x, y - drop, z], k * 3); nor.set([nx / l, (2 * e) / l, nz / l], k * 3); uv.set([(x + half) / (2 * half), 1 - (z + half) / (2 * half)], k * 2);
    };
    for (let j = 0; j < nv; j++) for (let i = 0; i < nv; i++) { const x = x0 + i * step, z = z0 + j * step; put(j * nv + i, x, z, getHeight(x, z) + LOD_OFFSET[lod], 0); }
    for (let j = 0; j < cells; j++) for (let i = 0; i < cells; i++) { const a = j * nv + i, b = a + 1, c = a + nv, d = c + 1; idx.push(a, c, d, a, d, b); } // same a-d diagonal as getHeight()
    // skirts: duplicate border vertices lower down
    let k = nv * nv; const edge = (get) => { for (let q = 0; q < nv; q++) { const src = get(q); put(k + q, pos[src * 3], pos[src * 3 + 2], pos[src * 3 + 1], skirt); }
      for (let q = 0; q < nv - 1; q++) { const a = get(q), b = get(q + 1), c = k + q, d = k + q + 1; idx.push(a, b, c, b, d, c, a, c, b, b, c, d); } k += nv; }; // both windings: skirts are only there to hide cracks
    edge((q) => q); edge((q) => (nv - 1) * nv + q); edge((q) => q * nv); edge((q) => q * nv + nv - 1);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx.length > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1)); g.computeBoundingSphere();
    const m = new THREE.Mesh(g, material); m.receiveShadow = true; m.matrixAutoUpdate = false; return m;
  }
  { // coarse base: hides cracks between tiles and covers everything beyond the LOD1 radius with a single draw call
    const step = 16, nv = Math.floor((2 * origin * -1) / step) + 1, x0 = origin, pos = new Float32Array(nv * nv * 3), nor = new Float32Array(nv * nv * 3), uv = new Float32Array(nv * nv * 2), idx = [];
    for (let j = 0; j < nv; j++) for (let i = 0; i < nv; i++) { const x = x0 + i * step, z = x0 + j * step, k = j * nv + i, e = step, nx = getHeight(x - e, z) - getHeight(x + e, z), nz = getHeight(x, z - e) - getHeight(x, z + e), l = Math.hypot(nx, 2 * e, nz);
      pos.set([x, getHeight(x, z) + LOD_OFFSET[2], z], k * 3); nor.set([nx / l, (2 * e) / l, nz / l], k * 3); uv.set([(x + half) / (2 * half), 1 - (z + half) / (2 * half)], k * 2); }
    for (let j = 0; j < nv - 1; j++) for (let i = 0; i < nv - 1; i++) { const a = j * nv + i, b = a + 1, c = a + nv, d = c + 1; idx.push(a, c, d, a, d, b); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(new THREE.Uint32BufferAttribute(idx, 1));
    const m = new THREE.Mesh(g, material); m.receiveShadow = true; m.frustumCulled = false; group.add(m);
  }
  for (let tz = 0; tz < count; tz++) for (let tx = 0; tx < count; tx++) tiles.push({ tx, tz, cx: origin + (tx + 0.5) * TILE, cz: origin + (tz + 0.5) * TILE, lods: [null, null], shown: -2 });
  let builds = 0;
  function show(t, lod) { if (t.shown === lod) return; if (t.shown >= 0) t.lods[t.shown].visible = false; if (lod < 0) { t.shown = -1; return; } if (!t.lods[lod]) { t.lods[lod] = build(t.tx, t.tz, lod); group.add(t.lods[lod]); builds++; } t.lods[lod].visible = true; t.shown = lod; }
  return {
    group, tiles, get meshes() { return tiles.flatMap((t) => t.lods.filter(Boolean)); },
    update(cam, budget = 40) { // call every few frames; `budget` caps geometry built per call (lod0 = 8, lod1 = 2)
      const cost = [8, 2];
      for (const t of tiles) {
        const dx = Math.max(Math.abs(cam.x - t.cx) - TILE / 2, 0), dz = Math.max(Math.abs(cam.z - t.cz) - TILE / 2, 0), d = Math.hypot(dx, dz, Math.max(0, cam.y - 5)), want = d < LOD_DIST[0] ? 0 : d < LOD_DIST[1] ? 1 : -1;
        if (want === t.shown) continue;
        if (want >= 0 && !t.lods[want]) { if (budget < cost[want]) { if (want === 0 && t.shown < 0 && !t.lods[1]) { /* wait */ } continue; } budget -= cost[want]; }
        show(t, want);
      }
    },
    stats: () => ({ tiles: tiles.length, built: builds }),
  };
}
