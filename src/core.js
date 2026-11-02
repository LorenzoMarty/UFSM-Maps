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


export const $ = (id) => document.getElementById(id);
export const ACCENT = 0x4de1c1;
export const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// ---------- core ----------
export const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
renderer.setSize(innerWidth, innerHeight);
document.body.prepend(renderer.domElement);
export const scene = new THREE.Scene();
export const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.5, 4000);
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

export const orbit = new OrbitControls(camera, renderer.domElement);
orbit.maxPolarAngle = Math.PI * 0.48; orbit.maxDistance = 2200; orbit.minDistance = 8;
orbit.enableDamping = true; orbit.dampingFactor = 0.09; orbit.zoomToCursor = true; orbit.rotateSpeed = 0.7; orbit.zoomSpeed = 1.4; orbit.screenSpacePanning = false;
export const look = new PointerLockControls(camera, renderer.domElement);
camera.position.set(0, 500, 520); orbit.target.set(0, 0, 0); orbit.update();

export const vel = new THREE.Vector2(); // walking velocity (smoothed)
export const joy = { x: 0, y: 0 }; // touch joystick (-1..1, y negative = forward)
export const V = { kind: null, pending: null, model: null, x: 0, z: 0, y: 0, yaw: 0, v: 0, steer: 0, pitch: 0, roll: 0 }; // active vehicle
export const S = { mode: 'aerial', place: 'out', selected: null, dest: null, flyTo: null };

export const labelCache = new Map();
export function label(text, scale = 1, bg = 'rgba(11,18,32,.75)', fixed = false) {
  const ck = fixed && text; if (ck && labelCache.has(ck)) return labelCache.get(ck).clone();
  const c = document.createElement('canvas'); const g = c.getContext('2d');
  g.font = '600 34px system-ui'; const w = Math.ceil(g.measureText(text).width) + 36; c.width = w; c.height = 64;
  g.font = '600 34px system-ui'; g.fillStyle = bg; g.beginPath(); g.roundRect(0, 0, w, 64, 16); g.fill();
  g.fillStyle = '#e6edf7'; g.textBaseline = 'middle'; g.fillText(text, 18, 33);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false, transparent: true, sizeAttenuation: !fixed }));
  if (fixed) s.scale.set((w / 64) * 0.032, 0.032, 1); else s.scale.set((w / 64) * 2.2 * scale, 2.2 * scale, 1);
  s.renderOrder = 10; if (ck) labelCache.set(ck, s); return s;
}
export function ribbon(pts, y, width = 0.7) {
  const g = new THREE.Group(); const mat = new THREE.MeshBasicMaterial({ color: ACCENT });
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], len = Math.hypot(b.x - a.x, b.z - a.z); if (!len) continue;
    const m = new THREE.Mesh(new THREE.BoxGeometry(len + width, 0.06, width), mat);
    m.position.set((a.x + b.x) / 2, y, (a.z + b.z) / 2); m.rotation.y = -Math.atan2(b.z - a.z, b.x - a.x); g.add(m);
  }
  return g;
}

// ---------- outdoor ----------
export const outdoor = new THREE.Group(); scene.add(outdoor);
export const env = createEnv({ renderer, scene, outdoor, camera });
