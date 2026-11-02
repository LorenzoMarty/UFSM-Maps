import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PointerLockControls } from 'three/examples/jsm/controls/PointerLockControls.js';
import { buildings, arches, interiors, roads, areas, waters, trees, pois, displayName, ROAD_W, roadW } from './data.js';
import { heightAt, getHeight, surfaceAt, bridges, bridgeOf, TERRAIN, roadNet, junctions, pads } from './terrain.js';
import { createTerrainTiles } from './terrainTiles.js';
import { createRoadMeshes } from './roadMesh.js';
import { TEX } from './textures.js';
import { makeGroundMaterial, makeAsphaltMaterial, makePbr, makeWaterMaterial } from './materials.js';
import { createGrass } from './grass.js';
import { doors, nearestNode, nodePos, findPath, pathLength, edgeInfo } from './nav.js';
import { createMinimap } from './minimap.js';
import { VEHICLES, loadVehicle, makeRider, stepVehicle, chaseCamera } from './vehicles.js';
import { initTouch } from './touch.js';
import { buildSteps } from './steps.js';
import { createEnv, PAL } from './env.js';
import { makeFacadeMaterial, addWallAttributes } from './facade.js';
import { addVegetation, windTime } from './vegetation.js';
import { addParking, addParkedCars, addStreetFurniture, addPeople, roofsGeometry, iconFor, arrowsGeometry, addBumps } from './details.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { addStreetLights, crossingsGeometry, addRoofEquipment, domeMesh, addManholes } from './props.js';

import { $, ACCENT, S, env, label, outdoor } from './core.js';

