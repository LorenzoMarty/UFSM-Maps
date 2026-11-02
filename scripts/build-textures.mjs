// Offline texture build (Phase 2): CC0 ambientCG sets (.tex/<id>/*.jpg) -> KTX2/Basis in public/tex.
//   <name>_a.ktx2 : RGB = albedo (AO baked in), A = roughness           (ETC1S, sRGB, mipmaps)
//   <name>_n.ktx2 : tangent-space normal (OpenGL), no sRGB              (UASTC, mipmaps)
// Run:  node scripts/build-textures.mjs [name ...]   (sources are downloaded separately from https://ambientcg.com, license CC0)
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import jpeg from 'jpeg-js';
import { encodeToKTX2 } from 'ktx2-encoder';

const SETS = { // name: [ambientCG id, albedo size, normal size]
  asphalt: ['Asphalt031', 2048, 1024], grass: ['Grass004', 2048, 1024], soil: ['Ground037', 1024, 1024], gravel: ['Gravel023', 1024, 1024], rock: ['Rock030', 1024, 1024],
  forest: ['Ground054', 1024, 1024], paving: ['PavingStones070', 1024, 1024], concrete: ['Concrete034', 1024, 1024], brick: ['Bricks059', 1024, 1024],
};
const only = process.argv.slice(2);
mkdirSync('public/tex', { recursive: true });
const load = (id, kind) => { const f = `.tex/${id}/${id}_2K-JPG_${kind}.jpg`; return existsSync(f) ? jpeg.decode(readFileSync(f), { useTArray: true, formatAsRGBA: true }) : null; };
const down = (img, size) => { // box filter down to size x size
  if (img.width === size) return img; const k = img.width / size, out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) for (let c = 0; c < 4; c++) { let s = 0; for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) s += img.data[(((y * k + j) * img.width) + (x * k + i)) * 4 + c]; out[(y * size + x) * 4 + c] = s / (k * k); }
  return { width: size, height: size, data: out };
};
for (const [name, [id, sa, sn]] of Object.entries(SETS)) {
  if (only.length && !only.includes(name)) continue;
  const t0 = Date.now(), col = down(load(id, 'Color'), sa), rough = down(load(id, 'Roughness'), sa), ao = load(id, 'AmbientOcclusion') && down(load(id, 'AmbientOcclusion'), sa);
  const a = new Uint8Array(sa * sa * 4);
  for (let i = 0; i < sa * sa; i++) { const o = ao ? 0.35 + 0.65 * (ao.data[i * 4] / 255) : 1; a[i * 4] = col.data[i * 4] * o; a[i * 4 + 1] = col.data[i * 4 + 1] * o; a[i * 4 + 2] = col.data[i * 4 + 2] * o; a[i * 4 + 3] = rough.data[i * 4]; }
  const dec = (img) => async () => ({ width: img.width, height: img.height, data: img.data });
  const ka = await encodeToKTX2(new Uint8Array(1), { isUASTC: false, generateMipmap: true, isSetKTX2SRGBTransferFunc: true, qualityLevel: 150, imageDecoder: dec({ width: sa, height: sa, data: a }) });
  writeFileSync(`public/tex/${name}_a.ktx2`, ka);
  const nrm = down(load(id, 'NormalGL'), sn);
  const kn = await encodeToKTX2(new Uint8Array(1), { isUASTC: true, isNormalMap: true, generateMipmap: true, isSetKTX2SRGBTransferFunc: false, needSupercompression: true, imageDecoder: dec(nrm) });
  writeFileSync(`public/tex/${name}_n.ktx2`, kn);
  console.log(name, `albedo ${sa}px ${(ka.length / 1024) | 0} KB, normal ${sn}px ${(kn.length / 1024) | 0} KB`, ((Date.now() - t0) / 1000).toFixed(0) + 's');
}
