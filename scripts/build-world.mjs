// Offline world build (Phase 1): terrain + road network the way real engineering does it.
//   1. base DEM (src/terrain.json, 10 m, SRTM-derived) -> 2 m grid by bicubic resampling + Gaussian smoothing
//   2. car roads -> merged graph (junction nodes shared) -> vertical profile = smoothed terrain, grade-limited, same height at every junction
//   3. terrain GRADING: the heightfield is rewritten under each road corridor (flat across the width) with cut/fill slopes (~1:2.2) at the edges
//   4. building pads: terrain levelled under every footprint, foundation depth recorded so no wall floats
// Outputs (public/world): height.bin (Int16, cm, row-major z then x), world.json, roads.json (graded centerlines with y), pads.json.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { roads, roadW, ROAD_W, buildings } from '../src/data.js';

const T = JSON.parse(readFileSync('src/terrain.json'));
const HALF = 1650, STEP = 2, N = (2 * HALF) / STEP + 1;
const t0 = Date.now(), log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), smooth = (t) => t * t * (3 - 2 * t);

// ---- 1. base grid
const src = (i, j) => T.h[clamp(j, 0, T.n - 1) * T.n + clamp(i, 0, T.n - 1)] / 10;
const cr = (p0, p1, p2, p3, t) => 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t);
const base = new Float32Array(N * N);
for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
  const u = (i * STEP) / T.step, v = (j * STEP) / T.step, iu = Math.floor(u), iv = Math.floor(v), fu = u - iu, fv = v - iv, rows = [];
  for (let m = -1; m <= 2; m++) rows.push(cr(src(iu - 1, iv + m), src(iu, iv + m), src(iu + 1, iv + m), src(iu + 2, iv + m), fu));
  base[j * N + i] = cr(rows[0], rows[1], rows[2], rows[3], fv);
}
{ // separable Gaussian, sigma 10 m: removes the stair-steps of the 30 m source
  const sig = 10 / STEP, R = Math.ceil(sig * 3), k = Array.from({ length: 2 * R + 1 }, (_, i) => Math.exp(-((i - R) ** 2) / (2 * sig * sig))), ks = k.reduce((a, b) => a + b);
  const tmp = new Float32Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { let s = 0; for (let m = -R; m <= R; m++) s += k[m + R] * base[j * N + clamp(i + m, 0, N - 1)]; tmp[j * N + i] = s / ks; }
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { let s = 0; for (let m = -R; m <= R; m++) s += k[m + R] * tmp[clamp(j + m, 0, N - 1) * N + i]; base[j * N + i] = s / ks; }
}
log('base grid', N + 'x' + N);
const hAtBase = (x, z) => { const fx = clamp((x + HALF) / STEP, 0, N - 1.001), fz = clamp((z + HALF) / STEP, 0, N - 1.001), i = fx | 0, j = fz | 0, a = fx - i, b = fz - j; return base[j * N + i] * (1 - a) * (1 - b) + base[j * N + i + 1] * a * (1 - b) + base[(j + 1) * N + i] * (1 - a) * b + base[(j + 1) * N + i + 1] * a * b; };

// ---- 2. road graph (car roads only; bridges keep their own deck)
const car = roads.filter((r) => ROAD_W[r.type] && !r.bridge);
const key = (x, z) => `${Math.round(x * 20)},${Math.round(z * 20)}`, vid = new Map(), VX = [], VZ = [], nbr = [], roadV = [];
const vert = (x, z) => { const k = key(x, z); let i = vid.get(k); if (i === undefined) { i = VX.length; vid.set(k, i); VX.push(x); VZ.push(z); nbr.push([]); } return i; };
for (const r of car) {
  const ids = [];
  for (let s = 1; s < r.pts.length; s++) {
    const [ax, az] = r.pts[s - 1], [bx, bz] = r.pts[s], L = Math.hypot(bx - ax, bz - az), k = Math.max(1, Math.ceil(L / STEP));
    for (let q = (s === 1 ? 0 : 1); q <= k; q++) { const id = vert(ax + ((bx - ax) * q) / k, az + ((bz - az) * q) / k); if (ids.at(-1) !== id) ids.push(id); }
  }
  for (let q = 1; q < ids.length; q++) { const a = ids[q - 1], b = ids[q]; if (a !== b && !nbr[a].includes(b)) { nbr[a].push(b); nbr[b].push(a); } }
  roadV.push(ids);
}
const NV = VX.length, H = new Float32Array(NV), B0 = new Float32Array(NV), VW = new Float32Array(NV);
for (let r = 0; r < car.length; r++) for (const v of roadV[r]) VW[v] = Math.max(VW[v], roadW(car[r])); // widest road through each vertex
for (let i = 0; i < NV; i++) B0[i] = H[i] = hAtBase(VX[i], VZ[i]);
log('road graph:', NV, 'vertices,', car.length, 'roads');
for (let it = 0; it < 400; it++) { // Laplacian smoothing along the network: junctions average all incident roads -> one height per junction
  const nx = new Float32Array(NV);
  for (let i = 0; i < NV; i++) { const n = nbr[i]; if (!n.length) { nx[i] = H[i]; continue; } let a = 0; for (const j of n) a += H[j]; nx[i] = H[i] + 0.5 * (a / n.length - H[i]) + 0.004 * (B0[i] - H[i]); }
  H.set(nx);
}
const MAXG = 0.09; // grade limit 9 %
for (let pass = 0; pass < 4000; pass++) {
  let worst = 0;
  for (let i = 0; i < NV; i++) for (const j of nbr[i]) {
    if (j < i) continue; const len = Math.max(0.5, Math.hypot(VX[j] - VX[i], VZ[j] - VZ[i])), d = H[j] - H[i], lim = MAXG * len;
    if (Math.abs(d) > lim) { const ex = (Math.abs(d) - lim) / 2 * Math.sign(d) * 0.9; H[i] += ex; H[j] -= ex; worst = Math.max(worst, Math.abs(d) / len); }
  }
  if (worst < MAXG * 1.03) { log('grade clamp converged in', pass, 'passes'); break; }
}
{ const g = []; for (let i = 0; i < NV; i++) for (const j of nbr[i]) if (j > i) { const L = Math.hypot(VX[j] - VX[i], VZ[j] - VZ[i]); if (L >= 0.5) g.push(Math.abs(H[j] - H[i]) / L * 100); } g.sort((a, b) => a - b); log('road grade % p50/p99/max:', g[g.length >> 1].toFixed(1), g[Math.floor(g.length * 0.99)].toFixed(1), g.at(-1).toFixed(1)); }

