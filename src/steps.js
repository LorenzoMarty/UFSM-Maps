// Turn-by-turn instructions from a node path (x east, z south: cross > 0 = right turn).
const KIND = { footway: ['calçada', 'f'], pedestrian: ['calçada', 'f'], cycleway: ['ciclovia', 'f'], steps: ['escada', 'f'], path: ['caminho', 'm'], track: ['caminho', 'm'] };
const noun = (e) => KIND[e?.type] ?? ['via', 'f'];
const via = (e) => (e?.name ? `pela ${e.name}` : `${noun(e)[1] === 'f' ? 'pela' : 'pelo'} ${noun(e)[0]}`);
const into = (e) => (e?.name ? `na ${e.name}` : `${noun(e)[1] === 'f' ? 'na' : 'no'} ${noun(e)[0]}`);

export function buildSteps(path, edgeInfo, destName) {
  if (!path || path.length < 2) return [];
  const groups = []; // consecutive edges on the same named road
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i], info = a.id != null && b.id != null ? edgeInfo(a.id, b.id) : null, len = Math.hypot(b.x - a.x, b.z - a.z);
    const g = groups.at(-1), key = info ? `${info.name ?? info.type}` : g?.key;
    if (g && (key === g.key || len < 3)) { g.len += len; g.end = i; } else groups.push({ key: key ?? '?', info: info ?? g?.info ?? null, len, start: i - 1, end: i });
  }
  const merged = []; // fold very short groups into the previous one
  for (const g of groups) { const p = merged.at(-1); if (p && g.len < 10 && g !== groups.at(-1)) { p.len += g.len; p.end = g.end; } else merged.push({ ...g }); }
  const steps = [];
  merged.forEach((g, k) => {
    const m = Math.max(5, Math.round(g.len / 5) * 5);
    if (k === 0) { steps.push({ text: `Siga ${via(g.info)} por ${m} m`, len: g.len }); return; }
    const a = path[g.start - 1] ?? path[g.start], b = path[g.start], c = path[g.start + 1];
    const v1 = [b.x - a.x, b.z - a.z], v2 = [c.x - b.x, c.z - b.z], ang = (Math.atan2(v1[0] * v2[1] - v1[1] * v2[0], v1[0] * v2[0] + v1[1] * v2[1]) * 180) / Math.PI;
    const turn = Math.abs(ang) < 25 ? 'Siga em frente' : Math.abs(ang) > 135 ? 'Faça o retorno' : `Vire ${Math.abs(ang) > 70 ? '' : 'levemente '}à ${ang > 0 ? 'direita' : 'esquerda'}`;
    steps.push({ text: Math.abs(ang) < 25 ? `Continue ${via(g.info)} por ${m} m` : `${turn} ${into(g.info)} e siga por ${m} m`, len: g.len });
  });
  steps.push({ text: destName ? `Chegue a ${destName}` : 'Você chegou ao destino', len: 0 });
  return steps;
}
