import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

let seed = 3;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const up = new THREE.Vector3(0, 1, 0);
const vcol = (geo, hex) => { // paint a geometry with one vertex color (non-indexed, no uv)
  const c = new THREE.Color(hex), n = geo.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(a, 3)); geo.deleteAttribute('uv'); return geo.index ? geo.toNonIndexed() : geo;
};
const box = (w, h, d, x, y, z, hex) => vcol(new THREE.BoxGeometry(w, h, d).translate(x, y, z), hex);
const inPoly = (pts, x, z) => {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++)
    if ((pts[i][1] > z) !== (pts[j][1] > z) && x < ((pts[j][0] - pts[i][0]) * (z - pts[i][1])) / (pts[j][1] - pts[i][1]) + pts[i][0]) c = !c;
  return c;
};
const longestEdgeAngle = (pts) => { let L = 0, a = 0; pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length], l = Math.hypot(q[0] - p[0], q[1] - p[1]); if (l > L) { L = l; a = Math.atan2(q[1] - p[1], q[0] - p[0]); } }); return a; };

// ---- parking: painted stalls (white lines) + parked cars ----
// Stalls are laid out in the polygon's own frame (u along the longest edge, v across): 5 m stall / 6.5 m aisle / 5 m stall.
export function addParking({ outdoor, areas, heightAt, blocked }) {
  const pos = [], cars = [];
  for (const a of areas) {
    if (a.kind !== 'parking') continue;
    const ang = longestEdgeAngle(a.pts), c = Math.cos(ang), s = Math.sin(ang), to = (u, v) => [u * c - v * s, u * s + v * c];
    const uv = a.pts.map(([x, z]) => [x * c + z * s, -x * s + z * c]), u0 = Math.min(...uv.map((p) => p[0])), u1 = Math.max(...uv.map((p) => p[0])), v0 = Math.min(...uv.map((p) => p[1])), v1 = Math.max(...uv.map((p) => p[1]));
    const W = 2.5, D = 5, P = 2 * D + 6.5;
    for (let v = v0 + 0.5; v + D < v1; v += P) for (const row of [v, v + D + 6.5]) {
      if (row + D > v1) continue;
      let prev = false;
      for (let u = u0; u + W <= u1; u += W) {
        const ok = [[0, 0], [W, 0], [0, D], [W, D]].every(([du, dv]) => { const [x, z] = to(u + du, row + dv); return inPoly(a.pts, x, z); });
        if (!ok) { prev = false; continue; }
        const [cx, cz] = to(u + W / 2, row + D / 2); if (blocked(cx, cz)) { prev = false; continue; }
        const line = (uu) => { const [ax, az] = to(uu, row), [bx, bz] = to(uu, row + D), nx = (-s * 0.07), nz = c * 0.07, ya = heightAt(ax, az) + 0.22, yb = heightAt(bx, bz) + 0.22; pos.push(ax - nx, ya, az - nz, ax + nx, ya, az + nz, bx + nx, yb, bz + nz, ax - nx, ya, az - nz, bx + nx, yb, bz + nz, bx - nx, yb, bz - nz); };
        if (!prev) line(u); line(u + W); prev = true;
        if (rnd() < 0.55) cars.push([cx, cz, ang + (rnd() < 0.5 ? 0 : Math.PI), rnd()]);
      }
    }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(Float32Array.from(pos, (_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  const lines = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: 0xf1f1f1, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 })); lines.receiveShadow = true; outdoor.add(lines);
  addCars(outdoor, cars, heightAt); // boxes right away; replaced by real models once they load (see addParkedCars)
  return { stalls: pos.length / 36, cars: cars.length, list: cars };
}

const PAINT = [0xf2f2f2, 0xc9ccd2, 0x2b2e33, 0x9a1f1f, 0x1f3f7a, 0x8a8f96, 0xe3e3e3, 0x4a5a3a, 0xb8860b];
// Real low-poly cars (CC0: Quaternius x2, Kay Lousberg) instanced over the parking stalls; falls back to the boxes on failure.
export async function addParkedCars({ outdoor, list, heightAt, onReady }) {
  const loader = new GLTFLoader(), files = ['parked_a', 'parked_b', 'parked_c'];
  try {
    const models = await Promise.all(files.map((f) => loader.loadAsync(`/models/${f}.glb`)));
    const groups = files.map(() => []); list.forEach((c, i) => groups[i % files.length].push(c));
    const made = [];
    models.forEach((g, k) => {
      const src = g.scene, wrap = new THREE.Group(); wrap.add(src); let b = new THREE.Box3().setFromObject(wrap), sz = b.getSize(new THREE.Vector3());
      if (sz.x > sz.z) { wrap.rotation.y = Math.PI / 2; wrap.updateMatrixWorld(true); b = new THREE.Box3().setFromObject(wrap); sz = b.getSize(new THREE.Vector3()); }
      const s = 4.2 / sz.z, ctr = b.getCenter(new THREE.Vector3()); wrap.scale.setScalar(s); wrap.position.set(-ctr.x * s, -b.min.y * s, -ctr.z * s); wrap.updateMatrixWorld(true);
      const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(1, 1, 1), ps = new THREE.Vector3(), inst = new THREE.Matrix4();
      wrap.traverse((o) => {
        if (!o.isMesh || !groups[k].length) return;
        const mesh = new THREE.InstancedMesh(o.geometry, o.material, groups[k].length);
        groups[k].forEach(([x, z, a], i) => { inst.compose(ps.set(x, heightAt(x, z) + 0.04, z), q.setFromAxisAngle(up, -a), sc); mesh.setMatrixAt(i, m4.multiplyMatrices(inst, o.matrixWorld)); });
        mesh.castShadow = true; outdoor.add(mesh); made.push(mesh);
      });
    });
    outdoor.traverse((o) => { if (o.userData.cars) o.visible = false; }); // hide the placeholder boxes
    onReady?.(made); return made.length;
  } catch (e) { console.warn('parked car models failed, keeping boxes', e); return 0; }
}
function addCars(outdoor, list, heightAt) {
  if (!list.length) return;
  const geo = mergeGeometries([box(1.8, 0.75, 4.3, 0, 0.62, 0, 0xffffff), box(1.6, 0.6, 2.3, 0, 1.28, -0.2, 0x555b66), box(1.5, 0.12, 0.2, 0, 0.5, 2.1, 0x222222)]);
  const mesh = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0 }), list.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(1, 1, 1), p = new THREE.Vector3(), col = new THREE.Color();
  list.forEach(([x, z, a, r], i) => { mesh.setMatrixAt(i, m.compose(p.set(x, heightAt(x, z) + 0.05, z), q.setFromAxisAngle(up, -a), s)); mesh.setColorAt(i, col.setHex(PAINT[(r * PAINT.length) | 0])); });
  mesh.castShadow = true; mesh.userData.cars = true; outdoor.add(mesh);
}

