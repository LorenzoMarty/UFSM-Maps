// Report road crossings that have no shared OSM node (possible missing junctions) and dead ends near other roads.
import { readFileSync } from 'node:fs';
const { roads } = JSON.parse(readFileSync('src/campus.json'));
const key = (p) => `${Math.round(p[0] * 10)},${Math.round(p[1] * 10)}`;
const segs = [];
roads.forEach((r, ri) => { if (!r.bridge) for (let i = 1; i < r.pts.length; i++) segs.push({ ri, a: r.pts[i - 1], b: r.pts[i] }); });
const cross = (p, q, r, s) => {
  const d = (q[0] - p[0]) * (s[1] - r[1]) - (q[1] - p[1]) * (s[0] - r[0]); if (!d) return null;
  const t = ((r[0] - p[0]) * (s[1] - r[1]) - (r[1] - p[1]) * (s[0] - r[0])) / d, u = ((r[0] - p[0]) * (q[1] - p[1]) - (r[1] - p[1]) * (q[0] - p[0])) / d;
  return t > 0.01 && t < 0.99 && u > 0.01 && u < 0.99 ? [p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])] : null;
};
const found = [];
for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) {
  const A = segs[i], B = segs[j]; if (A.ri === B.ri || roads[A.ri].layer !== roads[B.ri].layer) continue;
  if (Math.max(A.a[0], A.b[0]) < Math.min(B.a[0], B.b[0]) || Math.max(B.a[0], B.b[0]) < Math.min(A.a[0], A.b[0])) continue;
  const x = cross(A.a, A.b, B.a, B.b); if (x) found.push({ at: x.map((v) => Math.round(v)), a: roads[A.ri].name ?? roads[A.ri].type, b: roads[B.ri].name ?? roads[B.ri].type });
}
const named = found.filter((f) => f.a !== 'footway' && f.b !== 'footway' && f.a !== 'path' && f.b !== 'path');
console.log('crossings without shared node (same layer):', found.length, '| both non-footway:', named.length);
console.log(named.slice(0, 15).map((f) => `  (${f.at}) ${f.a} x ${f.b}`).join('\n'));
