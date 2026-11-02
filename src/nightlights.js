import * as THREE from 'three';

// Night: a small pool of real point lights moves to the nearest street lamps (all other lamps are emissive heads only),
// and the driven car gets two headlight spots. Everything stays invisible (not in the light loop) during the day.
export function createNightLights({ parent, poles, heightAt }) {
  const pool = Array.from({ length: 8 }, () => { const l = new THREE.PointLight(0xffd9a3, 140, 34, 2); l.visible = false; parent.add(l); return l; });
  let on = false;
  return {
    setNight(v) { if (v === on) return; on = v; for (const l of pool) l.visible = v; },
    update(cam) {
      if (!on || !poles?.length) return;
      const d = poles.map((p, i) => [(p[0] - cam.x) ** 2 + (p[1] - cam.z) ** 2, i]).sort((a, b) => a[0] - b[0]).slice(0, pool.length);
      d.forEach(([, i], k) => pool[k].position.set(poles[i][0], heightAt(poles[i][0], poles[i][1]) + 7.2, poles[i][1]));
    },
  };
}
export function addHeadlights(model, length) {
  const lights = [];
  for (const s of [-0.6, 0.6]) {
    const l = new THREE.SpotLight(0xfff1d6, 900, 70, 0.42, 0.55, 1.6); l.position.set(s, 0.7, -length / 2 + 0.2); const t = new THREE.Object3D(); t.position.set(s * 0.6, 0.2, -length / 2 - 25); model.add(l, t); l.target = t; l.visible = false; lights.push(l);
  }
  return lights;
}