// ---- bus stops (shelter + blue sign) and benches, oriented to face the nearest road ----
export function nearestRoadDir(roads, x, z, roadW) {
  let best = Infinity, dir = 0, w = 0;
  for (const r of roads) {
    if (r.type === 'footway' || r.type === 'path' || r.type === 'steps' || r.type === 'cycleway') continue;
    for (let i = 1; i < r.pts.length; i++) {
      const [ax, az] = r.pts[i - 1], [bx, bz] = r.pts[i], dx = bx - ax, dz = bz - az, L = dx * dx + dz * dz || 1, t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L)), d = Math.hypot(x - ax - t * dx, z - az - t * dz);
      if (d < best) { best = d; dir = Math.atan2(dz, dx); w = roadW(r); }
    }
  }
  return { dir, w };
}
export function addStreetFurniture({ outdoor, pois, roads, heightAt, roadW }) {
  const stops = pois.filter((p) => p.kind === 'bus'), benches = pois.filter((p) => p.kind === 'bench');
  const place = (geo, list, mat, kerb) => { // kerb: move the object to the right-hand roadside (bus stops sit on the road centerline in OSM)
    if (!list.length) return;
    const mesh = new THREE.InstancedMesh(geo, mat, list.length), m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(1, 1, 1), p = new THREE.Vector3();
    list.forEach((o, i) => {
      const { dir, w } = nearestRoadDir(roads, o.x, o.z, roadW), off = kerb ? w / 2 + 2.2 : 0, x = o.x - Math.sin(dir) * off, z = o.z + Math.cos(dir) * off; // right of travel = (-dz, dx)
      mesh.setMatrixAt(i, m.compose(p.set(x, heightAt(x, z), z), q.setFromAxisAngle(up, -dir + (kerb ? Math.PI : 0)), s));
    });
    mesh.castShadow = true; outdoor.add(mesh);
  };
  const shelter = mergeGeometries([box(3.2, 0.12, 1.6, 0, 2.5, 0, 0x4b5563), box(0.1, 2.5, 0.1, -1.5, 1.25, 0.7, 0x6b7280), box(0.1, 2.5, 0.1, 1.5, 1.25, 0.7, 0x6b7280), box(3.0, 1.4, 0.06, 0, 1.4, -0.7, 0x93c5fd), box(2.2, 0.08, 0.5, 0, 0.5, -0.4, 0x92643c), box(0.06, 3.0, 0.06, 2.2, 1.5, 0, 0x6b7280), box(0.5, 0.5, 0.06, 2.2, 3.0, 0, 0x1d4ed8)]);
  const bench = mergeGeometries([box(1.6, 0.06, 0.45, 0, 0.45, 0, 0x92643c), box(1.6, 0.4, 0.05, 0, 0.75, -0.2, 0x92643c), box(0.08, 0.45, 0.4, -0.7, 0.22, 0, 0x4b5563), box(0.08, 0.45, 0.4, 0.7, 0.22, 0, 0x4b5563)]);
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 });
  place(shelter, stops, mat, true); place(bench, benches, mat, false);
  return { stops: stops.length, benches: benches.length };
}

