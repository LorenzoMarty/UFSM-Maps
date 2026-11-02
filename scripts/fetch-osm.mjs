// Fetch UFSM campus (OSM relation 2429423) -> src/campus.json (local meters, origin = Reitoria).
// Contents: buildings, roads (+oneway/lanes/bridge/tunnel), green/water/parking areas, trees, streams.
import { writeFileSync } from 'node:fs';
const R = 1500; // crop radius (m) around Reitoria
const roadRe = '^(residential|service|tertiary|secondary|primary|unclassified|living_street|footway|pedestrian|path|cycleway|track|steps)$';
const areaRe = '^(grass|meadow|recreation_ground|forest|wood|scrub|grassland|water|wetland|park|pitch|garden|playground|farmland|sports_centre|stadium|track)$';
const q = `[out:json][timeout:120];rel(2429423);map_to_area->.a;
(way(area.a)[building];way(area.a)[highway~"${roadRe}"];way(area.a)[~"^(landuse|natural|leisure)$"~"${areaRe}"];
way(area.a)[amenity=parking];way(area.a)[waterway~"^(stream|river|drain|canal)$"];node(area.a)[natural=tree];node(area.a)[highway=bus_stop];node(area.a)[amenity=bench];node(area.a)[traffic_calming];way(area.a)[traffic_calming];node(area.a)[amenity=toilets];nwr(area.a)[amenity=toilets];);out geom tags;`;
let j;
for (const host of ['overpass-api.de', 'overpass.kumi.systems']) {
  try {
    const r = await fetch(`https://${host}/api/interpreter`, {
      method: 'POST', body: 'data=' + encodeURIComponent(q),
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'ufsm-maps/0.1 (lorenzodreis@gmail.com)', accept: 'application/json' },
    });
    if (r.ok) { j = await r.json(); break; }
    console.error(host, r.status);
  } catch (e) { console.error(host, e.message); }
}
if (!j) { process.exitCode = 1; throw new Error('fetch failed'); }

const geoms = j.elements.flatMap((e) => (e.geometry ?? (e.lat ? [{ lat: e.lat, lon: e.lon }] : [])));
const lat0 = geoms.reduce((s, p) => s + p.lat, 0) / geoms.length, lon0 = geoms.reduce((s, p) => s + p.lon, 0) / geoms.length;
const kx = 111320 * Math.cos((lat0 * Math.PI) / 180), kz = 110540;
const pt = (p) => [(p.lon - lon0) * kx, -(p.lat - lat0) * kz]; // x east, z south
const out = { buildings: [], roads: [], areas: [], waters: [], trees: [], pois: [] };
const cen = (pts) => [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];

const parsed = j.elements.map((e) => ({ e, t: e.tags ?? {}, pts: (e.geometry ?? []).map(pt) }));
const rei = parsed.find((p) => p.t.building && /reitoria/i.test(p.t.name ?? ''));
const [cx, cz] = cen(rei.pts);
out.origin = { lat: lat0 - cz / kz, lon: lon0 + cx / kx }; // lat/lon of local (0,0)
const sh = (p) => [+(p[0] - cx).toFixed(1), +(p[1] - cz).toFixed(1)];
const near = (pts) => pts.some((p) => Math.hypot(...p) < R);
const kindOf = (t) => {
  const v = t.landuse ?? t.natural ?? t.leisure;
  if (t.amenity === 'parking') return 'parking';
  if (/^(forest|wood|scrub)$/.test(v)) return 'forest';
  if (v === 'farmland') return 'farm';
  if (v === 'track') return 'track';
  if (/^(water|wetland)$/.test(v)) return 'water';
  if (/^(pitch|sports_centre|stadium|playground)$/.test(v)) return 'pitch';
  return 'grass';
};

for (const { e, t, pts: raw } of parsed) {
  if (e.type === 'node') {
    const p = sh(pt(e)); if (Math.hypot(...p) >= R) continue;
    if (t.natural === 'tree') out.trees.push(p); else out.pois.push({ kind: t.highway === 'bus_stop' ? 'bus' : t.traffic_calming ? 'bump' : t.amenity === 'toilets' ? 'wc' : 'bench', name: t.name ?? null, x: p[0], z: p[1] });
    continue;
  }
  const pts = raw.map(sh); if (pts.length < 2 || !near(pts)) continue;
  if ((t.traffic_calming || t.amenity === 'toilets') && !t.highway) { const c = cen(pts); if (!t.building) { out.pois.push({ kind: t.traffic_calming ? 'bump' : 'wc', name: t.name ?? null, x: c[0], z: c[1] }); continue; } if (t.amenity === 'toilets') out.pois.push({ kind: 'wc', name: t.name ?? null, x: c[0], z: c[1] }); }
  if (t.building) {
    if (pts.length < 4) continue;
    out.buildings.push({
      id: 'w' + e.id, name: t.name ?? t['name:pt'] ?? null, ref: t.ref ?? null, type: t.building, artwork: t.artwork_type ?? null,
      roof: t['roof:shape'] ?? null, roofH: parseFloat(t['roof:height']) || null, levels: parseFloat(t['building:levels']) || null, height: parseFloat(t.height) || null, pts: pts.slice(0, -1),
    });
  } else if (t.highway) {
    if (t.tunnel && t.tunnel !== 'no') continue; // underground: not drawn
    out.roads.push({
      type: t.highway, name: t.name ?? null, oneway: /^(yes|1|true)$/.test(t.oneway ?? '') || t.junction === 'roundabout',
      lanes: parseInt(t.lanes) || 0, crossing: t.footway === 'crossing' || t.highway === 'crossing', layer: parseInt(t.layer) || 0, bridge: !!t.bridge && t.bridge !== 'no', pts,
    });
  } else if (t.waterway) out.waters.push({ pts });
  else if (pts.length >= 4) out.areas.push({ kind: kindOf(t), leaf: t.leaf_type ?? null, pts: pts.slice(0, -1) });
}
out.buildings = out.buildings.filter((b) => Math.hypot(...cen(b.pts)) < R);
writeFileSync('src/campus.json', JSON.stringify(out));
const c = (k) => out.areas.filter((a) => a.kind === k).length;
console.log(out.buildings.length, 'buildings', out.roads.length, 'roads', out.areas.length, 'areas', `(farm ${c('farm')} track ${c('track')} forest ${c('forest')} grass ${c('grass')} water ${c('water')} pitch ${c('pitch')} parking ${c('parking')})`, out.waters.length, 'streams', out.trees.length, 'trees', out.pois.length, 'pois', out.buildings.filter((b) => b.roof).length, 'roof shapes', out.areas.filter((a) => a.leaf).length, 'leaf-typed', JSON.stringify(out.pois.reduce((m, p) => ((m[p.kind] = (m[p.kind] ?? 0) + 1), m), {})));
