import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { CSM } from 'three/examples/jsm/csm/CSM.js';
import { QUALITY, pixelRatioFor } from './quality.js';

// Sun / sky / shadows / fog / theme. Lights and sky live in `outdoor` so interiors are not affected.
const LAT = (-29.72 * Math.PI) / 180, LON = -53.71;

// Real clock of Santa Maria (UTC-3, no DST since 2019): fractional hour and day of year.
export function localClock(now = new Date()) {
  const t = new Date(now.getTime() - 3 * 3600e3), y0 = Date.UTC(t.getUTCFullYear(), 0, 0);
  return { hour: t.getUTCHours() + t.getUTCMinutes() / 60 + t.getUTCSeconds() / 3600, doy: Math.floor((t.getTime() - y0) / 864e5) };
}
// Solar position (declination + hour angle) -> unit vector toward the sun in scene axes (x east, y up, z south) and elevation in degrees.
export function sunVector(hour, doy) {
  const dec = ((23.44 * Math.PI) / 180) * Math.sin((2 * Math.PI * (284 + doy)) / 365), H = ((hour - 12) * 15 * Math.PI) / 180;
  const el = Math.asin(Math.sin(LAT) * Math.sin(dec) + Math.cos(LAT) * Math.cos(dec) * Math.cos(H));
  const az = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(LAT) - Math.tan(dec) * Math.cos(LAT)) + Math.PI; // from north, clockwise
  const v = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)); v.elevation = (el * 180) / Math.PI; return v;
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

// Height-dependent exponential fog (denser in the valleys) for every material: patch the fog chunks once, before any shader compiles.
const SC = THREE.ShaderChunk;
SC.fog_pars_vertex = '#ifdef USE_FOG\n varying float vFogDepth;\n varying float vFogY;\n#endif';
SC.fog_vertex = '#ifdef USE_FOG\n vFogDepth = - mvPosition.z;\n vFogY = (inverse(viewMatrix) * mvPosition).y;\n#endif';
SC.fog_pars_fragment = `#ifdef USE_FOG
 uniform vec3 fogColor; varying float vFogDepth; varying float vFogY;
 #ifdef FOG_EXP2
  uniform float fogDensity;
 #else
  uniform float fogNear; uniform float fogFar;
 #endif
#endif`;
SC.fog_fragment = `#ifdef USE_FOG
 #ifdef FOG_EXP2
  float hf = exp(-max(vFogY + 25.0, 0.0) * 0.011);
  float fogFactor = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth * (0.45 + 1.7 * hf));
 #else
  float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);
 #endif
 gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, fogFactor);
#endif`;

