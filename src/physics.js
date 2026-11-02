import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { getHeight, roadNet, bridges, TERRAIN } from './terrain.js';
import { roads, roadW } from './data.js';
import { polys } from './world.js';

// Rapier physics at a fixed 60 Hz step with render interpolation.
//  * Static world = a patch around the player, rebuilt when they move > REBUILD m: terrain TRIMESH sampled from getHeight() (the exact
//    triangulation the tiles/roads use, so wheels/feet touch the rendered surface), building walls (one cuboid per outline edge),
//    curbs (14 cm boxes along road edges) and bridge decks.
//  * Walking = kinematic character controller (capsule, autostep, slope limit, gravity, jump).
//  * Car = DynamicRayCastVehicleController (4 raycast wheels, springs, per-surface friction: asphalt vs grass, handbrake).
//    Bike/scooter keep the arcade model in vehicles.js (two-wheelers would need a balance controller).
await RAPIER.init();
const DT = 1 / 60, R = 140, REBUILD = 50, EYE = 1.7, CAP_R = 0.35, CAP_HH = 0.55; // capsule center is 0.9 above the feet
const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
world.timestep = DT;
let patch = [], pcx = 1e9, pcz = 1e9;

// ---- road raster (4 m cells) for the asphalt/grass friction switch
const C = 4, N = Math.ceil((2 * TERRAIN.half) / C), road = new Uint8Array(N * N);
for (const seg of roadNet) {
  const rd = roads[seg.id]; if (!rd || rd.bridge) { /* bridge decks are asphalt */ }
  const w = rd ? roadW(rd) : 4; if (w < 3) continue; const hw = w / 2 + 1.5;
  for (let i = 1; i < seg.pts.length; i++) {
    const [ax, az] = seg.pts[i - 1], [bx, bz] = seg.pts[i], L = Math.hypot(bx - ax, bz - az) || 1;
    for (let s = 0; s <= L; s += C * 0.5) {
      const x = ax + ((bx - ax) * s) / L, z = az + ((bz - az) * s) / L;
      for (let j = Math.floor((z - hw + TERRAIN.half) / C); j <= Math.floor((z + hw + TERRAIN.half) / C); j++)
        for (let k = Math.floor((x - hw + TERRAIN.half) / C); k <= Math.floor((x + hw + TERRAIN.half) / C); k++)
          if (j >= 0 && k >= 0 && j < N && k < N) road[j * N + k] = 1;
    }
  }
}
const onRoad = (x, z) => { const k = Math.floor((x + TERRAIN.half) / C), j = Math.floor((z + TERRAIN.half) / C); return k >= 0 && j >= 0 && k < N && j < N && road[j * N + k] === 1; };

// ---- static patch
const quat = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
function box(cx, cy, cz, hx, hy, hz, yaw, friction = 0.8) {
  quat.setFromAxisAngle(up, yaw);
  const c = world.createCollider(RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(cx, cy, cz).setRotation({ x: quat.x, y: quat.y, z: quat.z, w: quat.w }).setFriction(friction));
  patch.push(c); return c;
}
function rebuild(cx, cz) {
  const t0 = performance.now();
  for (const c of patch) world.removeCollider(c, false); patch = []; pcx = cx; pcz = cz;
  const step = TERRAIN.step, x0 = Math.floor((cx - R) / step) * step, z0 = Math.floor((cz - R) / step) * step, n = Math.ceil((2 * R) / step) + 1;
  const v = new Float32Array(n * n * 3), idx = new Uint32Array((n - 1) * (n - 1) * 6);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const o = (j * n + i) * 3, x = x0 + i * step, z = z0 + j * step; v[o] = x; v[o + 1] = getHeight(x, z); v[o + 2] = z; }
  let t = 0; for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) { const a = j * n + i, b = a + 1, c = a + n, d = c + 1; idx.set([a, c, d, a, d, b], t); t += 6; } // same diagonal (a-d) as the render tiles; CCW seen from above
  patch.push(world.createCollider(RAPIER.ColliderDesc.trimesh(v, idx).setFriction(1)));
  for (const q of polys) { // building walls
    if (q.x1 < cx - R || q.x0 > cx + R || q.z1 < cz - R || q.z0 > cz + R) continue;
    const p = q.pts;
    for (let i = 0; i < p.length; i++) {
      const [ax, az] = p[i], [bx, bz] = p[(i + 1) % p.length], L = Math.hypot(bx - ax, bz - az); if (L < 0.2) continue;
      const mx = (ax + bx) / 2, mz = (az + bz) / 2, y = getHeight(mx, mz);
      box(mx, y + 9, mz, L / 2 + 0.1, 10, 0.12, -Math.atan2(bz - az, bx - ax), 0.3);
    }
  }
  for (const seg of roadNet) { // curbs on streets (>= 6 m wide)
    const rd = roads[seg.id]; if (!rd || rd.bridge) continue; const w = roadW(rd); if (w < 6) continue; const off = w / 2 + 0.08;
    for (let i = 1; i < seg.pts.length; i++) {
      const [ax, az] = seg.pts[i - 1], [bx, bz] = seg.pts[i]; if (Math.abs(ax - cx) > R || Math.abs(az - cz) > R) continue;
      const L = Math.hypot(bx - ax, bz - az); if (L < 0.5) continue; const nx = -(bz - az) / L, nz = (bx - ax) / L, yaw = -Math.atan2(bz - az, bx - ax);
      for (const s of [-1, 1]) { const mx = (ax + bx) / 2 + nx * off * s, mz = (az + bz) / 2 + nz * off * s; box(mx, getHeight(mx, mz) + 0.04, mz, L / 2, 0.1, 0.08, yaw, 0.6); }
    }
  }
  for (const b of bridges) { // bridge decks (thin slabs along the straight deck line)
    if (b.x1 < cx - R || b.x0 > cx + R || b.z1 < cz - R || b.z0 > cz + R) continue;
    const p = b.road.pts;
    for (let i = 1; i < p.length; i++) {
      const [ax, az] = p[i - 1], [bx, bz] = p[i], L = Math.hypot(bx - ax, bz - az); if (L < 0.5) continue;
      const mx = (ax + bx) / 2, mz = (az + bz) / 2, ya = b.yAt(ax, az), yb = b.yAt(bx, bz), pitch = Math.atan2(yb - ya, L);
      quat.setFromEuler(new THREE.Euler(0, -Math.atan2(bz - az, bx - ax), -pitch, 'YXZ'));
      const c = world.createCollider(RAPIER.ColliderDesc.cuboid(L / 2, 0.15, b.w / 2).setTranslation(mx, (ya + yb) / 2 - 0.15, mz).setRotation({ x: quat.x, y: quat.y, z: quat.z, w: quat.w }).setFriction(1)); patch.push(c);
    }
  }
  world.step(); // build the broad phase / BVH now instead of on the first query
  api.lastRebuildMs = performance.now() - t0; api.colliders = patch.length;
}
const ensure = (x, z) => { if (Math.hypot(x - pcx, z - pcz) > REBUILD) rebuild(x, z); };

