import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PointerLockControls } from 'three/examples/jsm/controls/PointerLockControls.js';
import { buildings, arches, interiors, roads, areas, waters, trees, pois, displayName, ROAD_W, roadW } from './data.js';
import { heightAt, surfaceAt, bridges, bridgeOf, TERRAIN } from './terrain.js';
import { doors, nearestNode, nodePos, findPath, pathLength, edgeInfo } from './nav.js';
import { createMinimap } from './minimap.js';
import { VEHICLES, loadVehicle, makeRider, stepVehicle, chaseCamera } from './vehicles.js';
import { initTouch } from './touch.js';
import { buildSteps } from './steps.js';
import { createEnv, PAL } from './env.js';
import { makeFacadeMaterial, addWallAttributes } from './facade.js';
import { addVegetation } from './vegetation.js';
import { addParking, addParkedCars, addStreetFurniture, addPeople, roofsGeometry, iconFor, arrowsGeometry, addBumps } from './details.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { addStreetLights, crossingsGeometry, addRoofEquipment, domeMesh } from './props.js';

const $ = (id) => document.getElementById(id);
const ACCENT = 0x4de1c1;
const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// ---------- core ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
renderer.setSize(innerWidth, innerHeight);
document.body.prepend(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.5, 4000);
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

const orbit = new OrbitControls(camera, renderer.domElement);
orbit.maxPolarAngle = Math.PI * 0.48; orbit.maxDistance = 2200; orbit.minDistance = 8;
orbit.enableDamping = true; orbit.dampingFactor = 0.09; orbit.zoomToCursor = true; orbit.rotateSpeed = 0.7; orbit.zoomSpeed = 1.4; orbit.screenSpacePanning = false;
const look = new PointerLockControls(camera, renderer.domElement);
camera.position.set(0, 500, 520); orbit.target.set(0, 0, 0); orbit.update();

const vel = new THREE.Vector2(); // walking velocity (smoothed)
const joy = { x: 0, y: 0 }; // touch joystick (-1..1, y negative = forward)
const V = { kind: null, pending: null, model: null, x: 0, z: 0, y: 0, yaw: 0, v: 0, steer: 0, pitch: 0, roll: 0 }; // active vehicle
const S = { mode: 'aerial', place: 'out', selected: null, dest: null, flyTo: null };

const labelCache = new Map();
function label(text, scale = 1, bg = 'rgba(11,18,32,.75)', fixed = false) {
  const ck = fixed && text; if (ck && labelCache.has(ck)) return labelCache.get(ck).clone();
  const c = document.createElement('canvas'); const g = c.getContext('2d');
  g.font = '600 34px system-ui'; const w = Math.ceil(g.measureText(text).width) + 36; c.width = w; c.height = 64;
  g.font = '600 34px system-ui'; g.fillStyle = bg; g.beginPath(); g.roundRect(0, 0, w, 64, 16); g.fill();
  g.fillStyle = '#e6edf7'; g.textBaseline = 'middle'; g.fillText(text, 18, 33);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false, transparent: true, sizeAttenuation: !fixed }));
  if (fixed) s.scale.set((w / 64) * 0.032, 0.032, 1); else s.scale.set((w / 64) * 2.2 * scale, 2.2 * scale, 1);
  s.renderOrder = 10; if (ck) labelCache.set(ck, s); return s;
}
function ribbon(pts, y, width = 0.7) {
  const g = new THREE.Group(); const mat = new THREE.MeshBasicMaterial({ color: ACCENT });
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], len = Math.hypot(b.x - a.x, b.z - a.z); if (!len) continue;
    const m = new THREE.Mesh(new THREE.BoxGeometry(len + width, 0.06, width), mat);
    m.position.set((a.x + b.x) / 2, y, (a.z + b.z) / 2); m.rotation.y = -Math.atan2(b.z - a.z, b.x - a.x); g.add(m);
  }
  return g;
}

