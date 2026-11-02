// Lists named buildings with the height currently used and where it came from -> heights.csv (fill in `andares`, then copy into src/overrides.json).
import { writeFileSync } from 'node:fs';
import { buildings } from '../src/data.js';
const rows = buildings.filter((b) => b.name).sort((a, b) => (Number(a.ref) || 1e9) - (Number(b.ref) || 1e9) || a.name.localeCompare(b.name))
  .map((b) => [b.ref ?? '', JSON.stringify(b.name), b.id, b.levels ?? '', b.h.toFixed(1), b.hSource, ''].join(','));
writeFileSync('heights.csv', ['predio_ref,nome,osm_id,andares_osm,altura_usada_m,origem,andares_corretos', ...rows].join('\n'));
const c = {}; for (const b of buildings) c[b.hSource] = (c[b.hSource] ?? 0) + 1;
console.log(rows.length, 'named rows;', 'sources:', JSON.stringify(c));
