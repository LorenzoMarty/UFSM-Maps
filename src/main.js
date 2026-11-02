import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PointerLockControls } from 'three/examples/jsm/controls/PointerLockControls.js';
import { buildings, arches, interiors, roads, areas, waters, trees, pois, displayName, ROAD_W, roadW } from './data.js';
import { heightAt, surfaceAt, bridges, bridgeOf, TERRAIN, pickTerrain } from './terrain.js';
import { doors, nearestNode, nodePos, findPath, pathLength, edgeInfo } from './nav.js';
import { createMinimap } from './minimap.js';
import { createBench } from './bench.js';
import { createPost } from './post.js';
import phys from './physics.js';
window.__phys = phys;
import { createNightLights, addHeadlights } from './nightlights.js';
import { setAnisotropy } from './textures.js';
import { VEHICLES, loadVehicle, makeRider, stepVehicle, chaseCamera } from './vehicles.js';
import { initTouch } from './touch.js';
import { buildSteps } from './steps.js';
import { createEnv, PAL } from './env.js';
import { makeFacadeMaterial, addWallAttributes } from './facade.js';
import { addVegetation } from './vegetation.js';
import { addParking, addParkedCars, addStreetFurniture, addPeople, roofsGeometry, iconFor, arrowsGeometry, addBumps } from './details.js';
import { addStreetLights, crossingsGeometry, addRoofEquipment, domeMesh } from './props.js';

