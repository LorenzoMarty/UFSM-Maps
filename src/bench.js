// Benchmark harness for PERF.md: fixed viewpoints x modes, with CPU submit time, GPU time (EXT_disjoint_timer_query when available),
// frame-interval FPS (incl. 1% low), draw calls, triangles (shadow pass included) and GPU resource counts.
// Usage in the console:  await __bench.run({ seconds: 4 })   ->  array + markdown in __bench.md
export function createBench(ctx) {
  const { renderer, camera, orbit, S, V, env, buildings, doors, setMode, setYaw, setVehicle } = ctx;
  const gl = renderer.getContext(), ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  const B = { active: false, dts: [], cpu: [], gpu: [], pending: [] };
  const find = (n) => buildings.find((b) => b.name === n);
  const at = (n) => doors[find(n).id];
  const aerial = (tx, tz, cx, cy, cz) => { if (V.kind) setVehicle(null); if (S.mode === 'walk') setMode('aerial'); S.flyTo = null; orbit.target.set(tx, 0, tz); camera.position.set(cx, cy, cz); orbit.update(); };
  const walk = (x, z, yaw) => { if (S.mode === 'aerial') setMode('walk', true); camera.position.set(x, 1.7, z); setYaw(yaw); };
  const facing = (p, q) => Math.atan2(-(q.x - p.x), -(q.z - p.z));
  const frontOf = (name, d) => { const g = at(name), b = find(name), p = { x: g.x + g.nx * d, z: g.z + g.nz * d }; walk(p.x, p.z, facing(p, b)); };
  const SCENES = [
    { id: 'aereo-geral', go: () => aerial(0, 0, 0, 500, 520) },
    { id: 'aereo-ct', go: () => { const d = at('Centro de Tecnologia'); aerial(d.x, d.z, d.x + 90, 110, d.z + 110); } },
    { id: 'pe-reitoria', go: () => frontOf('Reitoria UFSM', 14) },
    { id: 'pe-ct', go: () => frontOf('Centro de Tecnologia', 12) },
    { id: 'pe-avenida', go: () => walk(-100, -700, 0.6) },
    { id: 'carro-avenida', go: async () => { walk(-100, -700, 0.6); await setVehicle('car'); } },
  ];
  B.scenes = SCENES.map((s) => s.id);
  B.frame = (renderFn) => {
    if (!B.active) return renderFn();
    renderer.info.autoReset = false; renderer.info.reset(); // count every pass (composer = many render calls)
    const t0 = performance.now(); let q = null;
    if (ext) { q = gl.createQuery(); gl.beginQuery(ext.TIME_ELAPSED_EXT, q); }
    renderFn(); if (q) gl.endQuery(ext.TIME_ELAPSED_EXT);
    B.cpu.push(performance.now() - t0); if (q) B.pending.push(q);
    for (let i = 0; i < B.pending.length;) {
      const p = B.pending[i];
      if (gl.getQueryParameter(p, gl.QUERY_RESULT_AVAILABLE)) { if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) B.gpu.push(gl.getQueryParameter(p, gl.QUERY_RESULT) / 1e6); gl.deleteQuery(p); B.pending.splice(i, 1); } else i++;
    }
  };
  B.tick = (dt) => { if (B.active) B.dts.push(dt * 1000); };
  const stat = (a, p) => { if (!a.length) return NaN; const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * p))]; };
  const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
  const f = (x, d = 1) => (Number.isFinite(x) ? x.toFixed(d) : 'n/d');
  B.run = async ({ seconds = 4, warmup = 1.5, scenes = B.scenes, quality = env.quality } = {}) => {
    if (S.place !== 'out') throw new Error('bench: exit the building first');
    const prevQ = env.quality; if (quality !== prevQ) { env.setQuality(quality); await new Promise((r) => setTimeout(r, 800)); }
    const out = [];
    for (const sc of SCENES.filter((s) => scenes.includes(s.id))) {
      await sc.go(); await new Promise((r) => setTimeout(r, warmup * 1000));
      Object.assign(B, { dts: [], cpu: [], gpu: [], pending: [], active: true }); await new Promise((r) => setTimeout(r, seconds * 1000)); B.active = false;
      const i = renderer.info;
      out.push({ scene: sc.id, quality, fps: 1000 / avg(B.dts), fps1pct: 1000 / stat(B.dts, 0.99), cpuMs: avg(B.cpu), gpuMs: avg(B.gpu), gpuP95: stat(B.gpu, 0.95), calls: i.render.calls, tris: i.render.triangles, geo: i.memory.geometries, tex: i.memory.textures, heapMB: performance.memory ? performance.memory.usedJSHeapSize / 1048576 : NaN });
    }
    renderer.info.autoReset = true;
    if (V.kind) await setVehicle(null);
    if (quality !== prevQ) env.setQuality(prevQ);
    B.md = ['| Cena | Qualidade | FPS | FPS 1% pior | CPU ms | GPU ms (p95) | Calls | Triângulos | Geom. | Tex. | Heap MB |', '|---|---|---|---|---|---|---|---|---|---|---|']
      .concat(out.map((r) => `| ${r.scene} | ${r.quality} | ${f(r.fps, 0)} | ${f(r.fps1pct, 0)} | ${f(r.cpuMs, 2)} | ${f(r.gpuMs, 2)} (${f(r.gpuP95, 2)}) | ${r.calls} | ${(r.tris / 1e6).toFixed(2)}M | ${r.geo} | ${r.tex} | ${f(r.heapMB, 0)} |`)).join('\n');
    return out;
  };
  B.hasGpuTimer = !!ext;
  return B;
}