// ---- people: static pedestrians on footways / cycleways ----
export function addPeople({ outdoor, roads, heightAt, count = 160 }) {
  const walk = roads.filter((r) => !r.bridge && /^(footway|pedestrian|cycleway|path)$/.test(r.type) && !r.crossing && r.pts.length > 1);
  if (!walk.length) return null;
  const body = mergeGeometries([vcol(new THREE.CapsuleGeometry(0.22, 0.75, 3, 6).translate(0, 1.0, 0), 0xffffff), vcol(new THREE.SphereGeometry(0.13, 6, 5).translate(0, 1.7, 0), 0xe0b48f), vcol(new THREE.CylinderGeometry(0.17, 0.15, 0.5, 6).translate(0, 0.25, 0), 0x2d3340)]);
  const mesh = new THREE.InstancedMesh(body, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }), count);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(1, 1, 1), p = new THREE.Vector3(), col = new THREE.Color();
  const shirt = [0xd94f4f, 0x3b82f6, 0xf2c94c, 0x2f9e6b, 0xeeeeee, 0x7c5cc4, 0xf08a24, 0x22262e];
  for (let i = 0; i < count; i++) {
    const r = walk[(rnd() * walk.length) | 0], k = (rnd() * (r.pts.length - 1)) | 0, t = rnd(), [ax, az] = r.pts[k], [bx, bz] = r.pts[k + 1];
    const x = ax + (bx - ax) * t + (rnd() - 0.5) * 0.8, z = az + (bz - az) * t + (rnd() - 0.5) * 0.8, sc = 0.92 + rnd() * 0.16;
    mesh.setMatrixAt(i, m.compose(p.set(x, heightAt(x, z), z), q.setFromAxisAngle(up, Math.atan2(bx - ax, bz - az) + (rnd() < 0.5 ? 0 : Math.PI)), s.set(sc, sc, sc)));
    mesh.setColorAt(i, col.setHex(shirt[(rnd() * shirt.length) | 0]));
  }
  mesh.castShadow = true; outdoor.add(mesh); return { count };
}