// ---- 3. grading
const out = Float32Array.from(base);
const bestS = new Float32Array(N * N).fill(1), bestH = new Float32Array(N * N), bestP = new Float32Array(N * N).fill(1e9); // P = s*1000 + d: inside a corridor (s = 0) the NEAREST segment wins
const SW = (w) => (w >= 6 ? 1.8 : 0), PAD = 2.9; // sidewalk width; extra margin = one grid diagonal so every triangle under the ribbon is graded
function stamp(ax, az, ah, bx, bz, bh, R0, baseArr, protect) {
  const sl = 14, R1 = R0 + sl, x0 = Math.min(ax, bx) - R1, x1 = Math.max(ax, bx) + R1, z0 = Math.min(az, bz) - R1, z1 = Math.max(az, bz) + R1;
  const i0 = Math.max(0, Math.floor((x0 + HALF) / STEP)), i1 = Math.min(N - 1, Math.ceil((x1 + HALF) / STEP)), j0 = Math.max(0, Math.floor((z0 + HALF) / STEP)), j1 = Math.min(N - 1, Math.ceil((z1 + HALF) / STEP));
  const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1;
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const x = -HALF + i * STEP, z = -HALF + j * STEP, t = clamp(((x - ax) * dx + (z - az) * dz) / L2, 0, 1), d = Math.hypot(x - ax - t * dx, z - az - t * dz);
    if (d > R1) continue; const h = ah + (bh - ah) * t, b = baseArr[j * N + i], Ls = Math.max(2.5, 2.2 * Math.abs(h - b)), s = clamp((d - R0) / Ls, 0, 1), c = j * N + i;
    const p = s * 1000 + d; if (p < bestP[c] && s < protect[c]) { bestP[c] = p; bestS[c] = s; bestH[c] = h; }
  }
}
const protect0 = new Float32Array(N * N).fill(2);
for (let r = 0; r < car.length; r++) {
  const w = roadW(car[r]), R0 = w / 2 + 0.3 + SW(w) + PAD, ids = roadV[r];
  for (let q = 1; q < ids.length; q++) stamp(VX[ids[q - 1]], VZ[ids[q - 1]], H[ids[q - 1]], VX[ids[q]], VZ[ids[q]], H[ids[q]], R0, base, protect0);
}
for (let c = 0; c < N * N; c++) if (bestS[c] < 1) out[c] = bestH[c] + (base[c] - bestH[c]) * smooth(bestS[c]);
log('roads graded');