export const inPoly = (pts, x, z) => {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++)
    if ((pts[i][1] > z) !== (pts[j][1] > z) && x < ((pts[j][0] - pts[i][0]) * (z - pts[i][1])) / (pts[j][1] - pts[i][1]) + pts[i][0]) c = !c;
  return c;
};
// Land cover painted on a canvas draped over the terrain (x -> u, z -> v, north = top).
export function groundTexture(half, P) {
  const SZ = 4096, c = document.createElement('canvas'); c.width = c.height = SZ; const g = c.getContext('2d');
  const k = SZ / (2 * half), T = ([x, z]) => [(x + half) * k, (z + half) * k];
  const path = (pts) => { pts.forEach((p, i) => (i ? g.lineTo(...T(p)) : g.moveTo(...T(p)))); g.closePath(); };
  g.fillStyle = P.base; g.fillRect(0, 0, SZ, SZ);
  const fill = (kind, col) => { g.fillStyle = col; g.beginPath(); for (const a of areas) if (a.kind === kind) path(a.pts); g.fill(); };
  fill('grass', P.grass);
  for (const a of areas) if (a.kind === 'farm') { // crop rows along the longest edge, two tones
    g.save(); g.beginPath(); path(a.pts); g.fillStyle = P.farmA; g.fill(); g.clip();
    let L = 0, ang = 0; a.pts.forEach((p, i) => { const q = a.pts[(i + 1) % a.pts.length], l = Math.hypot(q[0] - p[0], q[1] - p[1]); if (l > L) { L = l; ang = Math.atan2(q[1] - p[1], q[0] - p[0]); } });
    const [cx, cz] = T([a.pts.reduce((s2, p) => s2 + p[0], 0) / a.pts.length, a.pts.reduce((s2, p) => s2 + p[1], 0) / a.pts.length]);
    g.translate(cx, cz); g.rotate(ang); g.fillStyle = P.farmB; for (let y = -400 * k; y < 400 * k; y += 6 * k) g.fillRect(-600 * k, y, 1200 * k, 3 * k);
    g.restore();
  }
  fill('parking', P.parking);
  g.strokeStyle = P.track; g.lineWidth = 7 * k; g.lineJoin = 'round'; for (const a of areas) if (a.kind === 'track') { g.beginPath(); path(a.pts); g.stroke(); }
  fill('pitch', P.pitch); fill('forest', P.forest); fill('water', P.water);
  g.strokeStyle = P.water; g.lineWidth = 2.5 * k;
  for (const w of waters) { g.beginPath(); w.pts.forEach((p, i) => (i ? g.lineTo(...T(p)) : g.moveTo(...T(p)))); g.stroke(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
// Splat control (data, not color): R grass, G soil/farm, B gravel/asphalt-ish, none = forest floor, white = water. Drives the terrain shader layers.
export function splatControl(half) {
  const SZ = 4096, c = document.createElement('canvas'); c.width = c.height = SZ; const g = c.getContext('2d');
  const k = SZ / (2 * half), T = ([x, z]) => [(x + half) * k, (z + half) * k];
  const path = (pts) => { pts.forEach((p, i) => (i ? g.lineTo(...T(p)) : g.moveTo(...T(p)))); g.closePath(); };
  g.fillStyle = 'rgb(150,100,0)'; g.fillRect(0, 0, SZ, SZ); // unmapped: mostly grass, some bare soil
  const fill = (kinds, col) => { g.fillStyle = col; g.beginPath(); for (const a of areas) if (kinds.includes(a.kind)) path(a.pts); g.fill(); };
  fill(['grass', 'pitch'], 'rgb(255,0,0)'); fill(['farm'], 'rgb(0,255,0)'); fill(['parking'], 'rgb(0,0,255)');
  g.strokeStyle = 'rgb(0,0,255)'; g.lineWidth = 7 * k; g.lineJoin = 'round'; for (const a of areas) if (a.kind === 'track') { g.beginPath(); path(a.pts); g.stroke(); }
  fill(['forest'], 'rgb(0,0,0)'); fill(['water'], 'rgb(255,255,255)');
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.NoColorSpace; t.anisotropy = 4; return t;
}
// Ground-cover mask (1 m cells): buildings and roads, so trees and street furniture do not stand on them.
export function buildMask() {
  const { half } = TERRAIN, C = 1, N = Math.ceil((2 * half) / C), m = new Uint8Array(N * N);
  const mark = (x, z, r) => { for (let j = Math.floor((z - r + half) / C); j <= Math.floor((z + r + half) / C); j++) for (let i = Math.floor((x - r + half) / C); i <= Math.floor((x + r + half) / C); i++) if (i >= 0 && j >= 0 && i < N && j < N) m[j * N + i] = 1; };
  for (const r of roads) {
    const w = roadW(r) / 2 + 0.4;
    for (let i = 1; i < r.pts.length; i++) { const [ax, az] = r.pts[i - 1], [bx, bz] = r.pts[i], L = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(L / 1.0)); for (let s2 = 0; s2 <= n; s2++) mark(ax + ((bx - ax) * s2) / n, az + ((bz - az) * s2) / n, w); }
  }
  for (const q of polys) for (let z = q.z0 - 1; z <= q.z1 + 1; z += C) for (let x = q.x0 - 1; x <= q.x1 + 1; x += C) if (inPoly(q.pts, x, z)) mark(x, z, 1);
  return (x, z) => { const i = Math.floor((x + half) / C), j = Math.floor((z + half) / C); return i < 0 || j < 0 || i >= N || j >= N || m[j * N + i] === 1; };
}
// Arch: OSM gives only a thin footprint strip; build a semi-elliptical beam over it (legs at both ends, open below).
export function archMesh(a) {
  const { pts } = a, H = a.height ?? 14, W = a.width ?? 1.9, D = a.depth ?? 1.6, N = 48;
  let A = pts[0], B = pts[1], far = 0;
  for (const p of pts) for (const q of pts) { const d = Math.hypot(p[0] - q[0], p[1] - q[1]); if (d > far) { far = d; A = p; B = q; } }
  const ux = (B[0] - A[0]) / far, uz = (B[1] - A[1]) / far, along = (p) => (p[0] - A[0]) * ux + (p[1] - A[1]) * uz;
  const avg = (g) => [mean(g.map((p) => p[0])), mean(g.map((p) => p[1]))], mean = (v) => v.reduce((x, y) => x + y, 0) / v.length;
  const S = avg(pts.filter((p) => along(p) < far * 0.3)), E = avg(pts.filter((p) => along(p) > far * 0.7));
  const L = Math.hypot(E[0] - S[0], E[1] - S[1]), dx = (E[0] - S[0]) / L, dz = (E[1] - S[1]) / L;
  const y0 = heightAt(...S), y1 = heightAt(...E), prof = (t) => y0 + (y1 - y0) * t + H * Math.sqrt(Math.max(0, 1 - (2 * t - 1) ** 2));
  const rings = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N, e = 1e-3, sl = (prof(Math.min(1, t + e)) - prof(Math.max(0, t - e))) / ((Math.min(1, t + e) - Math.max(0, t - e)) * L);
    const Tn = new THREE.Vector3(dx, sl, dz).normalize(), Nn = new THREE.Vector3(-sl * dx, 1, -sl * dz).normalize(), Sd = new THREE.Vector3(-dz, 0, dx);
    const C = new THREE.Vector3(S[0] + (E[0] - S[0]) * t, prof(t) + (i === 0 || i === N ? -0.5 : 0), S[1] + (E[1] - S[1]) * t);
    rings.push([[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sn]) => C.clone().addScaledVector(Nn, (sn * D) / 2).addScaledVector(Sd, (sx * W) / 2)));
  }
  const pos = [], quad = (p, q, r, s2) => pos.push(...p.toArray(), ...q.toArray(), ...r.toArray(), ...p.toArray(), ...r.toArray(), ...s2.toArray());
  for (let i = 0; i < N; i++) for (let k = 0; k < 4; k++) quad(rings[i][k], rings[i][(k + 1) % 4], rings[i + 1][(k + 1) % 4], rings[i + 1][k]);
  quad(...rings[0].slice().reverse()); quad(...rings[N]);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x2f6fe0, roughness: 0.55, side: THREE.DoubleSide }));
  const lb = label('Arco da UFSM', 1.4); lb.position.set((S[0] + E[0]) / 2, prof(0.5) + 5, (S[1] + E[1]) / 2);
  return { mesh: m, label: lb, x: (S[0] + E[0]) / 2, z: (S[1] + E[1]) / 2, name: 'Arco da UFSM' };
}
// Bridge structure: side railings on every bridge, concrete piers under the wide ones.
export function addBridgeStructure() {
  const rails = [], piers = new THREE.Group(), pm = M.pier;
  for (const b of bridges) {
    const { pts } = b.road, off = (sgn) => pts.map((p, i) => { const a = pts[Math.max(0, i - 1)], c = pts[Math.min(pts.length - 1, i + 1)], l = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1; return [p[0] - ((c[1] - a[1]) / l) * sgn * (b.w / 2), p[1] + ((c[0] - a[0]) / l) * sgn * (b.w / 2)]; });
    for (const sg of [-1, 1]) rails.push([off(sg), 0.4, b.yAt]);
    if (b.w < 6) continue;
    const n = Math.max(2, Math.round(b.len / 24)); // abutments at the ends + intermediate piers
    for (let k = 0; k <= n; k++) {
      let s = (b.len * k) / n, x, z; for (let i = 1, acc = 0; i < pts.length; i++) { const l = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); if (s <= acc + l || i === pts.length - 1) { const t = Math.min(1, (s - acc) / l); x = pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t; z = pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t; break; } acc += l; }
      const g = heightAt(x, z), top = b.yAt(x, z), hgt = top - g; if (hgt < 1.2) continue;
      const a = pts[0], c = pts.at(-1), pier = new THREE.Mesh(new THREE.BoxGeometry(b.w + 0.6, hgt, 1.6), pm);
      pier.position.set(x, g + hgt / 2 - 0.3, z); pier.rotation.y = -Math.atan2(c[1] - a[1], c[0] - a[0]) + Math.PI / 2; piers.add(pier);
    }
  }
  outdoor.add(new THREE.Mesh(stripGeo(rails, 1.0), M.rail), piers);
}
export const smallMeshes = [], treeMeshes = [], roofMeshes = []; // toggled by distance (LOD) and by the 2D layer
export const mark = (list, fn) => { const n0 = outdoor.children.length, r = fn(); for (let i = n0; i < outdoor.children.length; i++) list.push(outdoor.children[i]); return r; };
export const polys = []; // collision: building outlines
export const bGeo = new Map(), triEnd = [];
export let bMesh, terrainTiles, roadsApi, poleInfo, vegApi, grassApi;
export const rw = roadW;
export const deckFn = (r) => (r.bridge ? bridgeOf.get(r)?.yAt : undefined);
export const streetPieces = new Map();
export const labels = [], streetLabels = [], streets = [], landmarks = [];