// ---- pitched roofs for near-rectangular buildings tagged roof:shape (gabled / hipped / pyramidal / skillion) ----
export function roofsGeometry(buildings, topOf) {
  const out = [];
  for (const b of buildings) {
    if (!b.roof || !/^(gabled|hipped|half-hipped|pyramidal|skillion|round)$/.test(b.roof) || b.pts.length > 12) continue;
    const ang = longestEdgeAngle(b.pts), c = Math.cos(ang), s = Math.sin(ang), uv = b.pts.map(([x, z]) => [x * c + z * s, -x * s + z * c]);
    const u0 = Math.min(...uv.map((p) => p[0])) - 0.3, u1 = Math.max(...uv.map((p) => p[0])) + 0.3, v0 = Math.min(...uv.map((p) => p[1])) - 0.3, v1 = Math.max(...uv.map((p) => p[1])) + 0.3;
    const w = u1 - u0, d = v1 - v0; if (b.area / ((w - 0.6) * (d - 0.6)) < 0.8) continue; // not rectangular enough
    const y = topOf(b), rh = b.roofH ?? Math.min(3.2, 0.36 * Math.min(w, d)), vm = (v0 + v1) / 2, um = (u0 + u1) / 2, P = (u, v, h) => { const r = [u * c - v * s, y + h, u * s + v * c]; return r; };
    const tri = (...p) => p.forEach((q) => out.push(...q));
    const quad = (a, b2, c2, d2) => { tri(a, b2, c2); tri(a, c2, d2); };
    let faces = [];
    if (b.roof === 'skillion') { quad(P(u0, v0, 0), P(u1, v0, 0), P(u1, v1, rh), P(u0, v1, rh)); }
    else if (b.roof === 'pyramidal') { for (const [a, bb] of [[[u0, v0], [u1, v0]], [[u1, v0], [u1, v1]], [[u1, v1], [u0, v1]], [[u0, v1], [u0, v0]]]) tri(P(...a, 0), P(...bb, 0), P(um, vm, rh)); }
    else if (b.roof === 'round') { // barrel vault: half-ellipse profile across the short side, ridge along the long side
      const L = w >= d, A0 = L ? u0 : v0, A1 = L ? u1 : v1, B0 = L ? v0 : u0, B1 = L ? v1 : u1, Bm = (B0 + B1) / 2, Q = (a, bb, h) => (L ? P(a, bb, h) : P(bb, a, h)), N = 8, hh = Math.min(rh * 1.3, (B1 - B0) / 2);
      const prof = (i) => [Bm + ((B1 - B0) / 2) * Math.cos((Math.PI * i) / N), hh * Math.sin((Math.PI * i) / N)];
      for (let i = 0; i < N; i++) { const [b0, h0] = prof(i), [b1, h1] = prof(i + 1); quad(Q(A0, b0, h0), Q(A1, b0, h0), Q(A1, b1, h1), Q(A0, b1, h1)); tri(Q(A0, Bm, 0), Q(A0, b1, h1), Q(A0, b0, h0)); tri(Q(A1, Bm, 0), Q(A1, b0, h0), Q(A1, b1, h1)); }
    }
    else if (w >= d) { // ridge along u
      const k = b.roof === 'gabled' ? 0 : Math.min(d / 2, w / 4);
      quad(P(u0, v0, 0), P(u1, v0, 0), P(u1 - k, vm, rh), P(u0 + k, vm, rh)); quad(P(u1, v1, 0), P(u0, v1, 0), P(u0 + k, vm, rh), P(u1 - k, vm, rh));
      if (k) { tri(P(u0, v1, 0), P(u0, v0, 0), P(u0 + k, vm, rh)); tri(P(u1, v0, 0), P(u1, v1, 0), P(u1 - k, vm, rh)); } else { tri(P(u0, v1, 0), P(u0, v0, 0), P(u0, vm, rh)); tri(P(u1, v0, 0), P(u1, v1, 0), P(u1, vm, rh)); }
    } else { // ridge along v
      const k = b.roof === 'gabled' ? 0 : Math.min(w / 2, d / 4);
      quad(P(u1, v0, 0), P(u1, v1, 0), P(um, v1 - k, rh), P(um, v0 + k, rh)); quad(P(u0, v1, 0), P(u0, v0, 0), P(um, v0 + k, rh), P(um, v1 - k, rh));
      if (k) { tri(P(u0, v0, 0), P(u1, v0, 0), P(um, v0 + k, rh)); tri(P(u1, v1, 0), P(u0, v1, 0), P(um, v1 - k, rh)); } else { tri(P(u0, v0, 0), P(u1, v0, 0), P(um, v0, rh)); tri(P(u1, v1, 0), P(u0, v1, 0), P(um, v1, rh)); }
    }
    b._roofColor = /^(house|apartments)$/.test(b.type) ? 0xb2573a : 0x9a9fa3; b._roofVerts = out.length / 3;
    faces.length = 0;
  }
  if (!out.length) return null;
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
  const colors = new Float32Array(out.length), col = new THREE.Color(); let from = 0;
  for (const b of buildings) if (b._roofVerts) { col.setHex(b._roofColor); for (let i = from; i < b._roofVerts; i++) colors.set([col.r, col.g, col.b], i * 3); from = b._roofVerts; }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3)); g.computeVertexNormals(); return g;
}

