import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

// Drivable vehicles (third-person chase camera). Models are real glTF assets (see CREDITS in index.html):
//   car     Khronos "Car Concept"  CC BY 4.0   (213k triangles, PBR clear coat)
//   bike    "Bicycle" Poly by Google CC BY 3.0 (poly.pizza/m/19VoUuA2pcN)
//   scooter "Scooter" jeremy         CC BY 3.0 (poly.pizza/m/aQ_Us04oiz1)
// length = real-world size the model is scaled to; flip = rotate 180° if the model faces +Z; L = wheelbase for steering.
export const VEHICLES = {
  scooter: { label: 'Patinete', icon: '🛴', url: '/models/scooter.glb', length: 1.0, height: 1.05, flip: false, vmax: 6.5, k: 0.9, coast: 0.5, brake: 7, reverse: 0, L: 0.95, maxSteer: 0.75, lean: 0.5, cam: { d: 3.4, h: 1.9 }, rider: { z: 0.12, lean: 0.1, stand: true } },
  bike: { label: 'Bicicleta', icon: '🚲', url: '/models/bike.glb', length: 1.75, height: 1.0, flip: false, vmax: 9, k: 0.55, coast: 0.25, brake: 8, reverse: 0, L: 1.05, maxSteer: 0.6, lean: 0.55, cam: { d: 4.2, h: 2.1 }, rider: { z: 0.1, lean: 0.3, stand: false } },
  car: { label: 'Carro', icon: '🚗', url: '/models/car.glb', length: 4.5, height: 1.2, flip: true, vmax: 17, k: 0.9, coast: 0.35, brake: 14, reverse: 0.3, L: 2.7, maxSteer: 0.5, lean: 0, cam: { d: 7.5, h: 3.1 }, rider: null, envBoost: 5 },
};

const loader = new GLTFLoader(), cache = new Map();
const lerp = (a, b, t) => a + (b - a) * t;

// Load once, normalize: origin at ground center, length along -Z (forward), scaled to its real size, shadows on.
export function loadVehicle(kind) {
  if (cache.has(kind)) return cache.get(kind).then((g) => g.clone(true));
  const c = VEHICLES[kind];
  const p = loader.loadAsync(c.url).then((gltf) => {
    const src = gltf.scene, box = new THREE.Box3().setFromObject(src), size = box.getSize(new THREE.Vector3());
    const wrap = new THREE.Group(); wrap.add(src);
    if (size.x > size.z) { wrap.rotation.y = Math.PI / 2; } // length axis -> Z
    wrap.updateMatrixWorld(true);
    const b2 = new THREE.Box3().setFromObject(wrap), s = c.length / Math.max(b2.max.z - b2.min.z, 1e-6), root = new THREE.Group();
    wrap.scale.setScalar(s); root.add(wrap); root.updateMatrixWorld(true);
    const b3 = new THREE.Box3().setFromObject(root), ctr = b3.getCenter(new THREE.Vector3());
    wrap.position.set(-ctr.x, -b3.min.y, -ctr.z);
    const outer = new THREE.Group(); outer.add(root); if (c.flip) root.rotation.y = Math.PI;
    outer.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = false; for (const m of [].concat(o.material)) if (c.envBoost) m.envMapIntensity = c.envBoost; } });
    return outer;
  });
  cache.set(kind, p);
  return p.then((g) => g.clone(true));
}

