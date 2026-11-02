import * as THREE from 'three';

// Road ribbons with a real cross-section, built from the graded centerlines (heights from the offline network, so every junction
// has ONE height and the terrain is already flat under the ribbon). Near LOD (128 m tiles, built lazily): asphalt, curb face (14 cm),
// sidewalk top, outer face, painted marks, footways. Far LOD (512 m cells, always on): flat asphalt + sidewalk at 6 m steps, sunk 20 cm
// so it never z-fights with the near geometry (terrain LOD0 hides it up close; LOD1/2 terrain sits lower than it).
const TILE = 128, SUPER = 512, NEAR_DIST = 300, ROAD = 0.03, CURB = 0.14, SW_W = 1.8, FAR_SINK = -0.2;
const V = (x, y, z) => [x, y, z];

export function createRoadMeshes({ parent, roads, roadW, ROAD_W, roadNet, junctions, getHeight, bridgeOf, mats, half }) {
  const count = Math.ceil((2 * half) / TILE), origin = -count * TILE / 2, scount = Math.ceil((2 * half) / SUPER), sorigin = -scount * SUPER / 2;
  const root = new THREE.Group(); root.name = 'roads'; parent.add(root);
  // ---- junction clear zones (curb/sidewalk/marks stop here so crossing roads do not cut each other)
  const JC = 24, jgrid = new Map();
  for (const [x, z, , r] of junctions) { const k = `${Math.floor(x / JC)},${Math.floor(z / JC)}`; (jgrid.get(k) ?? jgrid.set(k, []).get(k)).push([x, z, r]); }
  const nearJ = (x, z, extra = 0) => { const cx = Math.floor(x / JC), cz = Math.floor(z / JC); for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const [jx, jz, r] of jgrid.get(`${cx + i},${cz + j}`) ?? []) if (Math.hypot(x - jx, z - jz) < r + extra) return true; return false; };

  // ---- polylines -> frames
  const R = [], resample = (pts, stepM, yfn) => { // pts [x,z] (+y); returns [[x,z,y]]
    const out = [];
    for (let s = 1; s < pts.length; s++) { const [ax, az] = pts[s - 1], [bx, bz] = pts[s], L = Math.hypot(bx - ax, bz - az), k = Math.max(1, Math.ceil(L / stepM)); for (let q = s === 1 ? 0 : 1; q <= k; q++) { const x = ax + ((bx - ax) * q) / k, z = az + ((bz - az) * q) / k; out.push([x, z, yfn(x, z)]); } }
    return out;
  };
  const add = (pts, o) => {
    const m = pts.length; if (m < 2) return;
    const lat = new Float32Array(m * 2), sc = new Float32Array(m), cum = new Float32Array(m), seg = []; // seg[i] = unit left normal of segment i
    for (let i = 0; i < m - 1; i++) { const dx = pts[i + 1][0] - pts[i][0], dz = pts[i + 1][1] - pts[i][1], l = Math.hypot(dx, dz) || 1; seg.push([-dz / l, dx / l]); cum[i + 1] = cum[i] + l; }
    for (let i = 0; i < m; i++) {
      const a = seg[Math.max(0, i - 1)], b = seg[Math.min(m - 2, i)]; let lx = a[0] + b[0], lz = a[1] + b[1]; const l = Math.hypot(lx, lz) || 1; lx /= l; lz /= l;
      lat[i * 2] = lx; lat[i * 2 + 1] = lz; sc[i] = Math.min(1.8, 1 / Math.max(0.55, lx * b[0] + lz * b[1]));
    }
    R.push({ pts, lat, sc, cum, ...o });
  };
  const netById = new Map(roadNet.map((r) => [r.id, r]));
  roads.forEach((r, ri) => {
    if (r.crossing) return; // zebra bars are drawn separately
    if (r.bridge) { const b = bridgeOf.get(r); if (!b) return; add(resample(r.pts, 2, (x, z) => b.yAt(x, z)), { kind: 'car', a: roadW(r) / 2, walk: false, mark: true, oneway: r.oneway, bridge: true }); return; }
    if (ROAD_W[r.type]) { const n = netById.get(ri); if (!n) return; const w = roadW(r); add(n.pts, { kind: 'car', a: w / 2, walk: w >= 6, mark: w >= 6, oneway: r.oneway }); return; }
    add(resample(r.pts, 1, (x, z) => getHeight(x, z) + 0.06), { kind: 'foot', a: (r.type === 'cycleway' ? 2 : r.type === 'steps' ? 1.2 : 1.6) / 2 });
  });
  // ---- geometry buffers
  const mkbuf = () => ({ p: [], n: [], u: [], c: [], l: [] });
  const tri = (b, A, B, C, nrm, uvs, col, lats) => {
    const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2], vx = C[0] - A[0], vy = C[1] - A[1], vz = C[2] - A[2];
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx, flip = cx * nrm[0] + cy * nrm[1] + cz * nrm[2] < 0, T = flip ? [A, C, B] : [A, B, C], U = flip ? [uvs[0], uvs[2], uvs[1]] : uvs, LT = lats && (flip ? [lats[0], lats[2], lats[1]] : lats);
    for (let k = 0; k < 3; k++) { b.p.push(...T[k]); b.n.push(...nrm); b.u.push(...U[k]); if (col) b.c.push(...col); if (LT) b.l.push(...LT[k]); }
  };
  const quad = (b, A, B, C, D, nrm, uA, uB, uC, uD, col, lt) => { tri(b, A, B, C, nrm, [uA, uB, uC], col, lt && [lt[0], lt[1], lt[2]]); tri(b, A, C, D, nrm, [uA, uC, uD], col, lt && [lt[0], lt[2], lt[3]]); };
  const P = (r, i, off, y) => V(r.pts[i][0] + r.lat[i * 2] * off * r.sc[i], y, r.pts[i][1] + r.lat[i * 2 + 1] * off * r.sc[i]);
  const UP = [0, 1, 0], YEL = [0.89, 0.72, 0.23], WHT = [0.95, 0.95, 0.95];

  function segNear(R_, r, i, B) { // one 2 m segment between samples i and i+1
    const j = i + 1, a = r.a, y0 = r.pts[i][2], y1 = r.pts[j][2], bridge = r.bridge, yA0 = bridge ? y0 : y0 + ROAD, yA1 = bridge ? y1 : y1 + ROAD;
    const s0 = r.cum[i], s1 = r.cum[j], mx = (r.pts[i][0] + r.pts[j][0]) / 2, mz = (r.pts[i][1] + r.pts[j][1]) / 2, inJ = nearJ(mx, mz);
    if (r.kind === 'foot') { quad(B.foot, P(r, i, -a, y0), P(r, i, a, y0), P(r, j, a, y1), P(r, j, -a, y1), UP, [0, s0 / 3], [a * 2 / 3, s0 / 3], [a * 2 / 3, s1 / 3], [0, s1 / 3]); return; } // 3 m per texture tile on both axes
    quad(B.asphalt, P(r, i, -a, yA0), P(r, i, a, yA0), P(r, j, a, yA1), P(r, j, -a, yA1), UP, [0, s0 / 4], [a / 2, s0 / 4], [a / 2, s1 / 4], [0, s1 / 4], null, [[-a, a], [a, a], [a, a], [-a, a]]);
    if (r.walk && !inJ) for (const sg of [-1, 1]) {
      const o1 = sg * a, o2 = sg * (a + SW_W), yS0 = y0 + CURB + ROAD, yS1 = y1 + CURB + ROAD, lat = sg;
      quad(B.walk, P(r, i, o1, yA0), P(r, j, o1, yA1), P(r, j, o1, yS1), P(r, i, o1, yS0), [-lat * r.lat[i * 2], 0, -lat * r.lat[i * 2 + 1]], [s0 / 2, 0.42], [s1 / 2, 0.42], [s1 / 2, 0.42 + CURB / 2], [s0 / 2, 0.42 + CURB / 2]); // curb face (toward the road); uv at the same texel density as the top
      quad(B.walk, P(r, i, o1, yS0), P(r, i, o2, yS0), P(r, j, o2, yS1), P(r, j, o1, yS1), UP, [0, s0 / 2], [1, s0 / 2], [1, s1 / 2], [0, s1 / 2]); // sidewalk top
      quad(B.walk, P(r, i, o2, yS0), P(r, j, o2, yS1), P(r, j, o2, y1), P(r, i, o2, y0), [lat * r.lat[i * 2], 0, lat * r.lat[i * 2 + 1]], [s0 / 2, 0.42], [s1 / 2, 0.42], [s1 / 2, 0.42 + CURB / 2], [s0 / 2, 0.42 + CURB / 2]); // outer face
    }
    if (r.mark && !inJ && !nearJ(mx, mz, 3)) {
      const line = (off, wd, col) => quad(B.mark, P(r, i, off - wd / 2, yA0 + 0.02), P(r, i, off + wd / 2, yA0 + 0.02), P(r, j, off + wd / 2, yA1 + 0.02), P(r, j, off - wd / 2, yA1 + 0.02), UP, [0, 0], [1, 0], [1, 1], [0, 1], col);
      if (!r.oneway) line(0, 0.14, YEL); line(-(a - 0.3), 0.12, WHT); line(a - 0.3, 0.12, WHT);
    }
  }
  const toMesh = (B, mat, name) => {
    if (!B.p.length) return null; const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(B.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(B.n, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(B.u, 2));
    if (B.c.length) g.setAttribute('color', new THREE.Float32BufferAttribute(B.c, 3)); if (B.l.length) g.setAttribute('lat', new THREE.Float32BufferAttribute(B.l, 2)); g.computeBoundingSphere();
    const m = new THREE.Mesh(g, mat); m.receiveShadow = true; m.name = name; m.matrixAutoUpdate = false; return m;
  };
  // ---- assign segments to near tiles; build far cells now
  const tileOf = (x, z) => Math.min(count - 1, Math.max(0, Math.floor((x - origin) / TILE))) + Math.min(count - 1, Math.max(0, Math.floor((z - origin) / TILE))) * count;
  const nearSegs = new Map(), tiles = new Map();
  R.forEach((r, ri) => { for (let i = 0; i < r.pts.length - 1; i++) { const k = tileOf((r.pts[i][0] + r.pts[i + 1][0]) / 2, (r.pts[i][1] + r.pts[i + 1][1]) / 2); (nearSegs.get(k) ?? nearSegs.set(k, []).get(k)).push([ri, i]); } });
  const farBufs = new Map();
  R.forEach((r) => {
    if (r.kind === 'foot') return; const stepV = 3;
    for (let i = 0; i < r.pts.length - 1; i += stepV) {
      const j = Math.min(r.pts.length - 1, i + stepV), mx = (r.pts[i][0] + r.pts[j][0]) / 2, mz = (r.pts[i][1] + r.pts[j][1]) / 2, k = Math.floor((mx - sorigin) / SUPER) + Math.floor((mz - sorigin) / SUPER) * scount;
      const B = farBufs.get(k) ?? farBufs.set(k, { asphalt: mkbuf(), walk: mkbuf() }).get(k), a = r.a, yA0 = r.pts[i][2] + ROAD + FAR_SINK, yA1 = r.pts[j][2] + ROAD + FAR_SINK;
      quad(B.asphalt, P(r, i, -a, yA0), P(r, i, a, yA0), P(r, j, a, yA1), P(r, j, -a, yA1), UP, [0, 0], [1, 0], [1, 1], [0, 1]);
      if (r.walk && !nearJ(mx, mz)) for (const sg of [-1, 1]) quad(B.walk, P(r, i, sg * a, yA0 + CURB), P(r, i, sg * (a + SW_W), yA0 + CURB), P(r, j, sg * (a + SW_W), yA1 + CURB), P(r, j, sg * a, yA1 + CURB), UP, [0, 0], [1, 0], [1, 1], [0, 1]);
    }
  });
  const far = new THREE.Group(); far.name = 'roads-far'; root.add(far);
  for (const B of farBufs.values()) for (const [k, mat] of [['asphalt', mats.asphalt], ['walk', mats.walk]]) { const m = toMesh(B[k], mat, 'far-' + k); if (m) far.add(m); }
  const near = new THREE.Group(); near.name = 'roads-near'; root.add(near);
  function buildTile(k) {
    const B = { asphalt: mkbuf(), walk: mkbuf(), mark: mkbuf(), foot: mkbuf() };
    for (const [ri, i] of nearSegs.get(k) ?? []) segNear(R, R[ri], i, B);
    const g = new THREE.Group(); for (const [kind, mat] of [['asphalt', mats.asphalt], ['walk', mats.walk], ['mark', mats.mark], ['foot', mats.foot]]) { const m = toMesh(B[kind], mat, 'near-' + kind); if (m) g.add(m); }
    near.add(g); return g;
  }
  let lastBuilt = 0;
  return {
    root, near, far, segments: R.reduce((s, r) => s + r.pts.length - 1, 0),
    update(cam) {
      let budget = 4;
      for (const [k] of nearSegs) {
        const tx = k % count, tz = Math.floor(k / count), cx = origin + (tx + 0.5) * TILE, cz = origin + (tz + 0.5) * TILE, d = Math.hypot(Math.max(Math.abs(cam.x - cx) - TILE / 2, 0), Math.max(Math.abs(cam.z - cz) - TILE / 2, 0), Math.max(0, cam.y - 5));
        let t = tiles.get(k);
        if (d < NEAR_DIST) { if (!t && budget-- > 0) { t = buildTile(k); tiles.set(k, t); lastBuilt++; } if (t) t.visible = true; } else if (t) t.visible = false;
      }
    },
    setMaterials(m) { Object.assign(mats, m); },
    stats: () => ({ segments: this?.segments, nearBuilt: tiles.size }),
  };
}