// Flat strip draped over the terrain along polylines (subdivided so it follows the relief).
export function stripGeo(lines, yOff, Y = heightAt) {
  const pos = [];
  for (const [pts, w, yfn = Y] of lines) {
    const P = [];
    for (let i = 1; i < pts.length; i++) {
      const [ax, az] = pts[i - 1], [bx, bz] = pts[i], k = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 6));
      for (let s = 0; s < k; s++) P.push([ax + ((bx - ax) * s) / k, az + ((bz - az) * s) / k]);
    }
    P.push(pts[pts.length - 1]);
    for (let i = 1; i < P.length; i++) {
      const [ax, az] = P[i - 1], [bx, bz] = P[i], l = Math.hypot(bx - ax, bz - az) || 1, nx = (-(bz - az) / l) * (w / 2), nz = ((bx - ax) / l) * (w / 2);
      const ya = yfn(ax, az) + yOff, yb = yfn(bx, bz) + yOff;
      pos.push(ax - nx, ya, az - nz, ax + nx, ya, az + nz, bx + nx, yb, bz + nz, ax - nx, ya, az - nz, bx + nx, yb, bz + nz, bx - nx, yb, bz - nz);
    }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(Float32Array.from(pos, (_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(Float32Array.from({ length: pos.length / 3 * 2 }, (_, i) => (i % 2 ? pos[(i >> 1) * 3 + 2] : pos[(i >> 1) * 3])), 2)); return g;
}
export function offsetPts(pts, d) { // polyline shifted sideways by d meters
  return pts.map((p, i) => { const a = pts[Math.max(0, i - 1)], c = pts[Math.min(pts.length - 1, i + 1)], l = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1; return [p[0] - ((c[1] - a[1]) / l) * d, p[1] + ((c[0] - a[0]) / l) * d]; });
}
export const poly = (lvl) => ({ side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2 * lvl, polygonOffsetUnits: -2 * lvl }); // higher lvl draws on top
export const flat = (color, lvl = 1) => new THREE.MeshLambertMaterial({ color, ...poly(lvl) }); // receives shadows
export const glow = (color, lvl = 1) => new THREE.MeshBasicMaterial({ color, ...poly(lvl) }); // route / highlight: always bright
export const routeMat = glow(ACCENT, 5);
export const P0 = PAL.day;
export const M = { // theme-dependent materials
  asphalt: makeAsphaltMaterial(), // photo + wheel tracks + patches (materials.js)
  curb: makePbr('paving', { tone: 1.25 }), // curbs + sidewalks
  foot: makePbr('paving', { tone: 1.25 }), // footways / cycleways
  mark: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 }), // painted lines (vertex colors)
  rail: flat(P0.rail, 3), cross: flat(0xf4f4f4, 3),
  pier: new THREE.MeshStandardMaterial({ color: P0.pier, roughness: 0.9 }), edge: new THREE.LineBasicMaterial({ color: P0.edge, transparent: true, opacity: 0.18 }), far: new THREE.MeshBasicMaterial({ color: P0.far }),
  water: makeWaterMaterial(P0.water),
};
export let groundMat;
export function drapedRoute(p) { return new THREE.Mesh(stripGeo([[p.map((q) => [q.x, q.z]), 1.8]], 0.15, (x, z) => surfaceAt(x, z)), routeMat); }

