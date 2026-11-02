import { readFileSync } from 'node:fs';
const meta = JSON.parse(readFileSync('public/world/world.json')), raw = new Int16Array(readFileSync('public/world/height.bin').buffer.slice(0));
const { half, step, n } = meta; const HF = Float32Array.from(raw, (v) => v / 100);
function gh(x, z) { const fx = Math.min(n - 1.0001, Math.max(0, (x + half) / step)), fz = Math.min(n - 1.0001, Math.max(0, (z + half) / step)); const i = fx | 0, j = fz | 0, u = fx - i, v = fz - j, k = j * n + i, a = HF[k], b = HF[k + 1], c = HF[k + n], d = HF[k + n + 1]; return u >= v ? a + u * (b - a) + v * (d - b) : a + u * (d - c) + v * (c - a); }
const net = JSON.parse(readFileSync('public/world/roads.json')); const errs = [];
for (const r of net) for (const [x, z, y] of r.pts) errs.push(Math.abs(gh(x, z) - y));
errs.sort((a, b) => a - b); console.log('centerline |terrain - road y| p50/p90/p99/max:', errs[errs.length >> 1].toFixed(3), errs[Math.floor(errs.length * .9)].toFixed(3), errs[Math.floor(errs.length * .99)].toFixed(3), errs.at(-1).toFixed(2), 'n', errs.length);
import { roads, roadW } from '../src/data.js';
const E2 = [], E3 = [];
for (const r of net) { const rd = roads[r.id], a = roadW(rd) / 2, P = r.pts;
  for (let i = 1; i < P.length - 1; i++) { const dx = P[i + 1][0] - P[i - 1][0], dz = P[i + 1][1] - P[i - 1][1], l = Math.hypot(dx, dz) || 1, nx = -dz / l, nz = dx / l;
    for (const o of [-a, a, -(a + 2.1), a + 2.1]) { const e = Math.abs(gh(P[i][0] + nx * o, P[i][1] + nz * o) - P[i][2]); (Math.abs(o) <= a ? E2 : E3).push(e); } } }
const q = (A, p) => A.sort((x, y) => x - y)[Math.floor(A.length * p)].toFixed(3);
console.log('asphalt edge err p50/p90/p99:', q(E2, .5), q(E2, .9), q(E2, .99), '| sidewalk outer edge err p50/p90/p99:', q(E3, .5), q(E3, .9), q(E3, .99));
