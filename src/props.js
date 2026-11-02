import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

let seed = 5;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

// Street lights every ~32 m on the main roads (alternating sides) + emissive heads.
export function addStreetLights({ outdoor, heightAt, roads, roadW, blocked }) {
  const pts = [];
  for (const r of roads) {
    if (r.bridge || !/^(secondary|tertiary|primary)$/.test(r.type)) continue;
    const off = roadW(r) / 2 + 1.4; let acc = 0, next = 10, side = 1;
    for (let i = 1; i < r.pts.length; i++) {
      const [ax, az] = r.pts[i - 1], [bx, bz] = r.pts[i], L = Math.hypot(bx - ax, bz - az) || 1, nx = -(bz - az) / L, nz = (bx - ax) / L;
      while (next <= acc + L) { const t = (next - acc) / L, x = ax + (bx - ax) * t + nx * off * side, z = az + (bz - az) * t + nz * off * side; if (!blocked(x, z)) pts.push([x, z, Math.atan2(nz * side, nx * side)]); side = -side; next += 32; }
      acc += L;
    }
  }
  if (!pts.length) return null;
  const pole = mergeGeometries([new THREE.CylinderGeometry(0.07, 0.11, 7.5, 6).translate(0, 3.75, 0).toNonIndexed(), new THREE.BoxGeometry(1.8, 0.1, 0.1).translate(0.8, 7.5, 0).toNonIndexed()]);
  const poles = new THREE.InstancedMesh(pole, new THREE.MeshStandardMaterial({ color: 0x5c626c, roughness: 0.6 }), pts.length);
  const heads = new THREE.InstancedMesh(new THREE.BoxGeometry(0.5, 0.15, 0.3).translate(1.5, 7.4, 0), new THREE.MeshBasicMaterial({ color: 0xfff1c0 }), pts.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(1, 1, 1), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  pts.forEach(([x, z, a], i) => { m.compose(p.set(x, heightAt(x, z), z), q.setFromAxisAngle(up, -a + Math.PI), s); poles.setMatrixAt(i, m); heads.setMatrixAt(i, m); });
  poles.castShadow = true; outdoor.add(poles, heads); return { count: pts.length, points: pts.map((q) => [q[0], q[1]]) };
}

// Zebra crossings on OSM footway=crossing ways: bars parallel to the traffic, spaced along the crossing line.
export function crossingsGeometry(roads, heightAt, yOff) {
  const pos = [];
  for (const r of roads) {
    if (!r.crossing) continue;
    for (let i = 1; i < r.pts.length; i++) {
      const [ax, az] = r.pts[i - 1], [bx, bz] = r.pts[i], L = Math.hypot(bx - ax, bz - az); if (L < 3) continue;
      const ux = (bx - ax) / L, uz = (bz - az) / L, nx = -uz, nz = ux;
      for (let s = 0.9; s < L - 0.6; s += 1.0) {
        const cx = ax + ux * s, cz = az + uz * s, y = heightAt(cx, cz) + yOff, a = [cx - ux * 0.25 - nx * 1.4, cz - uz * 0.25 - nz * 1.4], b = [cx + ux * 0.25 - nx * 1.4, cz + uz * 0.25 - nz * 1.4], c = [cx + ux * 0.25 + nx * 1.4, cz + uz * 0.25 + nz * 1.4], d = [cx - ux * 0.25 + nx * 1.4, cz - uz * 0.25 + nz * 1.4];
        pos.push(a[0], y, a[1], b[0], y, b[1], c[0], y, c[1], a[0], y, a[1], c[0], y, c[1], d[0], y, d[1]);
      }
    }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); return g;
}

// Rooftop clutter (AC units, water tanks) on big flat roofs: one instanced mesh.
export function addRoofEquipment({ outdoor, buildings, inPoly, topOf }) {
  const list = [];
  for (const b of buildings) {
    const area = b.area; if (area < 150 || b.shape) continue;
    const n = Math.min(5, 1 + Math.floor(area / 300)), xs = b.pts.map((p) => p[0]), zs = b.pts.map((p) => p[1]), x0 = Math.min(...xs), z0 = Math.min(...zs), w = Math.max(...xs) - x0, d = Math.max(...zs) - z0;
    for (let t = 0, k = 0; t < 40 && k < n; t++) {
      const x = x0 + rnd() * w, z = z0 + rnd() * d;
      if ([[0, 0], [2, 2], [-2, 2], [2, -2], [-2, -2]].every(([dx, dz]) => inPoly(b.pts, x + dx, z + dz))) { list.push([x, topOf(b), z, 1.4 + rnd() * 2.2, 0.9 + rnd() * 1.6, 1.4 + rnd() * 2.2]); k++; }
    }
  }
  if (!list.length) return null;
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), new THREE.MeshStandardMaterial({ color: 0x9aa0a8, roughness: 0.7 }), list.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), c = new THREE.Color();
  list.forEach(([x, y, z, sx, sy, sz], i) => { mesh.setMatrixAt(i, m.compose(p.set(x, y, z), q, s.set(sx, sy, sz))); mesh.setColorAt(i, c.setHSL(0.6, 0.05, 0.55 + rnd() * 0.3)); });
  mesh.castShadow = true; outdoor.add(mesh); return { count: list.length };
}

// Dome for buildings flagged shape:"dome" (e.g. the Planetarium): hemisphere over the footprint's equivalent circle.
export function domeMesh(b, y, domeH) {
  const r = Math.sqrt(b.area / Math.PI) * 1.02, g = new THREE.SphereGeometry(r, 28, 14, 0, Math.PI * 2, 0, Math.PI / 2); g.scale(1, domeH / r, 1);
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0xf2f3f5, roughness: 0.4 })); m.position.set(b.x, y, b.z); m.castShadow = true; return m;
}

// Manhole covers: instanced flat discs on the lane of the main roads every ~60 m (decal-like, no extra draw call per cover).
export function addManholes({ outdoor, roadNet, roads, roadW, getHeight }) {
  const list = [];
  for (const r of roadNet) {
    const rd = roads[r.id], w = roadW(rd); if (w < 6 || rd.bridge) continue; let acc = 0, next = 25 + (r.id % 7) * 5;
    for (let i = 1; i < r.pts.length; i++) {
      const [ax, az] = r.pts[i - 1], [bx, bz] = r.pts[i], L = Math.hypot(bx - ax, bz - az) || 1, nx = -(bz - az) / L, nz = (bx - ax) / L;
      while (next <= acc + L) { const t = (next - acc) / L, side = (list.length % 2 ? 1 : -1) * (w * 0.25); list.push([ax + (bx - ax) * t + nx * side, az + (bz - az) * t + nz * side]); next += 55 + (list.length % 5) * 8; }
      acc += L;
    }
  }
  if (!list.length) return null;
  const mesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.34, 0.34, 0.025, 18), new THREE.MeshStandardMaterial({ color: 0x3b3f45, roughness: 0.55, metalness: 0.6 }), list.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(1, 1, 1), p2 = new THREE.Vector3();
  list.forEach(([x, z], i) => mesh.setMatrixAt(i, m.compose(p2.set(x, getHeight(x, z) + 0.045, z), q, s)));
  outdoor.add(mesh); return { count: list.length };
}
