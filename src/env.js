import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { QUALITY, pixelRatioFor } from './quality.js';

// Sun / sky / shadows / theme. Lights and sky live in `outdoor` so interiors are not affected.
const LAT = (-29.72 * Math.PI) / 180;
const DOY = 305; // Nov 1

// Solar position for Santa Maria -> unit vector in scene axes (x east, y up, z south).
export function sunVector(hour, doy = DOY) {
  const dec = ((23.44 * Math.PI) / 180) * Math.sin((2 * Math.PI * (284 + doy)) / 365), H = ((hour - 12) * 15 * Math.PI) / 180;
  const el = Math.asin(Math.sin(LAT) * Math.sin(dec) + Math.cos(LAT) * Math.cos(dec) * Math.cos(H));
  const az = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(LAT) - Math.tan(dec) * Math.cos(LAT)) + Math.PI; // from north, clockwise
  return new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
}

export const PAL = {
  day: {
    base: '#a9b383', grass: '#8cab68', forest: '#4a7544', pitch: '#67a35a', parking: '#878a91', water: '#5b95c6',
    farmA: '#b9a96b', farmB: '#9fa65f', track: '#b4533e',
    asphalt: 0x40444c, curb: 0xc8cad0, center: 0xe3b93b, foot: 0xd8d2c4, cycle: 0xb98c82, rail: 0xf4f6fa, pier: 0xb5b9c0, edge: 0x2b3038, far: 0xa9b383,
    fog: 0xc3d7ea, labelBg: 'rgba(24,32,48,.78)', streetBg: 'rgba(40,52,74,.85)',
  },
  night: {
    base: '#1c2a40', grass: '#27493b', forest: '#1a3a2d', pitch: '#2f6b4a', parking: '#2c3550', water: '#1f4f7a',
    farmA: '#2c4a3a', farmB: '#25402f', track: '#5a3535',
    asphalt: 0x232e45, curb: 0x6b7a99, center: 0xd9b84a, foot: 0x56698f, cycle: 0x56698f, rail: 0xb8c4dc, pier: 0x8b95a8, edge: 0xffffff, far: 0x1c2a40,
    fog: 0x0b1220, labelBg: 'rgba(11,18,32,.75)', streetBg: 'rgba(35,46,69,.85)',
  },
};

