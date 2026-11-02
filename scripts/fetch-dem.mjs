// Bake terrain: AWS Terrarium tiles (SRTM-derived) -> src/terrain.json (heights in decimeters, relative to Reitoria).
import { writeFileSync, readFileSync } from 'node:fs';
import { PNG } from 'pngjs';
const { origin, areas } = JSON.parse(readFileSync('src/campus.json'));
const Z = 14, HALF = 1650, STEP = 10, N = (2 * HALF) / STEP + 1;
const kx = 111320 * Math.cos((origin.lat * Math.PI) / 180), kz = 110540;
const px = (lat, lon) => {
  const n = 256 * 2 ** Z, r = (lat * Math.PI) / 180;
  return [((lon + 180) / 360) * n, ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n];
};
const tiles = new Map();
async function tile(tx, ty) {
  const k = `${tx}/${ty}`;
  if (!tiles.has(k)) {
    const r = await fetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${Z}/${tx}/${ty}.png`);
    if (!r.ok) throw new Error(`tile ${k} ${r.status}`);
    tiles.set(k, PNG.sync.read(Buffer.from(await r.arrayBuffer())));
  }
  return tiles.get(k);
}
const elev = async (X, Y) => { // pixel coords (global) -> meters, nearest texel
  const t = await tile(Math.floor(X / 256), Math.floor(Y / 256)), x = Math.floor(X) % 256, y = Math.floor(Y) % 256, i = (y * 256 + x) * 4;
  return t.data[i] * 256 + t.data[i + 1] + t.data[i + 2] / 256 - 32768;
};
const raw = [];
for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
  const x = -HALF + i * STEP, z = -HALF + j * STEP;
  const [X, Y] = px(origin.lat - z / kz, origin.lon + x / kx);
  // bilinear between texel centers
  const fx = X - 0.5, fy = Y - 0.5, x0 = Math.floor(fx), y0 = Math.floor(fy), ax = fx - x0, ay = fy - y0;
  const [a, b, c, d] = await Promise.all([elev(x0 + 0.5, y0 + 0.5), elev(x0 + 1.5, y0 + 0.5), elev(x0 + 0.5, y0 + 1.5), elev(x0 + 1.5, y0 + 1.5)]);
  raw.push(a * (1 - ax) * (1 - ay) + b * ax * (1 - ay) + c * (1 - ax) * ay + d * ax * ay);
}
// SRTM is a surface model: forests read +4..+10 m (canopy). Mask forest polygons (+12 m margin) and refill by smooth interpolation from the surrounding ground.
const inPoly = (pts, x, z) => { let c = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) if ((pts[i][1] > z) !== (pts[j][1] > z) && x < ((pts[j][0] - pts[i][0]) * (z - pts[i][1])) / (pts[j][1] - pts[i][1]) + pts[i][0]) c = !c; return c; };
const edgeDist = (pts, x, z) => { let d = Infinity; for (let i = 0; i < pts.length; i++) { const [ax, az] = pts[i], [bx, bz] = pts[(i + 1) % pts.length], dx = bx - ax, dz = bz - az, t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1))); d = Math.min(d, Math.hypot(x - ax - t * dx, z - az - t * dz)); } return d; };
const masked = new Uint8Array(N * N);
for (const a of areas.filter((a) => a.kind === 'forest')) {
  const xs = a.pts.map((p) => p[0]), zs = a.pts.map((p) => p[1]), M = 12;
  for (let j = Math.max(0, Math.floor((Math.min(...zs) - M + HALF) / STEP)); j <= Math.min(N - 1, Math.ceil((Math.max(...zs) + M + HALF) / STEP)); j++)
    for (let i = Math.max(0, Math.floor((Math.min(...xs) - M + HALF) / STEP)); i <= Math.min(N - 1, Math.ceil((Math.max(...xs) + M + HALF) / STEP)); i++) {
      const x = -HALF + i * STEP, z = -HALF + j * STEP; if (inPoly(a.pts, x, z) || edgeDist(a.pts, x, z) < M) masked[j * N + i] = 1;
    }
}
const cells = []; for (let k = 0; k < N * N; k++) if (masked[k]) { cells.push(k); raw[k] = null; }
const fixedMean = raw.filter((_, k) => !masked[k]).reduce((s, v) => s + v, 0) / (N * N - cells.length);
for (const k of cells) raw[k] = fixedMean;
for (let it = 0; it < 4000; it++) for (const k of cells) { // Gauss-Seidel / Laplace fill, edges clamped
  const i = k % N, j = (k / N) | 0, v = [raw[j * N + Math.max(0, i - 1)], raw[j * N + Math.min(N - 1, i + 1)], raw[Math.max(0, j - 1) * N + i], raw[Math.min(N - 1, j + 1) * N + i]];
  raw[k] = (v[0] + v[1] + v[2] + v[3]) / 4;
}
console.log('forest cells refilled:', cells.length);
const c0 = raw[(N >> 1) * N + (N >> 1)];
const h = raw.map((v) => Math.round((v - c0) * 10));
writeFileSync('src/terrain.json', JSON.stringify({ half: HALF, step: STEP, n: N, h, base: +c0.toFixed(1) }));
console.log('origin elev', c0.toFixed(1), 'm; range', Math.min(...h) / 10, Math.max(...h) / 10, 'tiles', tiles.size);