import { $, ACCENT, S, V, camera, env, joy, label, look, norm, orbit, outdoor, renderer, ribbon, scene, vel } from './core.js';
import { bGeo, bMesh, blockedOut, drapedRoute, flat, glow, labels, landmarks, roofMeshes, smallMeshes, streetLabels, streetPieces, streets, stripGeo, terrainTiles, roadsApi, treeMeshes, triEnd, M, poleInfo, vegApi, grassApi } from './world.js';
import { windTime } from './vegetation.js';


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
function dropVehicle() { phys.dropCar(); if (V.model) outdoor.remove(V.model); V.model = null; V.kind = null; V.pending = null; V.v = 0; V.lights = null; }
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
  if (kind === 'car') phys.spawnCar(V.x, V.z, V.yaw, V.y); V.lights = kind === 'car' ? addHeadlights(model, cfg.length) : null; outdoor.add(model); env.registerMaterials(model); model.position.set(V.x, V.y, V.z); model.rotation.set(0, V.yaw, 0, 'YXZ'); chaseCamera(V, camera, 0, true); setHud();
}
const VORDER = [null, 'scooter', 'bike', 'car'], cycleVehicle = () => setVehicle(VORDER[(VORDER.indexOf(V.kind) + 1) % VORDER.length]);
const _e = new THREE.Euler(), _o = new THREE.Vector3(0, -0.85, 0);
function drive(dt, f, r) {
  if (V.kind === 'car' && phys.driving) { // rigid-body car: the physics step moved it; copy the interpolated pose to the model / V
    const c = phys.car; phys.carInput(f, r, !!keys.Space); if (!c.pP) return;
    V.model.position.copy(c.pP).add(_o.clone().applyQuaternion(c.pQ)); V.model.quaternion.copy(c.pQ); V.model.position.y += 0; // body origin is 0.85 m above the ground contact
    _e.setFromQuaternion(c.pQ, 'YXZ'); V.x = c.pP.x; V.z = c.pP.z; V.y = V.model.position.y; V.yaw = _e.y; V.pitch = _e.x; V.roll = _e.z; V.v = c.speed;
  } else stepVehicle(V, f, r, !!keys.Space, dt, WORLD);
  chaseCamera(V, camera, dt);
}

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
$('theme').onclick = () => env.setTheme(env.theme === 'day' ? 'night' : 'day'); // manual override (use 'Agora' to follow the real clock again)
$('hour').oninput = (e) => env.setHour(+e.target.value);
$('hour').value = env.hour;
$('now').onclick = () => { env.setLive(); $('hour').value = env.hour; };
$('dof').onchange = (e) => { dofOn = e.target.checked; };
env.onTheme((t) => { $('theme').textContent = t === 'day' ? '☀ Dia' : '☾ Noite'; });
setInterval(() => { if (env.live) $('hour').value = env.hour; }, 30000);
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
    ray.setFromCamera(cursorNdc(e), camera); const hp = pickTerrain(ray.ray.origin, ray.ray.direction); if (!hp) return;
    const f = new THREE.Vector3(hp.x - camera.position.x, 0, hp.z - camera.position.z); let { x, z } = hp;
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
  if (name && streetPieces.has(name)) { S.hl = new THREE.Mesh(stripGeo(streetPieces.get(name).map((p) => [p, 3.2]), 0.15, (x, z) => surfaceAt(x, z)), glow(0xffe066, 4)); outdoor.add(S.hl); }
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
  if (S.place === 'out' && phys.walking) { const sp0 = (keys.ShiftLeft ? 16 : 7) * Math.min(1, Math.hypot(f, r)), l0 = Math.hypot(f, r) || 1, a0 = 1 - Math.exp(-dt * (f || r ? 9 : 14)); vel.x += (((fwd.x * f - fwd.z * r) / l0) * sp0 - vel.x) * a0; vel.y += (((fwd.z * f + fwd.x * r) / l0) * sp0 - vel.y) * a0; phys.walkInput(vel.x, vel.y, !!keys.Space); return; }
  const sp = (keys.ShiftLeft ? 16 : 7) * Math.min(1, Math.hypot(f, r)), l = Math.hypot(f, r) || 1, tx = ((fwd.x * f - fwd.z * r) / l) * sp, tz = ((fwd.z * f + fwd.x * r) / l) * sp;
  const a = 1 - Math.exp(-dt * (f || r ? 9 : 14)); vel.x += (tx - vel.x) * a; vel.y += (tz - vel.y) * a; // accelerate / brake smoothly
  if (Math.abs(vel.x) + Math.abs(vel.y) < 0.02) return;
  const p = camera.position, ox = p.x, oz = p.z;
  const blocked = () => S.place === 'in' ? inBoxes.some((b) => p.x > b.x0 && p.x < b.x1 && p.z > b.z0 && p.z < b.z1) : blockedOut(p.x, p.z);
  p.x = ox + vel.x * dt; if (blocked()) { p.x = ox; vel.x = 0; } // slide along walls
  p.z = oz + vel.y * dt; if (blocked()) { p.z = oz; vel.y = 0; }
  p.x = Math.max(-1600, Math.min(1600, p.x)); p.z = Math.max(-1600, Math.min(1600, p.z));
}