export function createEnv({ renderer, scene, outdoor, camera }) {
  const E = { theme: 'day', hour: 14, quality: 'med', place: 'out', listeners: [] };
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;

  const sky = new Sky(); sky.scale.setScalar(3000); outdoor.add(sky);
  const u = sky.material.uniforms; u.turbidity.value = 5; u.rayleigh.value = 1.3; u.mieCoefficient.value = 0.004; u.mieDirectionalG.value = 0.82;
  const hemi = new THREE.HemisphereLight(0xbcd7ff, 0x77805f, 0.8); outdoor.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff0d8, 2.6); sun.castShadow = true; outdoor.add(sun, sun.target);
  Object.assign(sun.shadow, { bias: -0.0008, normalBias: 1.2 }); sun.shadow.camera.near = 1; sun.shadow.camera.far = 2400;
  let dir = sunVector(E.hour);
  // Sky reflections for every PBR material (water, glass, cars): bake the Sky into an environment map.
  const pmrem = new THREE.PMREMGenerator(renderer), envScene = new THREE.Scene(), sky2 = new Sky(); sky2.scale.setScalar(450000); envScene.add(sky2);
  let envRT = null, envTimer = 0;
  const bakeEnv = () => {
    if (E.theme !== 'day' || E.place !== 'out' || E.flat) { scene.environment = null; return; }
    const u2 = sky2.material.uniforms; for (const k of ['turbidity', 'rayleigh', 'mieCoefficient', 'mieDirectionalG']) u2[k].value = u[k].value; u2.sunPosition.value.copy(dir);
    envRT?.dispose(); envRT = pmrem.fromScene(envScene); scene.environment = envRT.texture; scene.environmentIntensity = 0.16;
  };
  const scheduleEnv = () => { clearTimeout(envTimer); envTimer = setTimeout(bakeEnv, 200); };

  E.applyOutdoor = () => {
    E.place = 'out'; const day = E.theme === 'day', P = PAL[E.theme];
    sky.visible = day; scene.background = day ? null : new THREE.Color(P.fog);
    scene.fog = new THREE.Fog(P.fog, day ? 900 : 600, day ? 4200 : 2500);
    renderer.toneMappingExposure = day ? 0.7 : 1.0;
    dir = day ? sunVector(E.hour) : new THREE.Vector3(-0.4, 0.8, 0.45).normalize();
    u.sunPosition.value.copy(dir);
    const h = Math.max(0, dir.y); // low sun = warmer + dimmer
    sun.color.setHSL(0.09 + 0.03 * Math.min(1, h * 2), 0.6 * (1 - Math.min(1, h * 1.5)) + 0.25, 0.8);
    sun.intensity = day ? 2.8 * Math.min(1, 0.15 + h * 1.8) : 0.5;
    scheduleEnv();
    hemi.intensity = day ? 1.0 + 0.5 * Math.min(1, h * 2) : 0.9; hemi.color.set(day ? 0xbcd7ff : 0xcfe3ff); hemi.groundColor.set(day ? 0x77805f : 0x1a2338);
  };
  E.applyIndoor = () => { E.place = 'in'; scene.environment = null; renderer.toneMappingExposure = 1.0; scene.background = new THREE.Color(0x1a2238); scene.fog = null; };
  E.setHour = (h) => { E.hour = h; if (E.place === 'out' && !E.flat) E.applyOutdoor(); };
  E.setTheme = (t) => { E.theme = t; if (E.place === 'out') E.applyOutdoor(); E.listeners.forEach((f) => f(t)); };
  E.onTheme = (f) => E.listeners.push(f);
  E.setFlat = (on) => { // 2D map layer: no sky, no shadows, light cartographic background
    E.flat = on; sky.visible = !on && E.theme === 'day'; sun.castShadow = !on && E.quality !== 'low';
    if (on) { scene.background = new THREE.Color(0xe8ecf0); scene.fog = null; renderer.toneMappingExposure = 1.0; hemi.intensity = 2.6; hemi.color.set(0xffffff); hemi.groundColor.set(0xffffff); sun.intensity = 0.7; } else E.applyOutdoor();
    scheduleEnv();
  };
  E.setQuality = (q) => {
    const Q = QUALITY[q]; E.quality = q; E.Q = Q;
    renderer.setPixelRatio(pixelRatioFor(q)); renderer.setSize(innerWidth, innerHeight);
    sun.castShadow = Q.shadowMap > 0 && !E.flat;
    if (Q.shadowMap && sun.shadow.mapSize.x !== Q.shadowMap) { sun.shadow.map?.dispose(); sun.shadow.map = null; sun.shadow.mapSize.set(Q.shadowMap, Q.shadowMap); }
    outdoor.traverse((o) => { if (o.userData.tree) o.castShadow = Q.treeShadows && Q.shadowMap > 0; });
    scene.traverse((o) => { if (o.material) o.material.needsUpdate = true; });
  };

  // Keep the shadow frustum centered on the focus (orbit target or the walker), snapped to texels to avoid shimmering.
  E.update = (focus, walking) => {
    sky.position.copy(camera.position);
    const R = walking ? 150 : 380, size = sun.shadow.mapSize.x || 2048, texel = (2 * R) / size, c = sun.shadow.camera;
    if (c.right !== R) { c.left = -R; c.right = R; c.top = R; c.bottom = -R; c.updateProjectionMatrix(); }
    const fx = Math.round(focus.x / texel) * texel, fz = Math.round(focus.z / texel) * texel;
    sun.target.position.set(fx, focus.y, fz); sun.position.set(fx, focus.y, fz).addScaledVector(dir, 1200);
  };
  E.sun = sun; E.PAL = () => PAL[E.theme];
  E.setQuality('med'); E.applyOutdoor();
  return E;
}