{
  // terrain: 128 m tiles x 3 LODs from the graded heightfield, land-cover texture draped over it
  groundMat = makeGroundMaterial({ tint: groundTexture(TERRAIN.half, P0), control: splatControl(TERRAIN.half), mapMeters: 2 * TERRAIN.half });
  terrainTiles = createTerrainTiles({ parent: outdoor, material: groundMat }); terrainTiles.update(new THREE.Vector3(0, 500, 520), 1e9);
  const far = new THREE.Mesh(new THREE.PlaneGeometry(8000, 8000), M.far);
  far.rotation.x = -Math.PI / 2; far.position.y = TERRAIN.min - 1; outdoor.add(far);
  // streets: real cross-section ribbons on the graded network (see roadMesh.js)
  const car = roads.filter((r) => ROAD_W[r.type]);
  roadsApi = createRoadMeshes({ parent: outdoor, roads, roadW, ROAD_W, roadNet, junctions, getHeight, bridgeOf, mats: { asphalt: M.asphalt, walk: M.curb, mark: M.mark, foot: M.foot }, half: TERRAIN.half });
  roadsApi.update(new THREE.Vector3(0, 0, 0)); roadsApi.update(new THREE.Vector3(0, 500, 520));
  const road = (geo, mat) => { const m = new THREE.Mesh(geo, mat); m.receiveShadow = true; outdoor.add(m); };
  const zg = crossingsGeometry(roads, heightAt, 0.07); zg.setAttribute('normal', new THREE.Float32BufferAttribute(Float32Array.from(zg.attributes.position.array, (_, i) => (i % 3 === 1 ? 1 : 0)), 3)); road(zg, M.cross);
  road(arrowsGeometry(roads, heightAt, roadW), M.cross);
  // water: calm reflective surface at the mean shore height (ponds) + thin strips (streams)
  for (const a of areas) if (a.kind === 'water') {
    const lvl = a.pts.reduce((t, p) => t + heightAt(p[0], p[1]), 0) / a.pts.length, g = new THREE.ShapeGeometry(new THREE.Shape(a.pts.map(([x, z]) => new THREE.Vector2(x, -z))));
    g.rotateX(-Math.PI / 2); g.translate(0, lvl + 0.1, 0); outdoor.add(new THREE.Mesh(g, M.water)); // shape coordinates (meters) double as water UV
  }
  outdoor.add(new THREE.Mesh(stripGeo(waters.map((w) => [w.pts, 2.4]), 0.14), M.water));
  addBridgeStructure();
  // street names: label repeated every ~250 m along each named piece (screen-constant size)
  const byName = new Map(), placedBy = new Map();
  for (const r of car) if (r.name) {
    (streetPieces.get(r.name) ?? streetPieces.set(r.name, []).get(r.name)).push(r.pts);
    let acc = 0, next = 30;
    for (let i = 1; i < r.pts.length; i++) {
      const [ax, az] = r.pts[i - 1], [bx, bz] = r.pts[i], seg = Math.hypot(bx - ax, bz - az);
      while (next <= acc + seg) {
        const t = (next - acc) / (seg || 1), x = ax + (bx - ax) * t, z = az + (bz - az) * t;
        const placed = (placedBy.get(r.name) ?? placedBy.set(r.name, []).get(r.name));
        if (!placed.some(([px, pz]) => Math.hypot(px - x, pz - z) < 150)) {
          placed.push([x, z]);
          const l = label(r.name, 1, PAL.day.streetBg, true); l.position.set(x, heightAt(x, z) + 5, z); outdoor.add(l); streetLabels.push(l);
        }
        next += 250;
      }
      acc += seg;
    }
    const len = r.pts.slice(1).reduce((q, p, i) => q + Math.hypot(p[0] - r.pts[i][0], p[1] - r.pts[i][1]), 0);
    if (len > (byName.get(r.name)?.len ?? 0)) byName.set(r.name, { len, pts: r.pts });
  }
  for (const [name, { pts }] of byName) { const [x, z] = pts[pts.length >> 1]; streets.push({ name, x, z }); }
  // buildings: one merged mesh; facade windows come from the shader (see facade.js)
  const solid = [], edges = [], tc = new THREE.Color();
  const TONES = [0xe2ddd0, 0xd6d0c0, 0xcfc8b6, 0xe8e4d8, 0xc9c2b0, 0xd9cdb8], BRICK = [0xb8775a, 0xa9694e, 0xc08566];
  for (const b of buildings) {
    const xs = b.pts.map((p) => p[0]), zs = b.pts.map((p) => p[1]), pad = pads[b.id], floor = pad.floor, y0 = Math.min(pad.found, floor), top = floor + b.h;
    const seed = Math.abs(Math.sin(b.x * 12.9 + b.z * 78.2)) % 1, brick = /^(house|school|kindergarten|garage|apartments)$/.test(b.type);
    tc.setHex(brick ? BRICK[(seed * 3) | 0] : TONES[(seed * TONES.length) | 0]);
    const kind = b.h < 3.6 || /^(roof|garage|shed|greenhouse|ruins|construction)$/.test(b.type) ? 2 : /^(house|apartments|school|kindergarten)$/.test(b.type) ? 1 : 0;
    const shape = new THREE.Shape(b.pts.map(([x, z]) => new THREE.Vector2(x, -z)));
    const mk = (yBase, depth, plain) => { // plain = foundation band (no windows)
      const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false }); g.rotateX(-Math.PI / 2); g.translate(0, yBase, 0); g.deleteAttribute('uv');
      const cnt = g.attributes.position.count, cols = new Float32Array(cnt * 3); for (let i = 0; i < cnt; i++) cols.set([tc.r, tc.g, tc.b], i * 3);
      g.setAttribute('color', new THREE.BufferAttribute(cols, 3)); addWallAttributes(g, yBase, kind, seed, b.pts);
      if (plain) { const uv = g.attributes.wuv; for (let i = 0; i < uv.count; i++) uv.setY(i, -1); }
      return g;
    };
    const geo = mk(floor, b.h, false), cnt = geo.attributes.position.count; let cntAll = cnt; b.top = top;
    if (floor - y0 > 0.04) { const f = mk(y0, floor - y0 + 0.02, true); solid.push(f); cntAll += f.attributes.position.count; }
    bGeo.set(b.id, geo); solid.push(geo); edges.push(new THREE.EdgesGeometry(geo, 30));
    triEnd.push([(triEnd.at(-1)?.[0] ?? 0) + cntAll / 3, b.id]);
    polys.push({ pts: b.pts, x0: Math.min(...xs) - 1, x1: Math.max(...xs) + 1, z0: Math.min(...zs) - 1, z1: Math.max(...zs) + 1 });
    const d = doors[b.id];
    if (b.name) {
      const nm = b.name.length > 24 ? b.name.split(' ').slice(0, 3).join(' ') + '…' : b.name, ic = iconFor(b.name), l = label(ic ? `${ic} ${nm}` : nm, 1.4, PAL.day.labelBg); l.position.set(b.x, b.top + 6, b.z); outdoor.add(l); labels.push(l);
      const dm = new THREE.Mesh(new THREE.BoxGeometry(3, 0.2, 3), new THREE.MeshBasicMaterial({ color: b.interior ? ACCENT : 0x64748b }));
      dm.position.set(d.x, getHeight(d.x, d.z) + 0.08, d.z); outdoor.add(dm);
    }
    if (b.shape === 'dome' || b.roof === 'dome') outdoor.add(domeMesh(b, b.top, b.domeH ?? b.roofH ?? Math.min(8, Math.sqrt(b.area / Math.PI))));
  }
  for (const a of arches) { const r = archMesh(a); r.mesh.castShadow = true; outdoor.add(r.mesh, r.label); labels.push(r.label); landmarks.push(r); }
  bMesh = new THREE.Mesh(mergeGeometries(solid), makeFacadeMaterial()); bMesh.castShadow = true; bMesh.receiveShadow = true; outdoor.add(bMesh);
  outdoor.add(new THREE.LineSegments(mergeGeometries(edges), M.edge));
  // vegetation and street furniture (skip cells occupied by buildings/roads)
  const blockedCell = buildMask();
  vegApi = window.__veg = addVegetation({ outdoor, heightAt, areas, trees, roads, roadW, blocked: blockedCell, inPoly }); treeMeshes.push(...vegApi.meshes);
  grassApi = createGrass({ parent: outdoor, areas, getHeight, blocked: blockedCell, inPoly, half: TERRAIN.half, windTime }); smallMeshes.push(grassApi.mesh);
  poleInfo = mark(smallMeshes, () => addStreetLights({ outdoor, heightAt, roads, roadW, blocked: blockedCell }));
  mark(smallMeshes, () => addRoofEquipment({ outdoor, buildings, inPoly, topOf: (b) => b.top }));
  mark(smallMeshes, () => addManholes({ outdoor, roadNet, roads, roadW, getHeight }));
  mark(smallMeshes, () => addBumps({ outdoor, pois, roads, heightAt, roadW }));
  window.__detail = { parking: mark(smallMeshes, () => addParking({ outdoor, areas, heightAt, blocked: blockedCell })), furniture: mark(smallMeshes, () => addStreetFurniture({ outdoor, pois, roads, heightAt, roadW })), people: mark(smallMeshes, () => addPeople({ outdoor, roads, heightAt })) };
  addParkedCars({ outdoor, list: window.__detail.parking.list, heightAt, onReady: (ms) => { for (let i = smallMeshes.length - 1; i >= 0; i--) if (smallMeshes[i].userData.cars) smallMeshes.splice(i, 1); smallMeshes.push(...ms); env.registerMaterials(outdoor); } });
  const rg = roofsGeometry(buildings, (b) => b.top);
  if (rg) { const rm = new THREE.Mesh(rg, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide })); rm.castShadow = true; rm.receiveShadow = true; outdoor.add(rm); roofMeshes.push(rm); }
  for (const p of pois) if (p.kind === 'bus') { const l = label('🚌', 1.2, PAL.day.labelBg); l.position.set(p.x, heightAt(p.x, p.z) + 4.2, p.z); outdoor.add(l); labels.push(l); }
}
export function applyTheme(t) {
  const P = PAL[t];
  M.rail.color.setHex(P.rail); if (bMesh) bMesh.material.userData.uNight.value = t === 'night' ? 1 : 0; // facade windows light up at night
  M.pier.color.setHex(P.pier); M.edge.color.setHex(P.edge); M.edge.opacity = t === 'day' ? 0.18 : 0.3; M.far.color.setHex(P.far); M.water.color.set(P.water);
  groundMat.map?.dispose(); groundMat.map = groundTexture(TERRAIN.half, P); groundMat.needsUpdate = true;
}
env.onTheme(applyTheme);
export const blockedOut = (x, z) => polys.some((q) => x > q.x0 && x < q.x1 && z > q.z0 && z < q.z1 && [[0, 0], [.6, 0], [-.6, 0], [0, .6], [0, -.6]].some(([dx, dz]) => inPoly(q.pts, x + dx, z + dz)));
