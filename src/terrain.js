import { roads, roadW } from './data.js';

// Single source of truth for ground height. The heightfield is built offline (scripts/build-world.mjs): 2 m grid, graded under roads
// and building pads. getHeight() interpolates on the SAME triangulation as the render tiles and the physics heightfield
// (every cell is split along the a-d diagonal), so a point on a road is exactly on the rendered/collided surface.
const meta = await (await fetch('/world/world.json')).json();
const raw = new Int16Array(await (await fetch('/world/height.bin')).arrayBuffer());
const { half, step, n } = meta;
export const HF = Float32Array.from(raw, (v) => v / 100);
export const TERRAIN = { half, step, n, min: meta.min, max: meta.max };
export const roadNet = await (await fetch('/world/roads.json')).json(); // graded centerlines [x, z, y]
export const junctions = await (await fetch('/world/junctions.json')).json();
export const pads = await (await fetch('/world/pads.json')).json();

// Cell (i,j): a=(i,j) b=(i+1,j) c=(i,j+1) d=(i+1,j+1); triangles (a,b,d) and (a,d,c).
export function getHeight(x, z) {
  const fx = Math.min(n - 1.0001, Math.max(0, (x + half) / step)), fz = Math.min(n - 1.0001, Math.max(0, (z + half) / step));
  const i = fx | 0, j = fz | 0, u = fx - i, v = fz - j, k = j * n + i, a = HF[k], b = HF[k + 1], c = HF[k + n], d = HF[k + n + 1];
  return u >= v ? a + u * (b - a) + v * (d - b) : a + u * (d - c) + v * (c - a);
}
export const heightAt = getHeight; // legacy name used across the code base

// Ray vs terrain (for picking the ground under the cursor): march then bisect.
export function pickTerrain(origin, dir, maxDist = 4000) {
  const f = (t) => origin.y + dir.y * t - getHeight(origin.x + dir.x * t, origin.z + dir.z * t);
  let t = 0, prev = 0;
  for (; t < maxDist; t += Math.max(1.5, Math.abs(f(t)) * 0.4)) {
    if (f(t) < 0) {
      let lo = prev, hi = t;
      for (let k = 0; k < 24; k++) { const m = (lo + hi) / 2; if (f(m) < 0) hi = m; else lo = m; }
      const tt = (lo + hi) / 2; return { x: origin.x + dir.x * tt, y: origin.y + dir.y * tt, z: origin.z + dir.z * tt };
    }
    prev = t;
  }
  return null;
}

// Bridges (OSM bridge=yes): the deck is a straight line between its end heights, independent of the valley under it.
const BRIDGE_LIFT = 0.03; // same as the asphalt of the ramps that lead to it
export const bridges = roads.filter((r) => r.bridge).map((r) => {
  const segs = []; let len = 0;
  for (let i = 1; i < r.pts.length; i++) { const l = Math.hypot(r.pts[i][0] - r.pts[i - 1][0], r.pts[i][1] - r.pts[i - 1][1]); segs.push([r.pts[i - 1], r.pts[i], len, l]); len += l; }
  const xs = r.pts.map((p) => p[0]), zs = r.pts.map((p) => p[1]), w = roadW(r), m = w / 2 + 1;
  const y0 = getHeight(...r.pts[0]) + BRIDGE_LIFT, y1 = getHeight(...r.pts.at(-1)) + BRIDGE_LIFT;
  const proj = (x, z) => { // nearest point on the bridge centerline: {d: distance, s: arc length}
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
  return getHeight(x, z);
}