// ---- POI emoji by name ----
const ICONS = [[/restaurante|\bRU\b|cantina|lanchonete/i, '🍽️'], [/biblioteca/i, '📚'], [/gin[aá]sio|educa[cç][aã]o f[ií]sica|poliesportiv|est[aá]dio/i, '🏟️'], [/hospital|husm|ambulat|cl[ií]nica|sa[uú]de|odonto/i, '🏥'],
  [/reitoria|administra/i, '🏛️'], [/planet[aá]rio/i, '🔭'], [/banco|caixa econ/i, '🏦'], [/memorial|museu/i, '🖼️'], [/creche|infantil/i, '🧸'], [/conven[cç][oõ]es|audit[oó]rio/i, '🎤'],
  [/conveni[eê]ncia|abastecedora|quiosque/i, '🛒'], [/laborat[oó]rio|\blab\b/i, '🔬'], [/guarita|port[aã]o|p[oó]rtico/i, '🛂'], [/centro de|instituto|faculdade|col[eé]gio|escola/i, '🎓']];
export const iconFor = (name) => (ICONS.find(([re]) => re.test(name)) ?? [null, ''])[1];

// ---- road arrows (one-way roads) ----
export function arrowsGeometry(roads, heightAt, roadW) {
  const pos = [], tri = (...p) => p.forEach((q) => pos.push(...q));
  for (const r of roads) {
    if (!r.oneway || r.bridge || roadW(r) < 5 || !/^(primary|secondary|tertiary|unclassified|residential|living_street|service)$/.test(r.type)) continue;
    let acc = 0, next = 12;
    for (let i = 1; i < r.pts.length; i++) {
      const [ax, az] = r.pts[i - 1], [bx, bz] = r.pts[i], L = Math.hypot(bx - ax, bz - az) || 1, dx = (bx - ax) / L, dz = (bz - az) / L, nx = -dz, nz = dx;
      while (next <= acc + L) {
        const t = (next - acc) / L, x = ax + (bx - ax) * t, z = az + (bz - az) * t, y = heightAt(x, z) + 0.44, P = (a, b) => [x + dx * a + nx * b, y, z + dz * a + nz * b];
        tri(P(1.5, 0), P(-0.7, 0.85), P(-0.7, -0.85)); tri(P(-0.7, 0.18), P(-2.4, 0.18), P(-2.4, -0.18)); tri(P(-0.7, 0.18), P(-2.4, -0.18), P(-0.7, -0.18));
        next += 55;
      }
      acc += L;
    }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(Float32Array.from(pos, (_, i) => (i % 3 === 1 ? 1 : 0)), 3)); return g;
}

// ---- speed bumps (OSM traffic_calming): yellow bar across the road ----
export function addBumps({ outdoor, pois, roads, heightAt, roadW }) {
  const list = pois.filter((p) => p.kind === 'bump'); if (!list.length) return null;
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.14, 0.7), new THREE.MeshStandardMaterial({ color: 0xf2c200, roughness: 0.6 }), list.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
  list.forEach((o, i) => { const { dir, w } = nearestRoadDir(roads, o.x, o.z, roadW); mesh.setMatrixAt(i, m.compose(p.set(o.x, heightAt(o.x, o.z) + 0.42, o.z), q.setFromAxisAngle(up, -(dir + Math.PI / 2)), s.set(Math.max(w, 3), 1, 1))); });
  mesh.receiveShadow = true; outdoor.add(mesh); return { count: list.length };
}