export function createEnv({ renderer, scene, outdoor, camera }) {
  const clk = localClock();
  const E = { theme: 'day', hour: clk.hour, doy: clk.doy, live: true, auto: true, quality: 'med', place: 'out', listeners: [], csm: null, sunEl: 30 };
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;

  const sky = new Sky(); sky.scale.setScalar(3000); outdoor.add(sky);
  const u = sky.material.uniforms; u.turbidity.value = 5; u.rayleigh.value = 1.3; u.mieCoefficient.value = 0.004; u.mieDirectionalG.value = 0.82;
  const hemi = new THREE.HemisphereLight(0xbcd7ff, 0x77805f, 0.8); outdoor.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff0d8, 2.6); sun.castShadow = true; outdoor.add(sun, sun.target);
  Object.assign(sun.shadow, { bias: -0.0008, normalBias: 1.2 }); sun.shadow.camera.near = 1; sun.shadow.camera.far = 2400;
  let dir = sunVector(E.hour, E.doy), sunIntensity = 2.6;
  // Sky reflections for every PBR material (water, glass, cars): bake the Sky into an environment map.
  const pmrem = new THREE.PMREMGenerator(renderer), envScene = new THREE.Scene(), sky2 = new Sky(); sky2.scale.setScalar(450000); envScene.add(sky2);
  let envRT = null, envTimer = 0;
  const bakeEnv = () => {
    if (E.theme !== 'day' || E.place !== 'out' || E.flat) { scene.environment = null; return; }
    const u2 = sky2.material.uniforms; for (const k of ['turbidity', 'rayleigh', 'mieCoefficient', 'mieDirectionalG']) u2[k].value = u[k].value; u2.sunPosition.value.copy(dir);
    envRT?.dispose(); envRT = pmrem.fromScene(envScene); scene.environment = envRT.texture; scene.environmentIntensity = 0.16;
  };
  const scheduleEnv = () => { clearTimeout(envTimer); envTimer = setTimeout(bakeEnv, 200); };

  // ---- cascaded shadow maps (high/ultra). CSM.setupMaterial() replaces onBeforeCompile, so we chain our own shader patches first.
  const csmMats = new Map(); // material -> original onBeforeCompile
  const csmSetup = (m) => { if (!E.csm || csmMats.has(m) || !(m.isMeshStandardMaterial || m.isMeshLambertMaterial || m.isMeshPhongMaterial)) return; const prev = m.onBeforeCompile; csmMats.set(m, prev); E.csm.setupMaterial(m); const own = m.onBeforeCompile; m.onBeforeCompile = function (sh, r) { prev?.call(this, sh, r); own.call(this, sh, r); }; m.needsUpdate = true; };
  E.registerMaterials = (root) => { if (!E.csm) return; root.traverse((o) => { if (o.material && (o.receiveShadow || o.castShadow || o.isInstancedMesh)) [].concat(o.material).forEach(csmSetup); }); };
  const enableCSM = (Q) => {
    if (E.csm && E.csm.cascades === Q.cascades && E.csm.shadowMapSize === Q.shadowMap) return;
    disableCSM();
    E.csm = new CSM({ maxFar: 1100, cascades: Q.cascades, mode: 'practical', parent: outdoor, shadowMapSize: Q.shadowMap, lightDirection: dir.clone().negate(), camera, lightIntensity: sunIntensity, lightMargin: 250, shadowBias: -0.0006 });
    E.csm.fade = true; for (const l of E.csm.lights) { l.shadow.normalBias = 1.0; l.color.copy(sun.color); }
    sun.castShadow = false; sun.intensity = 0; E.registerMaterials(scene);
  };
  function disableCSM() {
    if (!E.csm) return;
    E.csm.remove(); for (const [m, prev] of csmMats) { m.onBeforeCompile = prev ?? (() => {}); if (m.defines) { delete m.defines.USE_CSM; delete m.defines.CSM_CASCADES; delete m.defines.CSM_FADE; } m.needsUpdate = true; }
    csmMats.clear(); E.csm = null; sun.intensity = sunIntensity;
  }

  E.applyOutdoor = () => {
    E.place = 'out'; const day = E.theme === 'day', P = PAL[E.theme];
    sky.visible = day; scene.background = day ? null : new THREE.Color(P.fog);
    scene.fog = new THREE.FogExp2(P.fog, day ? 0.00042 : 0.0006);
    renderer.toneMappingExposure = E.exposure = day ? 0.7 : 1.0;
    dir = day ? sunVector(E.hour, E.doy) : new THREE.Vector3(-0.4, 0.8, 0.45).normalize(); E.sunEl = day ? dir.elevation : -30;
    u.sunPosition.value.copy(dir);
    const h = Math.max(0, dir.y); // low sun = warmer + dimmer
    sun.color.setHSL(0.09 + 0.03 * Math.min(1, h * 2), 0.6 * (1 - Math.min(1, h * 1.5)) + 0.25, 0.8);
    sunIntensity = day ? 2.8 * Math.min(1, 0.04 + h * 1.9) : 0.9;
    if (E.csm) { E.csm.lightDirection.copy(dir).negate(); for (const l of E.csm.lights) { l.color.copy(sun.color); l.intensity = sunIntensity; } sun.intensity = 0; } else sun.intensity = sunIntensity;
    scheduleEnv();
    hemi.intensity = day ? 0.35 + 1.15 * Math.min(1, h * 2.2) : 1.5; hemi.color.set(day ? 0xbcd7ff : 0xcfe3ff); hemi.groundColor.set(day ? 0x77805f : 0x1a2338);
  };
  E.applyIndoor = () => { E.place = 'in'; scene.environment = null; renderer.toneMappingExposure = E.exposure = 1.0; scene.background = new THREE.Color(0x1a2238); scene.fog = null; };
  // hour: manual override of the clock (live = false); with `auto` the day/night theme follows the sun elevation
  const autoTheme = () => { if (!E.auto) return; const t = sunVector(E.hour, E.doy).elevation > -4 ? 'day' : 'night'; if (t !== E.theme) { E.theme = t; E.listeners.forEach((f) => f(t)); } };
  E.setHour = (h) => { E.hour = h; E.live = false; autoTheme(); if (E.place === 'out' && !E.flat) E.applyOutdoor(); };
  E.setLive = () => { Object.assign(E, localClock(), { live: true, auto: true }); autoTheme(); if (E.place === 'out' && !E.flat) E.applyOutdoor(); };
  E.setTheme = (t) => { E.theme = t; E.auto = false; if (E.place === 'out') E.applyOutdoor(); E.listeners.forEach((f) => f(t)); };
  E.onTheme = (f) => E.listeners.push(f);
  setInterval(() => { if (E.live && E.place === 'out' && !E.flat) { Object.assign(E, localClock()); autoTheme(); E.applyOutdoor(); } }, 60000); // follow the real clock
  E.setFlat = (on) => { // 2D map layer: no sky, no shadows, light cartographic background
    E.flat = on; sky.visible = !on && E.theme === 'day'; sun.castShadow = !on && !E.csm && E.Q.shadowMap > 0;
    if (E.csm) for (const l of E.csm.lights) l.castShadow = !on;
    if (on) { scene.background = new THREE.Color(0xe8ecf0); scene.fog = null; renderer.toneMappingExposure = 1.0; hemi.intensity = 2.6; hemi.color.set(0xffffff); hemi.groundColor.set(0xffffff); if (E.csm) for (const l of E.csm.lights) l.intensity = 0.7; else sun.intensity = 0.7; } else E.applyOutdoor();
    scheduleEnv();
  };
  E.setQuality = (q) => {
    const Q = QUALITY[q]; E.quality = q; E.Q = Q;
    renderer.setPixelRatio(pixelRatioFor(q)); renderer.setSize(innerWidth, innerHeight);
    if (Q.cascades > 0 && Q.shadowMap > 0) enableCSM(Q); else disableCSM();
    sun.castShadow = Q.shadowMap > 0 && !E.flat && !E.csm;
    if (!E.csm && Q.shadowMap && sun.shadow.mapSize.x !== Q.shadowMap) { sun.shadow.map?.dispose(); sun.shadow.map = null; sun.shadow.mapSize.set(Q.shadowMap, Q.shadowMap); }
    outdoor.traverse((o) => { if (o.userData.tree) o.castShadow = Q.treeShadows && Q.shadowMap > 0 && o.userData.lod === 0; });
    scene.traverse((o) => { if (o.material) [].concat(o.material).forEach((m) => { m.needsUpdate = true; }); });
    if (E.place === 'out') E.applyOutdoor();
  };

  // Single-map mode: keep the shadow frustum centered on the focus (orbit target or the walker), snapped to texels to avoid shimmering.
  E.update = (focus, walking) => {
    sky.position.copy(camera.position);
    if (E.csm) { E.csm.update(); return; }
    const R = walking ? 150 : 380, size = sun.shadow.mapSize.x || 2048, texel = (2 * R) / size, c = sun.shadow.camera;
    if (c.right !== R) { c.left = -R; c.right = R; c.top = R; c.bottom = -R; c.updateProjectionMatrix(); }
    const fx = Math.round(focus.x / texel) * texel, fz = Math.round(focus.z / texel) * texel;
    sun.target.position.set(fx, focus.y, fz); sun.position.set(fx, focus.y, fz).addScaledVector(dir, 1200);
  };
  E.sun = sun; E.PAL = () => PAL[E.theme];
  autoTheme(); E.setQuality('med'); E.applyOutdoor();
  return E;
}
