import { buildings, roads } from './data.js';

// Walkable graph from OSM road/footway polylines (shared OSM nodes share coordinates).
const nodes = [], adj = [], key = new Map();
const node = (x, z) => {
  const k = `${Math.round(x * 10)},${Math.round(z * 10)}`;
  if (!key.has(k)) { key.set(k, nodes.length); nodes.push({ x, z, id: nodes.length }); adj.push([]); }
  return key.get(k);
};
const link = (a, b) => { if (a !== b) { adj[a].push(b); adj[b].push(a); } };
const segs = []; // {a, b, r}: graph edge a-b belongs to road r
for (const r of roads) for (let i = 1; i < r.pts.length; i++) { const a = node(...r.pts[i - 1]), b = node(...r.pts[i]); if (a !== b) { link(a, b); segs.push({ a, b, r }); } }

// Repair OSM gaps: a dead end that stops within SNAP m of another road (same layer, no bridge) gets connected to it.
// Crossings without a shared node are NOT joined (they may be real overpasses) -- see scripts/audit-roads.mjs.
const SNAP = 4;
export const snapped = [];
for (const r of roads) {
  if (r.bridge) continue;
  for (const end of [r.pts[0], r.pts.at(-1)]) {
    const e = node(...end); if (adj[e].length !== 1) continue;
    let best = null, bd = SNAP;
    for (const s of segs) {
      if (s.dead || s.r === r || s.r.bridge || s.r.layer !== r.layer) continue;
      const A = nodes[s.a], B = nodes[s.b], dx = B.x - A.x, dz = B.z - A.z, L = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((end[0] - A.x) * dx + (end[1] - A.z) * dz) / L)), px = A.x + t * dx, pz = A.z + t * dz, d = Math.hypot(end[0] - px, end[1] - pz);
      if (d < bd) { bd = d; best = { s, t, px, pz }; }
    }
    if (!best) continue;
    const { s, t, px, pz } = best; let target;
    if (t < 0.1) target = s.a; else if (t > 0.9) target = s.b;
    else { // split segment s at the projection
      target = node(px, pz); adj[s.a] = adj[s.a].filter((n) => n !== s.b); adj[s.b] = adj[s.b].filter((n) => n !== s.a);
      link(s.a, target); link(target, s.b); segs.push({ a: s.a, b: target, r: s.r }, { a: target, b: s.b, r: s.r }); s.dead = true;
    }
    link(e, target); snapped.push({ x: +end[0].toFixed(0), z: +end[1].toFixed(0), name: r.name ?? r.type, to: s.r.name ?? s.r.type });
  }
}


// Keep only the largest connected component so every endpoint is mutually reachable.
const comp = new Array(nodes.length).fill(-1); let best = -1, bestN = 0;
for (let s = 0, c = 0; s < nodes.length; s++) {
  if (comp[s] >= 0) continue;
  const st = [s]; comp[s] = c; let n = 0;
  while (st.length) { const u = st.pop(); n++; for (const v of adj[u]) if (comp[v] < 0) { comp[v] = c; st.push(v); } }
  if (n > bestN) { bestN = n; best = c; } c++;
}
const main = []; for (let i = 0; i < nodes.length; i++) if (comp[i] === best) main.push(i);

export const nodePos = (i) => nodes[i];
// Which road each graph edge belongs to (for turn-by-turn names).
const edgeRoad = new Map();
for (const sg of segs) if (!sg.dead) { edgeRoad.set(`${sg.a}|${sg.b}`, sg.r); edgeRoad.set(`${sg.b}|${sg.a}`, sg.r); }
export const edgeInfo = (a, b) => { const r = edgeRoad.get(`${a}|${b}`); return r ? { name: r.name ?? null, type: r.type } : null; };
export const nearestNode = (x, z) => {
  let b = main[0], bd = Infinity;
  for (const i of main) { const d = (nodes[i].x - x) ** 2 + (nodes[i].z - z) ** 2; if (d < bd) { bd = d; b = i; } }
  return b;
};

// Door = closest outline point to the walkable network, nudged 1.5m outward.
function closestOnOutline(pts, x, z) {
  let bd = Infinity, bp = pts[0];
  for (let i = 0; i < pts.length; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[(i + 1) % pts.length], dx = bx - ax, dz = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
    const px = ax + t * dx, pz = az + t * dz, d = (x - px) ** 2 + (z - pz) ** 2;
    if (d < bd) { bd = d; bp = [px, pz]; }
  }
  return bp;
}
export const doors = {};
for (const b of buildings) {
  let bn = main[0], bd = Infinity, bp = null;
  for (const i of main) {
    const n = nodes[i]; if (Math.abs(n.x - b.x) > 400 || Math.abs(n.z - b.z) > 400) continue;
    const p = closestOnOutline(b.pts, n.x, n.z), d = (n.x - p[0]) ** 2 + (n.z - p[1]) ** 2;
    if (d < bd) { bd = d; bn = i; bp = p; }
  }
  bp ??= [b.x, b.z];
  let nx = nodes[bn].x - bp[0], nz = nodes[bn].z - bp[1]; const l = Math.hypot(nx, nz) || 1; nx /= l; nz /= l;
  if (!Math.hypot(nodes[bn].x - bp[0], nodes[bn].z - bp[1])) { nx = 1; nz = 0; }
  doors[b.id] = { x: bp[0] + nx * 1.5, z: bp[1] + nz * 1.5, nx, nz, node: bn };
}

// A* (euclidean heuristic). Returns [{x,z}] or null.
export function findPath(from, to) {
  const g = new Map([[from, 0]]), prev = new Map(), open = new Set([from]);
  const h = (i) => Math.hypot(nodes[i].x - nodes[to].x, nodes[i].z - nodes[to].z);
  while (open.size) {
    let cur = -1, cf = Infinity;
    for (const i of open) { const f = g.get(i) + h(i); if (f < cf) { cf = f; cur = i; } }
    if (cur === to) { const out = []; for (let i = to; i !== undefined; i = prev.get(i)) out.unshift(nodes[i]); return out; }
    open.delete(cur);
    for (const n of adj[cur]) {
      const t = g.get(cur) + Math.hypot(nodes[n].x - nodes[cur].x, nodes[n].z - nodes[cur].z);
      if (t < (g.get(n) ?? Infinity)) { g.set(n, t); prev.set(n, cur); open.add(n); }
    }
  }
  return null;
}
export const pathLength = (p) => p.slice(1).reduce((s, q, i) => s + Math.hypot(q.x - p[i].x, q.z - p[i].z), 0);

export function selfCheck() {
  const ref = buildings[0].id;
  for (const b of buildings) if (!findPath(doors[ref].node, doors[b.id].node)) throw new Error('unreachable ' + b.id);
  return { nodes: nodes.length, main: main.length, buildings: buildings.length };
}