// ---- character
let ch = null;
function makeChar(x, y, z) {
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(x, y + CAP_HH + CAP_R, z));
  const col = world.createCollider(RAPIER.ColliderDesc.capsule(CAP_HH, CAP_R).setFriction(0), body);
  const ctl = world.createCharacterController(0.02); ctl.setUp({ x: 0, y: 1, z: 0 }); ctl.enableAutostep(0.4, 0.15, false); ctl.enableSnapToGround(0.35); ctl.setMaxSlopeClimbAngle((55 * Math.PI) / 180); ctl.setMinSlopeSlideAngle((60 * Math.PI) / 180); ctl.setSlideEnabled(true);
  ch = { body, col, ctl, vy: 0, grounded: false, prev: new THREE.Vector3(x, y, z), cur: new THREE.Vector3(x, y, z), want: { x: 0, z: 0 }, jump: false, set: new THREE.Vector3(x, y + EYE, z) };
}
function dropChar() { if (!ch) return; world.removeCharacterController(ch.ctl); world.removeCollider(ch.col, false); world.removeRigidBody(ch.body); ch = null; }
function stepChar() {
  const c = ch; c.prev.copy(c.cur);
  if (c.grounded && c.vy < 0) c.vy = 0; c.vy -= 9.81 * DT; if (c.jump && c.grounded) { c.vy = 4.6; c.grounded = false; } c.jump = false;
  c.ctl.computeColliderMovement(c.col, { x: c.want.x * DT, y: c.vy * DT, z: c.want.z * DT });
  const m = c.ctl.computedMovement(), p = c.body.translation(); c.grounded = c.ctl.computedGrounded();
  c.body.setNextKinematicTranslation({ x: p.x + m.x, y: p.y + m.y, z: p.z + m.z });
  c.cur.set(p.x + m.x, p.y + m.y - CAP_HH - CAP_R, p.z + m.z);
}