// ---------- outdoor ----------
const outdoor = new THREE.Group(); scene.add(outdoor);
const env = createEnv({ renderer, scene, outdoor, camera });
const inPoly = (pts, x, z) => {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++)
    if ((pts[i][1] > z) !== (pts[j][1] > z) && x < ((pts[j][0] - pts[i][0]) * (z - pts[i][1])) / (pts[j][1] - pts[i][1]) + pts[i][0]) c = !c;
  return c;
};
// Land cover painted on a canvas draped over the terrain (x -> u, z -> v, north = top).
function groundTexture(half, P) {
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
// Ground-cover mask (1 m cells): buildings and roads, so trees and street furniture do not stand on them.
function buildMask() {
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
function archMesh(a) {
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
function addBridgeStructure() {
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
const smallMeshes = [], treeMeshes = [], roofMeshes = []; // toggled by distance (LOD) and by the 2D layer
const mark = (list, fn) => { const n0 = outdoor.children.length, r = fn(); for (let i = n0; i < outdoor.children.length; i++) list.push(outdoor.children[i]); return r; };
const polys = []; // collision: building outlines
const bGeo = new Map(), triEnd = []; let bMesh, terrainMesh;
const rw = roadW;
const deckFn = (r) => (r.bridge ? bridgeOf.get(r)?.yAt : undefined);
const streetPieces = new Map();
const labels = [], streetLabels = [], streets = [], landmarks = [];

// Flat strip draped over the terrain along polylines (subdivided so it follows the relief).
function stripGeo(lines, yOff, Y = heightAt) {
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
  g.setAttribute('normal', new THREE.Float32BufferAttribute(Float32Array.from(pos, (_, i) => (i % 3 === 1 ? 1 : 0)), 3)); return g;
}
function offsetPts(pts, d) { // polyline shifted sideways by d meters
  return pts.map((p, i) => { const a = pts[Math.max(0, i - 1)], c = pts[Math.min(pts.length - 1, i + 1)], l = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1; return [p[0] - ((c[1] - a[1]) / l) * d, p[1] + ((c[0] - a[0]) / l) * d]; });
}
const poly = (lvl) => ({ side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2 * lvl, polygonOffsetUnits: -2 * lvl }); // higher lvl draws on top
const flat = (color, lvl = 1) => new THREE.MeshLambertMaterial({ color, ...poly(lvl) }); // receives shadows
const glow = (color, lvl = 1) => new THREE.MeshBasicMaterial({ color, ...poly(lvl) }); // route / highlight: always bright
const routeMat = glow(ACCENT, 5);
const P0 = PAL.day;
const M = { // theme-dependent materials
  curb: flat(P0.curb, 1), asphalt: flat(P0.asphalt, 2), center: flat(P0.center, 3), foot: flat(P0.foot, 2), rail: flat(P0.rail, 3), cross: flat(0xf4f4f4, 3), edgeLine: flat(0xeeeeee, 3),
  pier: new THREE.MeshStandardMaterial({ color: P0.pier, roughness: 0.9 }), edge: new THREE.LineBasicMaterial({ color: P0.edge, transparent: true, opacity: 0.18 }), far: new THREE.MeshBasicMaterial({ color: P0.far }),
  water: new THREE.MeshStandardMaterial({ color: P0.water, roughness: 0.05, metalness: 0, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }),
};
let groundMat;
function drapedRoute(p) { return new THREE.Mesh(stripGeo([[p.map((q) => [q.x, q.z]), 1.8]], 0.6, (x, z) => surfaceAt(x, z)), routeMat); }

{
  // terrain: heightmap grid, land cover texture, soft vertex tint
  const { half, n, min, max } = TERRAIN, tg = new THREE.PlaneGeometry(2 * half, 2 * half, n - 1, n - 1);
  tg.rotateX(-Math.PI / 2);
  const tp = tg.attributes.position, col = new Float32Array(tp.count * 3), lo = new THREE.Color(0xcfd5de), hi = new THREE.Color(0xffffff), c = new THREE.Color();
  for (let i = 0; i < tp.count; i++) {
    const y = heightAt(tp.getX(i), tp.getZ(i)); tp.setY(i, y);
    c.copy(lo).lerp(hi, (y - min) / (max - min || 1)); col.set([c.r, c.g, c.b], i * 3);
  }
  tg.setAttribute('color', new THREE.BufferAttribute(col, 3)); tg.computeVertexNormals();
  groundMat = new THREE.MeshStandardMaterial({ vertexColors: true, map: groundTexture(half, P0), roughness: 1 });
  groundMat.onBeforeCompile = (sh) => { // cheap noise: breaks up the flat color of the land cover (grass tones, dirt)
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
float hh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hh(i), hh(i + vec2(1, 0)), f.x), mix(hh(i + vec2(0, 1)), hh(i + vec2(1, 1)), f.x), f.y); }`)
      .replace('#include <map_fragment>', `#include <map_fragment>
{ vec2 q = vMapUv * 420.0; float nz = vn(q) * 0.5 + vn(q * 3.3) * 0.3 + vn(q * 11.0) * 0.2; diffuseColor.rgb *= 0.86 + 0.28 * nz; }`);
  };
  terrainMesh = new THREE.Mesh(tg, groundMat); terrainMesh.receiveShadow = true; outdoor.add(terrainMesh);
  const far = new THREE.Mesh(new THREE.PlaneGeometry(8000, 8000), M.far);
  far.rotation.x = -Math.PI / 2; far.position.y = min - 1; outdoor.add(far);
  // streets: curb outline < asphalt < center line; footways separate
  const car = roads.filter((r) => ROAD_W[r.type]), foot = roads.filter((r) => !ROAD_W[r.type]);
  const road = (geo, mat) => { const m = new THREE.Mesh(geo, mat); m.receiveShadow = true; outdoor.add(m); };
  road(stripGeo(car.map((r) => [r.pts, rw(r) + 1, deckFn(r)]), 0.3), M.curb);
  road(stripGeo(car.map((r) => [r.pts, rw(r), deckFn(r)]), 0.36), M.asphalt);
  road(stripGeo(car.filter((r) => rw(r) >= 6 && !r.oneway).map((r) => [r.pts, 0.25, deckFn(r)]), 0.42), M.center);
  const sides = []; for (const r of car) if (rw(r) >= 6 && !r.bridge) for (const sg of [-1, 1]) sides.push([offsetPts(r.pts, sg * (rw(r) / 2 - 0.35)), 0.16]);
  road(stripGeo(sides, 0.40), M.edgeLine);
  road(stripGeo(foot.filter((r) => !r.crossing).map((r) => [r.pts, r.type === 'cycleway' ? 2 : r.type === 'steps' ? 1.2 : 1.6, deckFn(r)]), 0.33), M.foot);
  const zg = crossingsGeometry(roads, heightAt, 0.46); zg.setAttribute('normal', new THREE.Float32BufferAttribute(Float32Array.from(zg.attributes.position.array, (_, i) => (i % 3 === 1 ? 1 : 0)), 3)); road(zg, M.cross);
  road(arrowsGeometry(roads, heightAt, roadW), M.cross);
  // water: calm reflective surface at the mean shore height (ponds) + thin strips (streams)
  for (const a of areas) if (a.kind === 'water') {
    const lvl = a.pts.reduce((t, p) => t + heightAt(p[0], p[1]), 0) / a.pts.length, g = new THREE.ShapeGeometry(new THREE.Shape(a.pts.map(([x, z]) => new THREE.Vector2(x, -z))));
    g.rotateX(-Math.PI / 2); g.translate(0, lvl + 0.1, 0); outdoor.add(new THREE.Mesh(g, M.water));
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
    const xs = b.pts.map((p) => p[0]), zs = b.pts.map((p) => p[1]), hs = b.pts.map((p) => heightAt(p[0], p[1]));
    const y0 = Math.min(...hs) - 0.5, depth = Math.max(...hs) - y0 + b.h;
    const geo = new THREE.ExtrudeGeometry(new THREE.Shape(b.pts.map(([x, z]) => new THREE.Vector2(x, -z))), { depth, bevelEnabled: false });
    geo.rotateX(-Math.PI / 2); geo.translate(0, y0, 0); geo.deleteAttribute('uv');
    const cnt = geo.attributes.position.count, cols = new Float32Array(cnt * 3), seed = Math.abs(Math.sin(b.x * 12.9 + b.z * 78.2)) % 1;
    const brick = /^(house|school|kindergarten|garage|apartments)$/.test(b.type);
    tc.setHex(brick ? BRICK[(seed * 3) | 0] : TONES[(seed * TONES.length) | 0]);
    for (let i = 0; i < cnt; i++) cols.set([tc.r, tc.g, tc.b], i * 3);
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    const kind = b.h < 3.6 || /^(roof|garage|shed|greenhouse|ruins|construction)$/.test(b.type) ? 2 : /^(house|apartments|school|kindergarten)$/.test(b.type) ? 1 : 0;
    addWallAttributes(geo, y0, kind, seed, b.pts); b.top = y0 + depth;
    bGeo.set(b.id, geo); solid.push(geo); edges.push(new THREE.EdgesGeometry(geo, 30));
    triEnd.push([(triEnd.at(-1)?.[0] ?? 0) + cnt / 3, b.id]);
    polys.push({ pts: b.pts, x0: Math.min(...xs) - 1, x1: Math.max(...xs) + 1, z0: Math.min(...zs) - 1, z1: Math.max(...zs) + 1 });
    const d = doors[b.id];
    if (b.name) {
      const nm = b.name.length > 24 ? b.name.split(' ').slice(0, 3).join(' ') + '…' : b.name, ic = iconFor(b.name), l = label(ic ? `${ic} ${nm}` : nm, 1.4, PAL.day.labelBg); l.position.set(b.x, b.top + 6, b.z); outdoor.add(l); labels.push(l);
      const dm = new THREE.Mesh(new THREE.BoxGeometry(3, 0.2, 3), new THREE.MeshBasicMaterial({ color: b.interior ? ACCENT : 0x64748b }));
      dm.position.set(d.x, heightAt(d.x, d.z) + 0.5, d.z); outdoor.add(dm);
    }
    if (b.shape === 'dome' || b.roof === 'dome') outdoor.add(domeMesh(b, b.top, b.domeH ?? b.roofH ?? Math.min(8, Math.sqrt(b.area / Math.PI))));
  }
  for (const a of arches) { const r = archMesh(a); r.mesh.castShadow = true; outdoor.add(r.mesh, r.label); labels.push(r.label); landmarks.push(r); }
  bMesh = new THREE.Mesh(mergeGeometries(solid), makeFacadeMaterial()); bMesh.castShadow = true; bMesh.receiveShadow = true; outdoor.add(bMesh);
  outdoor.add(new THREE.LineSegments(mergeGeometries(edges), M.edge));
  // vegetation and street furniture (skip cells occupied by buildings/roads)
  const blockedCell = buildMask();
  window.__veg = addVegetation({ outdoor, heightAt, areas, trees, roads, roadW, blocked: blockedCell, inPoly }); treeMeshes.push(...window.__veg.meshes);
  mark(smallMeshes, () => addStreetLights({ outdoor, heightAt, roads, roadW, blocked: blockedCell }));
  mark(smallMeshes, () => addRoofEquipment({ outdoor, buildings, inPoly, topOf: (b) => b.top }));
  mark(smallMeshes, () => addBumps({ outdoor, pois, roads, heightAt, roadW }));
  window.__detail = { parking: mark(smallMeshes, () => addParking({ outdoor, areas, heightAt, blocked: blockedCell })), furniture: mark(smallMeshes, () => addStreetFurniture({ outdoor, pois, roads, heightAt, roadW })), people: mark(smallMeshes, () => addPeople({ outdoor, roads, heightAt })) };
  addParkedCars({ outdoor, list: window.__detail.parking.list, heightAt, onReady: (ms) => { for (let i = smallMeshes.length - 1; i >= 0; i--) if (smallMeshes[i].userData.cars) smallMeshes.splice(i, 1); smallMeshes.push(...ms); } });
  const rg = roofsGeometry(buildings, (b) => b.top);
  if (rg) { const rm = new THREE.Mesh(rg, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide })); rm.castShadow = true; rm.receiveShadow = true; outdoor.add(rm); roofMeshes.push(rm); }
  for (const p of pois) if (p.kind === 'bus') { const l = label('🚌', 1.2, PAL.day.labelBg); l.position.set(p.x, heightAt(p.x, p.z) + 4.2, p.z); outdoor.add(l); labels.push(l); }
}
function applyTheme(t) {
  const P = PAL[t];
  for (const k of ['curb', 'asphalt', 'center', 'foot', 'rail']) M[k].color.setHex(P[k]);
  M.pier.color.setHex(P.pier); M.edge.color.setHex(P.edge); M.edge.opacity = t === 'day' ? 0.18 : 0.3; M.far.color.setHex(P.far); M.water.color.set(P.water);
  groundMat.map?.dispose(); groundMat.map = groundTexture(TERRAIN.half, P); groundMat.needsUpdate = true;
}
env.onTheme(applyTheme);
const blockedOut = (x, z) => polys.some((q) => x > q.x0 && x < q.x1 && z > q.z0 && z < q.z1 && [[0, 0], [.6, 0], [-.6, 0], [0, .6], [0, -.6]].some(([dx, dz]) => inPoly(q.pts, x + dx, z + dz)));

// ---------- indoor ----------
let indoor = null, inBoxes = [], inBuilding = null;
function buildIndoor(b) {
  const I = interiors[b.id], g = new THREE.Group(); inBoxes = [];
  g.add(new THREE.HemisphereLight(0xffffff, 0x445066, 1.6));
  const wallMat = new THREE.MeshStandardMaterial({ color: 0xdfe6f0 });
  const H = 3.5;
  const wall = (x0, z0, x1, z1) => {
    const t = 0.3, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, w = Math.abs(x1 - x0) + t, d = Math.abs(z1 - z0) + t;
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, H, d), wallMat); m.position.set(cx, H / 2, cz); g.add(m);
    inBoxes.push({ x0: cx - w / 2 - 0.4, x1: cx + w / 2 + 0.4, z0: cz - d / 2 - 0.4, z1: cz + d / 2 + 0.4 });
  };
  const hw = I.w / 2, hd = I.d / 2, c = I.corridor;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(I.w, I.d), new THREE.MeshStandardMaterial({ color: 0x8793a6 }));
  floor.rotation.x = -Math.PI / 2; g.add(floor);
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(I.w, I.d), new THREE.MeshStandardMaterial({ color: 0xf1f5f9 }));
  ceil.rotation.x = Math.PI / 2; ceil.position.y = H; g.add(ceil);
  wall(-hw, -hd, hw, -hd); wall(-hw, -hd, -hw, hd); wall(hw, -hd, hw, hd);
  wall(-hw, hd, -2.5, hd); wall(2.5, hd, hw, hd); // entrance gap
  for (const s of [-1, 1]) {
    const rs = I.rooms.filter((r) => r.side === s).sort((a, b2) => a.x - b2.x);
    let x = -hw;
    for (const r of rs) { if (r.x - 1.5 > x) wall(x, s * c, r.x - 1.5, s * c); x = r.x + 1.5; }
    wall(x, s * c, hw, s * c);
    for (let k = 1; k < rs.length; k++) wall(rs[k].x - 5, s * c, rs[k].x - 5, s * hd);
  }
  for (const r of I.rooms) {
    const l = label(r.name, 0.4); l.position.set(r.x, 2.9, r.side * (c - 0.3)); g.add(l);
    const tint = new THREE.Mesh(new THREE.PlaneGeometry(8.6, 11.4), new THREE.MeshStandardMaterial({ color: 0x9fb4cf }));
    tint.rotation.x = -Math.PI / 2; tint.position.set(r.x, 0.01, r.side * 9); g.add(tint);
  }
  const exit = new THREE.Mesh(new THREE.BoxGeometry(5, 0.1, 1.5), new THREE.MeshBasicMaterial({ color: ACCENT }));
  exit.position.set(0, 0.05, hd - 0.8); g.add(exit);
  return g;
}
let routeOut = null, routeIn = null;
const clearRoute = (kind) => {
  if (kind !== 'in' && routeOut) { outdoor.remove(routeOut); routeOut = null; }
  if (kind !== 'in') { S.steps = null; S.routePts = null; }
  if (kind !== 'out' && routeIn) { routeIn.parent?.remove(routeIn); routeIn = null; }
};
function drawIndoorRoute() {
  clearRoute('in');
  const d = S.dest; if (!indoor || !d?.room || d.b.id !== inBuilding.id) return;
  const hd = interiors[inBuilding.id].d / 2, r = d.room;
  routeIn = ribbon([{ x: 0, z: hd - 1.5 }, { x: 0, z: 0 }, { x: r.x, z: 0 }, { x: r.x, z: r.side * 7 }], 0.1);
  indoor.add(routeIn); setInfo();
}

// ---------- transitions / places ----------
const fadeEl = $('fade');
const fade = (cb) => { fadeEl.style.opacity = 1; setTimeout(() => { cb(); fadeEl.style.opacity = 0; }, 380); };
function setYaw(y) { camera.rotation.set(0, y, 0, 'YXZ'); }

function enter(b) {
  if (!b.interior || S.place !== 'out') return;
  dropVehicle();
  fade(() => {
    indoor = buildIndoor(b); inBuilding = b; scene.add(indoor); outdoor.visible = false; S.place = 'in';
    env.applyIndoor();
    setMode('walk', true); camera.position.set(0, 1.7, interiors[b.id].d / 2 - 2.5); setYaw(0);
    drawIndoorRoute(); setHud();
  });
}
function exit() {
  if (S.place !== 'in') return; const b = inBuilding;
  fade(() => {
    scene.remove(indoor); indoor = null; inBuilding = null; routeIn = null; outdoor.visible = true; S.place = 'out';
    env.applyOutdoor();
    const p = doors[b.id]; camera.position.set(p.x + p.nx, 1.7, p.z + p.nz); setYaw(Math.atan2(-p.nx, -p.nz)); setHud();
  });
}

// ---------- vehicles ----------
const WORLD = { blocked: (x, z) => blockedOut(x, z), ground: (x, z, y) => surfaceAt(x, z, y + 1.7) };
function dropVehicle() { if (V.model) outdoor.remove(V.model); V.model = null; V.kind = null; V.pending = null; V.v = 0; }
async function setVehicle(kind) {
  if (S.place !== 'out') return;
  if (kind && kind === V.kind) kind = null; // pressing the same vehicle again = get off
  if (layer === '2d') setLayer('3d');
  if (S.mode === 'aerial') setMode('walk', true);
  const was = V.kind, from = was ? { x: V.x, z: V.z, yaw: V.yaw } : (camera.getWorldDirection(fwd), { x: camera.position.x, z: camera.position.z, yaw: Math.atan2(-fwd.x, -fwd.z) });
  if (!kind) { dropVehicle(); if (was) { camera.position.set(from.x, surfaceAt(from.x, from.z) + 1.7, from.z); setYaw(from.yaw); } setHud(); return; }
  if (WORLD.blocked(from.x, from.z)) { const nd = nodePos(nearestNode(from.x, from.z)); from.x = nd.x; from.z = nd.z; } // never spawn inside a building
  V.pending = kind; setHud(); hint.style.display = 'block'; hint.textContent = `Carregando ${VEHICLES[kind].label}…`;
  let model; try { model = await loadVehicle(kind); } catch (e) { console.error(e); hint.textContent = 'Não foi possível carregar o modelo'; V.pending = null; return; }
  if (V.pending !== kind) return; // user changed their mind while loading
  dropVehicle(); const cfg = VEHICLES[kind]; if (cfg.rider) model.add(makeRider(cfg.rider));
  Object.assign(V, { kind, pending: null, model, x: from.x, z: from.z, yaw: from.yaw, v: 0, steer: 0, pitch: 0, roll: 0, y: surfaceAt(from.x, from.z) });
  outdoor.add(model); model.position.set(V.x, V.y, V.z); model.rotation.set(0, V.yaw, 0, 'YXZ'); chaseCamera(V, camera, 0, true); setHud();
}
const VORDER = [null, 'scooter', 'bike', 'car'], cycleVehicle = () => setVehicle(VORDER[(VORDER.indexOf(V.kind) + 1) % VORDER.length]);
function drive(dt, f, r) { stepVehicle(V, f, r, !!keys.Space, dt, WORLD); chaseCamera(V, camera, dt); }

function setMode(m, noLock) {
  if (S.mode === m) { if (m === 'walk' && !noLock) look.lock(); return; }
  S.mode = m; orbit.enabled = m === 'aerial'; S.flyTo = null;
  if (m === 'walk') {
    if (S.place === 'out') {
      const nd = nodePos(nearestNode(orbit.target.x, orbit.target.z)), f = new THREE.Vector3().subVectors(orbit.target, camera.position);
      camera.position.set(nd.x, 1.7, nd.z); setYaw(Math.atan2(-f.x, -f.z));
    }
    if (!noLock) look.lock();
  } else {
    dropVehicle(); look.unlock(); const p = camera.position;
    camera.position.set(p.x, 200, p.z + 160); orbit.target.set(p.x, 0, p.z); orbit.update();
  }
  setHud();
}
function setHud() {
  $('mode').textContent = S.place === 'in' ? `Dentro: ${displayName(inBuilding)}` : V.kind ? VEHICLES[V.kind].label : S.mode === 'walk' ? 'Primeira pessoa' : 'Vista aérea';
  document.querySelectorAll('#vehBtns button').forEach((b) => b.classList.toggle('on', (b.dataset.v || null) === (V.pending ?? V.kind)));
  $('toggle').textContent = S.mode === 'walk' ? '🦅' : '🚶'; $('toggle').title = S.mode === 'walk' ? 'Vista aérea' : 'Caminhar (1ª pessoa)'; $('vehBtns').style.display = S.place === 'in' ? 'none' : '';
  $('toggle').style.display = S.place === 'in' ? 'none' : '';
  $('cross').style.display = S.mode === 'walk' ? 'block' : 'none';
  $('minimap').style.display = S.mode === 'walk' && S.place === 'out' ? 'block' : 'none';
}
let layer = '3d';
function setLayer(l) {
  if (l === layer || S.place !== 'out') return;
  if (l === '2d' && S.mode === 'walk') setMode('aerial');
  layer = l; const flat = l === '2d', t = orbit.target; if (flat) dropVehicle();
  outdoor.scale.y = flat ? 0.03 : 1; env.setFlat(flat); S.flyTo = null;
  orbit.enableRotate = !flat; orbit.maxPolarAngle = flat ? 0.0001 : Math.PI * 0.48; t.y = 0;
  const d = Math.max(150, camera.position.distanceTo(t));
  if (flat) camera.position.set(t.x, d, t.z + 0.01); else camera.position.set(t.x, d * 0.6, t.z + d * 0.7);
  orbit.update(); $('layer').textContent = flat ? '🧊 Vista 3D' : '🗺 Mapa 2D'; setHud();
}
document.querySelectorAll('#vehBtns button').forEach((b) => (b.onclick = () => setVehicle(b.dataset.v || null)));
$('gear').onclick = (e) => { e.stopPropagation(); $('hud').classList.toggle('open'); };
addEventListener('pointerdown', (e) => { if (!$('hud').contains(e.target)) $('hud').classList.remove('open'); });
// calm UI: while walking/driving the search + toolbar fade out; moving the mouse (when not locked) or Esc brings them back
let lastMove = performance.now();
addEventListener('pointermove', () => { if (look.isLocked) return; lastMove = performance.now(); document.body.classList.remove('calm'); });
addEventListener('keydown', (e) => { if (e.code === 'Escape' || e.code === 'Tab') { lastMove = performance.now(); document.body.classList.remove('calm'); } });
$('layer').onclick = () => setLayer(layer === '3d' ? '2d' : '3d');
$('theme').onclick = () => { const n = env.theme === 'day' ? 'night' : 'day'; env.setTheme(n); $('theme').textContent = n === 'day' ? '☀ Dia' : '☾ Noite'; $('hourWrap').style.display = n === 'day' ? '' : 'none'; };
$('hour').oninput = (e) => env.setHour(+e.target.value);
$('quality').onchange = (e) => env.setQuality(e.target.value);
$('compass').onclick = () => { // face north
  if (S.mode === 'walk') return setYaw(0);
  const o = camera.position.clone().sub(orbit.target), h = Math.hypot(o.x, o.z); camera.position.set(orbit.target.x, camera.position.y, orbit.target.z + h); S.flyTo = null;
};
$('toggle').onclick = () => { if (layer === '2d') setLayer('3d'); setMode(S.mode === 'walk' ? 'aerial' : 'walk'); };

// ---------- selection / route / search ----------
const ray = new THREE.Raycaster();
function pick(ndc) {
  if (S.place !== 'out') return;
  ray.setFromCamera(ndc, camera); const h = ray.intersectObject(bMesh)[0]; if (!h) return;
  const id = triEnd.find(([end]) => h.faceIndex < end)[1];
  select({ b: buildings.find((b) => b.id === id) });
}
const cursorNdc = (e) => ({ x: (e.clientX / innerWidth) * 2 - 1, y: -(e.clientY / innerHeight) * 2 + 1 });
let down = null; const eul = new THREE.Euler(0, 0, 0, 'YXZ');
const cv = renderer.domElement;
cv.addEventListener('pointerdown', (e) => (down = [e.clientX, e.clientY]));
cv.addEventListener('pointermove', (e) => { // drag-to-look when the pointer is not locked
  if (S.mode !== 'walk' || V.kind || look.isLocked || !(e.buttons & 1)) return;
  eul.setFromQuaternion(camera.quaternion); eul.y -= e.movementX * 0.0035; eul.x = Math.max(-1.45, Math.min(1.45, eul.x - e.movementY * 0.0035));
  camera.quaternion.setFromEuler(eul);
});
cv.addEventListener('pointerup', (e) => {
  if (S.mode === 'walk' && look.isLocked) return pick({ x: 0, y: 0 });
  if (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 5) pick(cursorNdc(e));
});
// double-click ground in aerial view = drop into first person right there
cv.addEventListener('dblclick', (e) => {
  if (S.place === 'out' && S.mode === 'aerial' && layer === '3d') {
    ray.setFromCamera(cursorNdc(e), camera); const h = ray.intersectObject(terrainMesh)[0]; if (!h) return;
    const f = new THREE.Vector3().subVectors(h.point, camera.position); let { x, z } = h.point;
    if (blockedOut(x, z)) { const nd = nodePos(nearestNode(x, z)); x = nd.x; z = nd.z; }
    S.mode = 'walk'; orbit.enabled = false; S.flyTo = null; camera.position.set(x, heightAt(x, z) + 1.7, z); setYaw(Math.atan2(-f.x, -f.z)); setHud(); look.lock();
  } else if (S.mode === 'walk' && !V.kind && !look.isLocked) look.lock();
});

function setSel(id) {
  if (S.sel) { outdoor.remove(S.sel); S.sel = null; }
  if (bGeo.has(id)) { S.sel = new THREE.Mesh(bGeo.get(id), new THREE.MeshBasicMaterial({ color: ACCENT, transparent: true, opacity: 0.4, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 })); const b = buildings.find((q) => q.id === id), k = 1.006; // grow slightly about the footprint center so walls do not z-fight with the facade
    if (b) { S.sel.scale.set(k, 1, k); S.sel.position.set(b.x * (1 - k), 0, b.z * (1 - k)); }
    outdoor.add(S.sel); }
}
function setHl(name) {
  if (S.hl) { outdoor.remove(S.hl); S.hl = null; }
  if (name && streetPieces.has(name)) { S.hl = new THREE.Mesh(stripGeo(streetPieces.get(name).map((p) => [p, 3.2]), 0.5, (x, z) => surfaceAt(x, z)), glow(0xffe066, 4)); outdoor.add(S.hl); }
}
function select(d) {
  setHl(d.street ? d.b.name : null);
  S.dest = d; S.selected = d.b;
  setSel(d.b.id);
  if (S.mode === 'aerial' && S.place === 'out')
    { const y = heightAt(d.b.x, d.b.z); S.flyTo = { t: new THREE.Vector3(d.b.x, y, d.b.z), c: new THREE.Vector3(d.b.x, y + 110, d.b.z + 110) }; }
  clearRoute(); if (S.place === 'in') drawIndoorRoute(); setInfo();
}
function route() {
  const d = S.dest; if (!d) return;
  if (S.place === 'in' && d.b.id === inBuilding.id) return drawIndoorRoute();
  const from = S.place === 'in' ? doors[inBuilding.id].node
    : nearestNode(S.mode === 'walk' ? camera.position.x : orbit.target.x, S.mode === 'walk' ? camera.position.z : orbit.target.z);
  const p = findPath(from, d.node ?? doors[d.b.id].node); if (!p) return; if (!d.node) p.push(doors[d.b.id]);
  clearRoute('out'); routeOut = drapedRoute(p); outdoor.add(routeOut);
  S.routeLen = pathLength(p); S.routePts = p; S.steps = buildSteps(p, edgeInfo, d.room ? d.room.name : displayName(d.b)); setInfo();
}
function setInfo() {
  const el = $('info'), d = S.dest; if (!d) return (el.style.display = 'none');
  el.style.display = 'block';
  const extra = routeOut && S.routeLen ? `<small>Rota: ${Math.round(S.routeLen)} m · ~${Math.max(1, Math.round(S.routeLen / 80))} min a pé</small>` : '';
  el.innerHTML = `<h3>${d.room ? d.room.name : displayName(d.b)}</h3><div style="opacity:.7">${d.sub ?? (d.street ? 'Via' : d.room ? displayName(d.b) : d.b.interior ? 'Interior disponível' : 'Interior ainda não mapeado')}</div>${d.b.hSource && !d.room ? `<small>Altura: ${d.b.h.toFixed(0)} m (${d.b.hSource})</small>` : ''}${extra}${S.steps?.length && routeOut ? `<details><summary>Passo a passo (${S.steps.length - 1} trechos)</summary><ol>${S.steps.map((st) => `<li>${st.text}</li>`).join('')}</ol></details>` : ''}
    <button id="bRoute">Traçar rota</button>${d.b.interior && S.place === 'out' ? '<button id="bEnter" class="sec">Entrar</button>' : ''}<button id="bShare" class="sec" title="Copiar link">🔗</button><button id="bClose" class="sec" title="Fechar">✕</button>`;
  $('bRoute').onclick = route;
  $('bShare').onclick = async () => {
    const key = d.room || d.street || !d.b.id.startsWith('w') ? `s=${encodeURIComponent(d.b.name)}` : `b=${d.b.id}`, url = `${location.origin}${location.pathname}#${key}`;
    try { await navigator.clipboard.writeText(url); $('bShare').textContent = '✓'; } catch { location.hash = key; $('bShare').textContent = '✓'; }
  }; $('bClose').onclick = () => { S.dest = null; setHl(null); clearRoute(); setSel(null); setInfo(); };
  if ($('bEnter')) $('bEnter').onclick = () => enter(d.b);
}

const mean = (a) => a.reduce((t, v) => t + v, 0) / a.length;
const catPts = { bus: pois.filter((p) => p.kind === 'bus'), wc: pois.filter((p) => p.kind === 'wc'), bench: pois.filter((p) => p.kind === 'bench'), parking: areas.filter((a) => a.kind === 'parking').map((a) => ({ x: mean(a.pts.map((p) => p[0])), z: mean(a.pts.map((p) => p[1])), name: 'Estacionamento' })) };
const CATS = [['bus', 'Parada de ônibus mais próxima', 'onibus ponto parada'], ['wc', 'Banheiro mais próximo', 'wc toalete sanitario'], ['parking', 'Estacionamento mais próximo', 'garagem vagas'], ['bench', 'Banco (assento) mais próximo', 'sentar descanso']].filter(([k]) => catPts[k].length).map(([cat, label, kw]) => ({ label, sub: 'Categoria', cat, kw }));
function nearestOf(cat, lbl) {
  const f = S.mode === 'walk' ? camera.position : orbit.target; let best = catPts[cat][0], bd = Infinity;
  for (const p of catPts[cat]) { const d = (p.x - f.x) ** 2 + (p.z - f.z) ** 2; if (d < bd) { bd = d; best = p; } }
  return { b: { id: 'cat-' + cat, name: best.name ?? lbl.replace(' mais próxima', '').replace(' mais próximo', ''), x: best.x, z: best.z }, sub: 'Categoria', node: nearestNode(best.x, best.z) };
}
const index = [
  ...CATS,
  ...buildings.filter((b) => b.name).map((b) => ({ label: b.name, sub: b.interior ? 'Prédio' : 'Prédio (interior em breve)', d: { b } })),
  ...landmarks.map((l) => ({ label: l.name, sub: 'Marco', d: { b: { id: 'lm-' + l.name, name: l.name, x: l.x, z: l.z }, sub: 'Marco', node: nearestNode(l.x, l.z) } })),
  ...streets.map((st) => ({ label: st.name, sub: 'Via', d: { b: { id: 'street', name: st.name, x: st.x, z: st.z }, street: true, node: nearestNode(st.x, st.z) } })),
  ...buildings.flatMap((b) => (interiors[b.id]?.rooms ?? []).map((r) => ({ label: r.name, sub: b.name, d: { b, room: r } }))),
];
const q = $('q'), ul = $('results');
q.addEventListener('input', () => {
  const t = norm(q.value.trim()); ul.innerHTML = ''; if (!t) return;
  for (const it of index.filter((i) => norm(i.label + ' ' + i.sub + ' ' + (i.kw ?? '')).includes(t)).slice(0, 8)) {
    const li = document.createElement('li'); li.tabIndex = 0;
    li.innerHTML = `${it.label}<small>${it.sub}</small>`;
    const go = () => { select(it.cat ? nearestOf(it.cat, it.label) : it.d); route(); ul.innerHTML = ''; q.value = ''; q.blur(); };
    li.onclick = go; li.onkeydown = (e) => e.key === 'Enter' && go(); ul.append(li);
  }
});

// ---------- loop ----------
const keys = {}; const typing = () => document.activeElement === q;
addEventListener('keydown', (e) => {
  if (typing()) return; keys[e.code] = true;
  if (e.code === 'KeyE') nearDoor()?.act();
  if (/^Digit[1-4]$/.test(e.code)) setVehicle(VORDER[+e.code.slice(5) - 1]);
  if (e.code === 'KeyV') cycleVehicle();
  if (e.code === 'Space') e.preventDefault();
  if (e.code.startsWith('Arrow')) e.preventDefault();
});
addEventListener('keyup', (e) => (keys[e.code] = false));

function nearDoor() {
  if (S.mode !== 'walk' || V.kind) return null; const p = camera.position;
  if (S.place === 'in') {
    const hd = interiors[inBuilding.id].d / 2;
    return p.z > hd - 3.5 && Math.abs(p.x) < 4 ? { text: 'E — Sair do prédio', act: exit } : null;
  }
  for (const b of buildings) {
    if (!b.name) continue; const dp = doors[b.id];
    if (Math.hypot(p.x - dp.x, p.z - dp.z) < 4)
      return b.interior ? { text: `E — Entrar: ${b.name}`, act: () => enter(b) } : { text: `${b.name} — interior ainda não mapeado`, act() {} };
  }
  return null;
}
const fwd = new THREE.Vector3();
function move(dt) {
  const cl = (v) => Math.max(-1, Math.min(1, v)), f = cl((keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0) - joy.y), r = cl((keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0) + joy.x);
  camera.getWorldDirection(fwd); fwd.y = 0; fwd.normalize();
  if (V.kind && V.model && S.mode === 'walk') return drive(dt, f, r);
  if (S.mode === 'aerial') { // WASD pans the map; speed scales with zoom
    if (!f && !r) return; const k = (keys.ShiftLeft ? 1.2 : 0.5) * camera.position.distanceTo(orbit.target) * dt, dx = (fwd.x * f - fwd.z * r) * k, dz = (fwd.z * f + fwd.x * r) * k;
    orbit.target.x += dx; orbit.target.z += dz; camera.position.x += dx; camera.position.z += dz; S.flyTo = null; return;
  }
  const sp = (keys.ShiftLeft ? 16 : 7) * Math.min(1, Math.hypot(f, r)), l = Math.hypot(f, r) || 1, tx = ((fwd.x * f - fwd.z * r) / l) * sp, tz = ((fwd.z * f + fwd.x * r) / l) * sp;
  const a = 1 - Math.exp(-dt * (f || r ? 9 : 14)); vel.x += (tx - vel.x) * a; vel.y += (tz - vel.y) * a; // accelerate / brake smoothly
  if (Math.abs(vel.x) + Math.abs(vel.y) < 0.02) return;
  const p = camera.position, ox = p.x, oz = p.z;
  const blocked = () => S.place === 'in' ? inBoxes.some((b) => p.x > b.x0 && p.x < b.x1 && p.z > b.z0 && p.z < b.z1) : blockedOut(p.x, p.z);
  p.x = ox + vel.x * dt; if (blocked()) { p.x = ox; vel.x = 0; } // slide along walls
  p.z = oz + vel.y * dt; if (blocked()) { p.z = oz; vel.y = 0; }
  p.x = Math.max(-1600, Math.min(1600, p.x)); p.z = Math.max(-1600, Math.min(1600, p.z));
}

// Post-processing (ambient occlusion + light bloom) on 'high' quality only.
let composer = null;
function buildComposer() {
  const w = innerWidth, h = innerHeight, rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: 4 });
  composer = new EffectComposer(renderer, rt); composer.addPass(new RenderPass(scene, camera));
  const ao = new GTAOPass(scene, camera, w, h); ao.output = GTAOPass.OUTPUT.Default; composer.addPass(ao);
  composer.addPass(new UnrealBloomPass(new THREE.Vector2(w, h), 0.12, 0.6, 0.97)); composer.addPass(new OutputPass());
}
addEventListener('resize', () => composer?.setSize(innerWidth, innerHeight));
$('quality').addEventListener('change', () => { if (env.quality !== 'high') { composer?.dispose?.(); composer = null; } });
const minimap = createMinimap({ canvas: $('minimap'), roads, buildings, roadW });
const hint = $('hint'); const compassEl = $('compass'); let last = performance.now();
let frame = 0, door = null;
renderer.setAnimationLoop(() => {
  const now = performance.now(), dt = Math.min((now - last) / 1000, 0.05); last = now; frame++;
  if (S.flyTo) { // time-based ease-out
    const k = 1 - Math.exp(-dt * 5); orbit.target.lerp(S.flyTo.t, k); camera.position.lerp(S.flyTo.c, k);
    if (camera.position.distanceTo(S.flyTo.c) < 1) S.flyTo = null;
  }
  if (S.place === 'out' && S.mode === 'walk' && !V.kind) { const p = camera.position; p.y += (surfaceAt(p.x, p.z, p.y) + 1.7 - p.y) * (1 - Math.exp(-dt * 18)); }
  if (frame % 8 === 0 && S.place === 'out') { // throttled: label visibility
    const wk = S.mode === 'walk', cp = camera.position;
    const kept = [], v3 = new THREE.Vector3(); // street names: nearest first, hide any that would overlap one already shown
    const near = streetLabels.map((l) => [l, cp.distanceTo(l.position)]).filter(([, d]) => d < (wk ? 160 : 320)).sort((a, b) => a[1] - b[1]);
    for (const l of streetLabels) l.visible = false;
    for (const [l] of near) {
      v3.copy(l.position).project(camera); if (v3.z > 1 || Math.abs(v3.x) > 1.1 || Math.abs(v3.y) > 1.1) continue;
      const px = ((v3.x + 1) / 2) * innerWidth, py = ((1 - v3.y) / 2) * innerHeight, w = l.scale.x * innerHeight, h = l.scale.y * innerHeight;
      if (kept.some(([x, y, kw, kh]) => Math.abs(x - px) < (w + kw) / 2 + 4 && Math.abs(y - py) < (h + kh) / 2 + 2)) continue;
      kept.push([px, py, w, h]); l.visible = true;
    }
    for (const l of labels) l.visible = cp.distanceTo(l.position) < (wk ? 120 : 700);
  }
  move(dt); if (S.mode === 'aerial') orbit.update();
  if (S.place === 'out') { const w = S.mode === 'walk', f = w ? camera.position : orbit.target; env.update({ x: f.x, y: w ? f.y : heightAt(f.x, f.z), z: f.z }, w); }
  if (frame % 15 === 0) { const calm = S.mode === 'walk' && S.place === 'out' && !$('hud').classList.contains('open') && document.activeElement !== q && (look.isLocked || performance.now() - lastMove > 3500); document.body.classList.toggle('calm', calm); }
  if (frame % 8 === 0) { // LOD: small props only when close; the 2D layer hides all 3D-only things
    const flat = layer === '2d', far = S.mode === 'aerial' && camera.position.distanceTo(orbit.target) > 450;
    for (const o of smallMeshes) o.visible = !flat && !far; for (const o of treeMeshes) o.visible = !flat; for (const o of roofMeshes) o.visible = !flat;
  }
  if (S.mode === 'walk' && S.place === 'out' && frame % 6 === 0) minimap.draw(camera.position.x, camera.position.z, Math.atan2(fwd.x, -fwd.z), S.routePts, catPts.bus);
  if (frame % 4 === 0) { camera.getWorldDirection(fwd); compassEl.style.setProperty('--r', `${(Math.atan2(fwd.x, -fwd.z) * 180) / Math.PI}deg`); }
  if (frame % 6 === 0 && !V.pending) { door = nearDoor(); const tip = V.kind ? 'W/S acelerar · A/D virar · Espaço freia · 1 volta a pé' : null; hint.style.display = door || tip ? 'block' : 'none'; hint.textContent = door?.text ?? tip ?? ''; }
  if (env.quality === 'high' && S.place === 'out') { if (!composer) buildComposer(); composer.render(); } else renderer.render(scene, camera);
});
initTouch({ joy, keys, onAct: () => nearDoor()?.act(), onVehicle: cycleVehicle });
if (matchMedia('(pointer:coarse)').matches) { env.setQuality('low'); $('quality').value = 'low'; } // touch devices start light
{ // open a shared link (#b=<osm id> or #s=<name>)
  const h = new URLSearchParams(location.hash.slice(1)), id = h.get('b'), nm = h.get('s');
  const b = id && buildings.find((x) => x.id === id), it = nm && index.find((x) => x.label === nm && !x.cat);
  if (b) { select({ b }); route(); } else if (it) { select(it.d); route(); }
}
setHud();
window.__app = { setLayer, setVehicle, V, joy, S, camera, enter, exit, select, route, buildings, orbit, renderer, look, env, scene };