// Simple rider so bikes/scooters are not empty: legs, torso (leaning forward), head, arms to the bars.
export function makeRider(cfg, color = 0x3b82f6) {
  const g = new THREE.Group(), skin = 0xe0b48f, pants = 0x2d3340, m = (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.9 });
  const add = (geo, mat, x, y, z, rx = 0) => { const o = new THREE.Mesh(geo, mat); o.position.set(x, y, z); o.rotation.x = rx; o.castShadow = true; g.add(o); return o; };
  const lean = cfg.lean, st = cfg.stand; // coordinates are meters from the ground, +z = backwards (vehicle faces -Z)
  const hip = st ? 0.86 : 0.92, torsoC = hip + 0.36, headY = hip + 0.78;
  for (const s of [-1, 1]) {
    if (st) add(new THREE.CylinderGeometry(0.075, 0.06, 0.72, 6), m(pants), s * 0.12, 0.5, 0); // standing legs
    else add(new THREE.CylinderGeometry(0.08, 0.06, 0.62, 6), m(pants), s * 0.14, 0.62, -0.16, 0.5); // pedaling legs
  }
  add(new THREE.CapsuleGeometry(0.16, 0.36, 3, 8), m(color), 0, torsoC, -lean * 0.45, lean);
  add(new THREE.SphereGeometry(0.115, 10, 8), m(skin), 0, headY, -lean * 0.95);
  for (const s of [-1, 1]) add(new THREE.CylinderGeometry(0.045, 0.04, 0.6, 6), m(color), s * 0.2, torsoC + 0.02, -0.34 - lean * 0.2, 1.05); // arms to the handlebar
  g.position.set(0, 0, cfg.z); return g;
}

// One physics step. f: throttle -1..1, r: steer -1(left)..1(right), brake: bool. world supplies blocked(x,z) and ground(x,z,yRef).
export function stepVehicle(s, f, r, brake, dt, world) {
  const c = VEHICLES[s.kind];
  const target = f > 0 ? f * c.vmax : f < 0 ? f * c.vmax * c.reverse : 0;
  if (brake || (f < 0 && s.v > 0.4)) { const d = c.brake * dt; s.v = Math.abs(s.v) <= d ? 0 : s.v - Math.sign(s.v) * d; }
  else if (f !== 0) s.v += (target - s.v) * (1 - Math.exp(-dt * c.k));
  else s.v *= Math.exp(-dt * c.coast);
  if (Math.abs(s.v) < 0.03 && f === 0) s.v = 0;
  s.steer += (r * c.maxSteer - s.steer) * (1 - Math.exp(-dt * 8));
  const eff = s.steer * (1 - 0.65 * Math.min(1, Math.abs(s.v) / c.vmax));
  s.yaw -= (s.v / c.L) * Math.tan(eff) * dt; // right turn (eff > 0) lowers yaw; forward = (-sin yaw, -cos yaw)
  const fx = -Math.sin(s.yaw), fz = -Math.cos(s.yaw), half = c.length / 2;
  const hit = (x, z) => world.blocked(x, z) || world.blocked(x + fx * half, z + fz * half) || world.blocked(x - fx * half, z - fz * half);
  const nx = s.x + fx * s.v * dt, nz = s.z + fz * s.v * dt;
  if (!hit(nx, s.z)) s.x = nx; else s.v *= -0.15;
  if (!hit(s.x, nz)) s.z = nz; else s.v *= -0.15;
  const gy = world.ground(s.x, s.z, s.y), gf = world.ground(s.x + fx * half, s.z + fz * half, s.y), gb = world.ground(s.x - fx * half, s.z - fz * half, s.y);
  s.y = lerp(s.y, gy, 1 - Math.exp(-dt * 20)); s.pitch = lerp(s.pitch, Math.atan2(gf - gb, c.length), 1 - Math.exp(-dt * 10));
  s.roll = lerp(s.roll, -eff * c.lean * (Math.abs(s.v) / c.vmax) * 2.2, 1 - Math.exp(-dt * 6));
  s.model.position.set(s.x, s.y, s.z); s.model.rotation.set(s.pitch, s.yaw, s.roll, 'YXZ');
}

// Third-person chase camera behind the vehicle, smoothed.
const tmp = new THREE.Vector3();
export function chaseCamera(s, camera, dt, snap = false) {
  const c = VEHICLES[s.kind], fx = -Math.sin(s.yaw), fz = -Math.cos(s.yaw), k = snap ? 1 : 1 - Math.exp(-dt * 5);
  tmp.set(s.x - fx * c.cam.d, s.y + c.cam.h, s.z - fz * c.cam.d);
  camera.position.lerp(tmp, k);
  camera.lookAt(s.x + fx * 2, s.y + c.height * 0.8, s.z + fz * 2);
}
