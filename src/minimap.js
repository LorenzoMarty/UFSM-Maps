// Heading-up minimap for first person (canvas 2D, redrawn ~10x/s). 1 m = size / (2R) px.
export function createMinimap({ canvas, roads, buildings, roadW }) {
  const ctx = canvas.getContext('2d'), R = 120;
  const bb = (pts) => { let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (const [x, z] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); } return [x0, x1, z0, z1]; };
  const rs = roads.map((r) => ({ r, b: bb(r.pts), w: roadW(r) })), bs = buildings.map((b) => ({ b, bb: bb(b.pts) }));
  const hit = (b, cx, cz, m) => b[1] > cx - m && b[0] < cx + m && b[3] > cz - m && b[2] < cz + m;
  return {
    draw(cx, cz, heading, routePts, stops) {
      const S = canvas.width, k = S / (2 * R), m = R * 1.5;
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, S, S); ctx.save();
      ctx.beginPath(); ctx.arc(S / 2, S / 2, S / 2 - 1, 0, Math.PI * 2); ctx.clip(); ctx.fillStyle = '#dfe6d3'; ctx.fillRect(0, 0, S, S);
      ctx.translate(S / 2, S / 2); ctx.rotate(-heading); ctx.scale(k, k); ctx.translate(-cx, -cz);
      ctx.lineJoin = ctx.lineCap = 'round';
      for (const { r, b, w } of rs) if (hit(b, cx, cz, m)) { ctx.strokeStyle = w > 3 ? '#ffffff' : '#c3baa6'; ctx.lineWidth = Math.max(w, 1.4); ctx.beginPath(); r.pts.forEach(([x, z], i) => (i ? ctx.lineTo(x, z) : ctx.moveTo(x, z))); ctx.stroke(); }
      ctx.fillStyle = '#b9bcc4'; ctx.strokeStyle = '#8b8f99'; ctx.lineWidth = 0.6;
      for (const { b, bb: q } of bs) if (hit(q, cx, cz, m)) { ctx.beginPath(); b.pts.forEach(([x, z], i) => (i ? ctx.lineTo(x, z) : ctx.moveTo(x, z))); ctx.closePath(); ctx.fill(); ctx.stroke(); }
      if (routePts?.length) { ctx.strokeStyle = '#18b89b'; ctx.lineWidth = 3.2; ctx.beginPath(); routePts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.z) : ctx.moveTo(p.x, p.z))); ctx.stroke(); }
      ctx.fillStyle = '#2563eb'; for (const s of stops) if (hit([s.x, s.x, s.z, s.z], cx, cz, m)) { ctx.beginPath(); ctx.arc(s.x, s.z, 3, 0, 7); ctx.fill(); }
      ctx.restore();
      ctx.fillStyle = '#e11d48'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(S / 2, S / 2 - 11); ctx.lineTo(S / 2 + 8, S / 2 + 9); ctx.lineTo(S / 2, S / 2 + 4); ctx.lineTo(S / 2 - 8, S / 2 + 9); ctx.closePath(); ctx.fill(); ctx.stroke();
    },
  };
}