const post = createPost({ renderer, scene, camera, env });
const nightLights = createNightLights({ parent: outdoor, poles: poleInfo?.points, heightAt });
let dofOn = false;
addEventListener('resize', () => post.setSize());
$('quality').addEventListener('change', () => { setAnisotropy(env.Q.aniso); });
setAnisotropy(env.Q.aniso); // rebuilt on demand with the new preset
const minimap = createMinimap({ canvas: $('minimap'), roads, buildings, roadW });
const bench = createBench({ renderer, camera, orbit, S, V, env, buildings, doors, setMode, setYaw, setVehicle });
const hint = $('hint'); const compassEl = $('compass'); let last = performance.now();
let frame = 0, door = null;
renderer.setAnimationLoop(() => {
  const now = performance.now(), dt = Math.min((now - last) / 1000, 0.05); last = now; frame++;
  if (S.flyTo) { // time-based ease-out
    const k = 1 - Math.exp(-dt * 5); orbit.target.lerp(S.flyTo.t, k); camera.position.lerp(S.flyTo.c, k);
    if (camera.position.distanceTo(S.flyTo.c) < 1) S.flyTo = null;
  }
  const physWalk = S.place === 'out' && S.mode === 'walk' && !V.kind && !V.pending;
  if (physWalk) {
    const p = camera.position;
    if (!phys.walking) phys.startWalk(p.x, p.z, surfaceAt(p.x, p.z, p.y));
    else if (Math.hypot(p.x - phys.eye.x, p.z - phys.eye.z) > 1.5 || Math.abs(p.y - phys.eye.y) > 4) phys.teleportChar(p.x, surfaceAt(p.x, p.z, p.y), p.z); // moved by a route / door / search jump
  } else if (phys.walking) phys.stopWalk();
  if (S.place === 'out' && S.mode === 'walk' && (V.kind === 'car' || phys.walking)) phys.update(dt, camera.position);
  if (physWalk && phys.walking) camera.position.copy(phys.eye);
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
  windTime.value = now / 1000; M.water.userData.tick(now / 1000);
  if (frame % 10 === 0 && S.place === 'out') { vegApi.update(camera.position, now / 1000); grassApi.update(camera.position, layer === '2d' ? 0 : env.Q.grass); }
  if (frame % 5 === 0 && S.place === 'out') { const cp = camera.position; terrainTiles.update(cp); roadsApi.update(cp); }
  if (frame % 8 === 0) { // LOD: small props only when close; the 2D layer hides all 3D-only things
    const flat = layer === '2d', far = S.mode === 'aerial' && camera.position.distanceTo(orbit.target) > 450;
    for (const o of smallMeshes) o.visible = !flat && !far; for (const o of treeMeshes) o.visible = !flat; for (const o of roofMeshes) o.visible = !flat;
  }
  if (S.mode === 'walk' && S.place === 'out' && frame % 6 === 0) minimap.draw(camera.position.x, camera.position.z, Math.atan2(fwd.x, -fwd.z), S.routePts, catPts.bus);
  if (frame % 4 === 0) { camera.getWorldDirection(fwd); compassEl.style.setProperty('--r', `${(Math.atan2(fwd.x, -fwd.z) * 180) / Math.PI}deg`); }
  if (frame % 6 === 0 && !V.pending) { door = nearDoor(); const tip = V.kind ? 'W/S acelerar · A/D virar · Espaço freia · 1 volta a pé' : null; hint.style.display = door || tip ? 'block' : 'none'; hint.textContent = door?.text ?? tip ?? ''; }
  bench.tick(dt);
  const night = env.theme === 'night'; nightLights.setNight(night && S.place === 'out'); if (V.lights) for (const l of V.lights) l.visible = night; if (frame % 6 === 0) nightLights.update(camera.position);
  bench.frame(() => {
    if (post.active && S.place === 'out') post.render(dt, { speed01: V.kind ? Math.min(1, Math.abs(V.v) / VEHICLES[V.kind].vmax) : 0, night, dof: dofOn, focus: V.kind ? camera.position.distanceTo(V.model.position) : 30 });
    else renderer.render(scene, camera);
  });
});
initTouch({ joy, keys, onAct: () => nearDoor()?.act(), onVehicle: cycleVehicle });
if (matchMedia('(pointer:coarse)').matches) { env.setQuality('low'); $('quality').value = 'low'; } // touch devices start light
{ // open a shared link (#b=<osm id> or #s=<name>)
  const h = new URLSearchParams(location.hash.slice(1)), id = h.get('b'), nm = h.get('s');
  const b = id && buildings.find((x) => x.id === id), it = nm && index.find((x) => x.label === nm && !x.cat);
  if (b) { select({ b }); route(); } else if (it) { select(it.d); route(); }
}
setHud();
window.__bench = bench; window.__post = post; window.THREE = THREE;
window.__app = { roadsApi, terrainTiles, M, doors, getHeight: heightAt, setLayer, setVehicle, V, joy, S, camera, enter, exit, select, route, buildings, orbit, renderer, look, env, scene };