// ---- 4. building pads
const roadS = Float32Array.from(bestS), pads = {};
const inPoly = (pts, x, z) => { let c = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) if ((pts[i][1] > z) !== (pts[j][1] > z) && x < ((pts[j][0] - pts[i][0]) * (z - pts[i][1])) / (pts[j][1] - pts[i][1]) + pts[i][0]) c = !c; return c; };
const segDist = (pts, x, z) => { let d = Infinity; for (let i = 0; i < pts.length; i++) { const [ax, az] = pts[i], [bx, bz] = pts[(i + 1) % pts.length], dx = bx - ax, dz = bz - az, t = clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1), 0, 1); d = Math.min(d, Math.hypot(x - ax - t * dx, z - az - t * dz)); } return d; };
const afterRoads = Float32Array.from(out); bestS.fill(1); bestP.fill(1e9);
const padInfo = [];
for (const b of buildings) {
  const xs = b.pts.map((p) => p[0]), zs = b.pts.map((p) => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs), hs = [];
  for (let z = z0; z <= z1; z += STEP / 2) for (let x = x0; x <= x1; x += STEP / 2) if (inPoly(b.pts, x, z)) { const fx = clamp((x + HALF) / STEP, 0, N - 1.001), fz = clamp((z + HALF) / STEP, 0, N - 1.001); hs.push(afterRoads[Math.round(fz) * N + Math.round(fx)]); }
  if (!hs.length) { const fx = clamp(Math.round((b.x + HALF) / STEP), 0, N - 1), fz = clamp(Math.round((b.z + HALF) / STEP), 0, N - 1); hs.push(afterRoads[fz * N + fx]); }
  hs.sort((a, c) => a - c); const floor = hs[Math.floor(hs.length * 0.2)]; padInfo.push({ b, floor, R0: 1.0 + PAD });
}
for (const { b, floor, R0 } of padInfo) {
  const xs = b.pts.map((p) => p[0]), zs = b.pts.map((p) => p[1]), R1 = R0 + 14;
  const i0 = Math.max(0, Math.floor((Math.min(...xs) - R1 + HALF) / STEP)), i1 = Math.min(N - 1, Math.ceil((Math.max(...xs) + R1 + HALF) / STEP)), j0 = Math.max(0, Math.floor((Math.min(...zs) - R1 + HALF) / STEP)), j1 = Math.min(N - 1, Math.ceil((Math.max(...zs) + R1 + HALF) / STEP));
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const x = -HALF + i * STEP, z = -HALF + j * STEP, c = j * N + i, d = inPoly(b.pts, x, z) ? 0 : segDist(b.pts, x, z); if (d > R1) continue;
    const s = clamp((d - R0) / Math.max(3, 2.2 * Math.abs(floor - afterRoads[c])), 0, 1);
    const p = s * 1000 + d; if (p < bestP[c] && s < roadS[c]) { bestP[c] = p; bestS[c] = s; bestH[c] = floor; }
  }
}
for (let c = 0; c < N * N; c++) if (bestS[c] < 1 && bestS[c] < roadS[c]) out[c] = bestH[c] + (afterRoads[c] - bestH[c]) * smooth(bestS[c]);
for (const { b, floor } of padInfo) { // foundation: deepest terrain around the footprint (within 5 m) after grading
  let lo = floor; const xs = b.pts.map((p) => p[0]), zs = b.pts.map((p) => p[1]);
  for (let z = Math.min(...zs) - 5; z <= Math.max(...zs) + 5; z += STEP) for (let x = Math.min(...xs) - 5; x <= Math.max(...xs) + 5; x += STEP) { const d = inPoly(b.pts, x, z) ? 0 : segDist(b.pts, x, z); if (d <= 5) { const i = clamp(Math.round((x + HALF) / STEP), 0, N - 1), j = clamp(Math.round((z + HALF) / STEP), 0, N - 1); lo = Math.min(lo, out[j * N + i]); } }
  pads[b.id] = { floor: +floor.toFixed(2), found: +(lo - 0.25).toFixed(2) };
}
log('building pads', Object.keys(pads).length);

// ---- outputs
mkdirSync('public/world', { recursive: true });
const i16 = new Int16Array(N * N); let mn = 1e9, mx = -1e9;
for (let c = 0; c < N * N; c++) { i16[c] = Math.round(out[c] * 100); mn = Math.min(mn, out[c]); mx = Math.max(mx, out[c]); }
writeFileSync('public/world/height.bin', Buffer.from(i16.buffer));
writeFileSync('public/world/world.json', JSON.stringify({ half: HALF, step: STEP, n: N, min: +mn.toFixed(2), max: +mx.toFixed(2), base: T.base }));
writeFileSync('public/world/pads.json', JSON.stringify(pads));
writeFileSync('public/world/roads.json', JSON.stringify(car.map((r, i) => ({ id: roads.indexOf(r), pts: roadV[i].map((v) => [+VX[v].toFixed(2), +VZ[v].toFixed(2), +H[v].toFixed(2)]) }))));
// junctions (degree >= 3) for the ribbon builder
const junc = []; for (let i = 0; i < NV; i++) if (nbr[i].length >= 3) junc.push([+VX[i].toFixed(1), +VZ[i].toFixed(1), +H[i].toFixed(2), +(VW[i] / 2 + 2.5).toFixed(1)]); // [x, z, y, clear radius]
writeFileSync('public/world/junctions.json', JSON.stringify(junc));
log('wrote height.bin', (i16.byteLength / 1048576).toFixed(1) + ' MB; junctions', junc.length, '| height range', mn.toFixed(1), mx.toFixed(1));
// ---- audit: how far did grading move the terrain, and cross-slope over the corridors now
{ let moved = 0, n = 0; for (let c = 0; c < N * N; c++) if (Math.abs(out[c] - base[c]) > 0.05) moved++; log('cells changed by grading:', moved, '(' + ((moved / (N * N)) * 100).toFixed(1) + '% of the map)'); }
