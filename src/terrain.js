import T from './terrain.json' with { type: 'json' };
import { roads, roadW } from './data.js';
export const EXAG = 1; // vertical exaggeration (1 = real)
const { half, step, n, h } = T;
// Bilinear height in meters (relative to Reitoria), clamped at the edges.
export const heightAt = (x, z) => {
  const fx = Math.min(n - 1.001, Math.max(0, (x + half) / step)), fz = Math.min(n - 1.001, Math.max(0, (z + half) / step));
  const i = Math.floor(fx), j = Math.floor(fz), ax = fx - i, az = fz - j, g = (a, b) => h[b * n + a];
  return (EXAG / 10) * (g(i, j) * (1 - ax) * (1 - az) + g(i + 1, j) * ax * (1 - az) + g(i, j + 1) * (1 - ax) * az + g(i + 1, j + 1) * ax * az);
};
export const TERRAIN = { half, step, n, min: Math.min(...h) / 10, max: Math.max(...h) / 10 };

// Bridges (OSM bridge=yes): the deck is a straight line between its end heights, independent of the valley under it.
const BRIDGE_LIFT = 0.5;
export const bridges = roads.filter((r) => r.bridge).map((r) => {
  const segs = []; let len = 0;
  for (let i = 1; i < r.pts.length; i++) { const l = Math.hypot(r.pts[i][0] - r.pts[i - 1][0], r.pts[i][1] - r.pts[i - 1][1]); segs.push([r.pts[i - 1], r.pts[i], len, l]); len += l; }
  const xs = r.pts.map((p) => p[0]), zs = r.pts.map((p) => p[1]), w = roadW(r), m = w / 2 + 1;
  const y0 = heightAt(...r.pts[0]) + BRIDGE_LIFT, y1 = heightAt(...r.pts.at(-1)) + BRIDGE_LIFT;
  // nearest point on the bridge centerline: {d: distance, s: arc length}
  const proj = (x, z) => {
    let best = { d: Infinity, s: 0 };
    for (const [a, b, s0, l] of segs) { const t = Math.max(0, Math.min(1, ((x - a[0]) * (b[0] - a[0]) + (z - a[1]) * (b[1] - a[1])) / (l * l || 1))), d = Math.hypot(x - a[0] - t * (b[0] - a[0]), z - a[1] - t * (b[1] - a[1])); if (d < best.d) best = { d, s: s0 + t * l }; }
    return best;
  };
  const yAt = (x, z) => y0 + ((y1 - y0) * proj(x, z).s) / (len || 1);
  return { road: r, w, len, yAt, proj, x0: Math.min(...xs) - m, x1: Math.max(...xs) + m, z0: Math.min(...zs) - m, z1: Math.max(...zs) + m };
});
export const bridgeOf = new Map(bridges.map((b) => [b.road, b]));
// Walkable surface height: bridge deck when the point is on it (and the walker is near deck level), otherwise terrain.
// yRef = walker's eye height; default Infinity = always prefer the deck (routes, highlights).
export function surfaceAt(x, z, yRef = Infinity) {
  for (const b of bridges) {
    if (x < b.x0 || x > b.x1 || z < b.z0 || z > b.z1) continue;
    if (b.proj(x, z).d > b.w / 2) continue;
    const y = b.yAt(x, z); if (yRef + 1.5 >= y) return y;
  }
  return heightAt(x, z);
}