// ---- car
let car = null;
const WHEELS = [[-0.85, -1.4, true], [0.85, -1.4, true], [-0.85, 1.35, false], [0.85, 1.35, false]]; // [x, z, front]; the car faces -Z in model space
function makeCar(x, y, z, yaw) {
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(x, y + 0.85, z).setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }).setLinearDamping(0.02).setAngularDamping(0.8).setCanSleep(false));
  const col = world.createCollider(RAPIER.ColliderDesc.cuboid(0.9, 0.38, 2.15).setTranslation(0, -0.12, 0).setMass(1250).setFriction(0.3).setRestitution(0.05), body);
  const vc = world.createVehicleController(body); vc.indexUpAxis = 1; vc.setIndexForwardAxis = 2;
  for (const [wx, wz] of WHEELS) vc.addWheel({ x: wx, y: -0.2, z: wz }, { x: 0, y: -1, z: 0 }, { x: -1, y: 0, z: 0 }, 0.3, 0.33);
  for (let i = 0; i < 4; i++) { vc.setWheelSuspensionStiffness(i, 38); vc.setWheelSuspensionCompression(i, 3.4); vc.setWheelSuspensionRelaxation(i, 4.2); vc.setWheelMaxSuspensionTravel(i, 0.3); vc.setWheelMaxSuspensionForce(i, 9000); vc.setWheelFrictionSlip(i, 2.4); vc.setWheelSideFrictionStiffness(i, 1); }
  car = { body, col, vc, prevP: new THREE.Vector3(x, y, z), curP: new THREE.Vector3(x, y, z), prevQ: new THREE.Quaternion(), curQ: new THREE.Quaternion(), in: { f: 0, r: 0, brake: false }, steer: 0, speed: 0, surface: 'asphalt' };
}
function dropCar() { if (!car) return; world.removeVehicleController(car.vc); world.removeCollider(car.col, false); world.removeRigidBody(car.body); car = null; }
function stepCar() {
  const c = car, { f, r, brake } = c.in, vc = c.vc, kmh = Math.abs(c.speed);
  c.prevP.copy(c.curP); c.prevQ.copy(c.curQ);
  c.steer += (r * 0.5 * (1 - 0.55 * Math.min(1, kmh / 17)) - c.steer) * Math.min(1, DT * 8);
  const going = -vc.currentVehicleSpeed() * SIGN; // Rapier reports speed along local +Z; the model faces -Z (verified in runtime)
  let engine = 0, brk = 0;
  if (f > 0) { if (going < -0.5) brk = 18; else engine = f * 1900 * Math.max(0, 1 - going / 18); }
  else if (f < 0) { if (going > 0.5) brk = 22; else engine = f * 1100 * Math.max(0, 1 - Math.abs(going) / 6); }
  else brk = 0.6; // engine braking / rolling resistance
  for (let i = 0; i < 4; i++) {
    const [wx, wz] = WHEELS[i], p = c.curP, asphalt = onRoad(p.x + wx * 0 + 0, p.z); // one surface sample per car (wheels are within 1 m of its center)
    const hb = brake && i >= 2;
    vc.setWheelEngineForce(i, -engine * SIGN); vc.setWheelBrake(i, hb ? 40 : brk * (i < 2 ? 1.1 : 0.9));
    vc.setWheelSteering(i, i < 2 ? -c.steer * SIGN : 0);
    vc.setWheelFrictionSlip(i, (asphalt ? 2.6 : 1.3) * (hb ? 0.35 : 1)); vc.setWheelSideFrictionStiffness(i, hb ? 0.5 : asphalt ? 1 : 0.8);
    c.surface = asphalt ? 'asphalt' : 'grass';
  }
  vc.updateVehicle(DT);
}
let SIGN = 1; // flips engine/steering sign if Rapier's forward axis is opposite to the model's -Z (set in tests via __phys.setSign)

// ---- stepping
let acc = 0;
const api = {
  ready: true, world, lastRebuildMs: 0, colliders: 0, onRoad,
  setSign(s) { SIGN = s; },
  get walking() { return !!ch; }, get driving() { return !!car; },
  get car() { return car; },
  startWalk(x, z, y = getHeight(x, z)) { dropChar(); ensure(x, z); makeChar(x, y + 0.05, z); },
  stopWalk: dropChar,
  walkInput(vx, vz, jump) { if (!ch) return; ch.want.x = vx; ch.want.z = vz; if (jump) ch.jump = true; },
  spawnCar(x, z, yaw, y = getHeight(x, z)) { dropCar(); ensure(x, z); makeCar(x, y + 0.1, z, yaw); },
  dropCar,
  carInput(f, r, brake) { if (car) { car.in.f = f; car.in.r = r; car.in.brake = brake; } },
  // advance by real time dt; returns interpolated poses written into out objects
  update(dt, cam) {
    const anchor = ch ? ch.cur : car ? car.curP : cam; ensure(anchor.x, anchor.z);
    acc = Math.min(acc + dt, 0.1);
    while (acc >= DT) {
      if (ch) stepChar(); if (car) stepCar(); world.step();
      if (car) { const t = car.body.translation(), q = car.body.rotation(), lv = car.body.linvel(); car.curP.set(t.x, t.y, t.z); car.curQ.set(q.x, q.y, q.z, q.w); car.speed = Math.hypot(lv.x, lv.z) * Math.sign(-car.vc.currentVehicleSpeed() * SIGN || 1); }
      if (ch) { const t = ch.body.translation(); ch.cur.set(t.x, t.y - CAP_HH - CAP_R, t.z); }
      acc -= DT;
    }
    const a = acc / DT;
    if (ch) { ch.set.lerpVectors(ch.prev, ch.cur, a); ch.set.y += EYE; }
    if (car) { car.pP = car.pP ?? new THREE.Vector3(); car.pQ = car.pQ ?? new THREE.Quaternion(); car.pP.lerpVectors(car.prevP, car.curP, a); car.pQ.slerpQuaternions(car.prevQ, car.curQ, a); }
  },
  get eye() { return ch?.set; }, get grounded() { return ch?.grounded; },
  teleportChar(x, y, z) { if (!ch) return; ch.body.setTranslation({ x, y: y + CAP_HH + CAP_R, z }, true); ch.cur.set(x, y, z); ch.prev.copy(ch.cur); ch.vy = 0; ensure(x, z); },
};
export default api;
