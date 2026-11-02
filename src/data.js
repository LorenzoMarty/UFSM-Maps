import campus from './campus.json' with { type: 'json' };
import overrides from './overrides.json' with { type: 'json' };

// Real OSM geometry (scripts/fetch-osm.mjs). Units: meters, x = east, z = south, origin = Reitoria.
const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
const area = (pts) => Math.abs(pts.reduce((s, p, i) => { const q = pts[(i + 1) % pts.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
const LEVEL_H = 3.4;

// Height priority: manual override > OSM height > OSM levels > estimate by type/footprint.
// The source is kept so the UI can say how trustworthy the number is.
const TYPE_H = { garage: 3, shed: 3, roof: 3.5, greenhouse: 4, house: 4, kindergarten: 4.5, school: 7, apartments: 9, warehouse: 7, gymnasium: 9, university: 10, stadium: 12, grandstand: 6, construction: 6, ruins: 3 };
function heightOf(b) {
  const ov = overrides.buildings[b.id] ?? overrides.buildings[b.name];
  if (ov?.height) return [ov.height, 'ajuste manual'];
  if (ov?.levels) return [ov.levels * LEVEL_H, 'ajuste manual'];
  if (b.height) return [b.height, 'OSM'];
  if (b.levels) return [b.levels * LEVEL_H, 'OSM'];
  if (TYPE_H[b.type]) return [TYPE_H[b.type], 'estimada'];
  const a = area(b.pts);
  return [a < 40 ? 3 : a < 200 ? 4.5 : a < 800 ? 7 : 10, 'estimada']; // campus blocks are mostly low-rise
}

export const arches = campus.buildings.filter((b) => b.artwork === 'arch').map((b) => ({ ...b, ...overrides.arches?.[b.id] }));
export const buildings = campus.buildings.filter((b) => !b.artwork).map((b) => {
  const [h, hSource] = heightOf(b);
  const ov = overrides.buildings[b.id] ?? overrides.buildings[b.name];
  return { ...b, h, hSource, shape: ov?.shape ?? null, domeH: ov?.dome ?? null, area: area(b.pts), x: mean(b.pts.map((p) => p[0])), z: mean(b.pts.map((p) => p[1])), color: 0x8fa3bd };
});
export const roads = campus.roads;
export const ROAD_W = { primary: 12, secondary: 10, tertiary: 8, unclassified: 6, residential: 6, living_street: 5, service: 4 }; // carriageway widths (m)
export const roadW = (r) => (r.lanes && ROAD_W[r.type] ? Math.min(16, Math.max(4, r.lanes * 3.2)) : ROAD_W[r.type] ?? (r.type === 'cycleway' ? 2 : r.type === 'steps' ? 1.2 : 1.6));
export const { areas, waters, trees, pois } = campus;
export const displayName = (b) => b.name ?? 'Edificação sem nome';

// Hand-mapped interiors, keyed by OSM building id. Layout is a placeholder until surveyed.
const names = [
  ['Lab. de Redes', 'Lab. de IA', 'Sala 102', 'Sala 103', 'Secretaria'],
  ['Auditório', 'Lab. de Robótica', 'Sala 201', 'Sala 202', 'Biblioteca Setorial'],
];
export const interiors = {
  w479170377: { // Centro de Tecnologia
    w: 50, d: 30, corridor: 3,
    rooms: names.flatMap((row, r) =>
      row.map((name, i) => ({ id: `ct-${r}${i}`, name, x: -20 + 10 * i, z: r === 0 ? -9 : 9, side: r === 0 ? -1 : 1 })),
    ),
  },
};
for (const b of buildings) b.interior = !!interiors[b.id];
