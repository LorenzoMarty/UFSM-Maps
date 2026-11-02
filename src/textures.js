import * as THREE from 'three';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { renderer } from './core.js';

// PBR texture sets baked offline by scripts/build-textures.mjs (CC0, ambientCG) into KTX2/Basis (GPU-compressed, mipmapped).
//   a: RGB albedo (AO baked in), A roughness   n: tangent-space normal (OpenGL)
const NAMES = ['asphalt', 'grass', 'soil', 'gravel', 'rock', 'forest', 'paving', 'concrete', 'brick'];
const loader = new KTX2Loader().setTranscoderPath('/basis/').detectSupport(renderer);
const prep = (t) => { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; return t; };
export const TEX = {};
await Promise.all(NAMES.map(async (n) => { const [a, nm] = await Promise.all([loader.loadAsync(`/tex/${n}_a.ktx2`), loader.loadAsync(`/tex/${n}_n.ktx2`)]); TEX[n] = { a: prep(a), n: prep(nm) }; }));
export const setAnisotropy = (level) => { for (const s of Object.values(TEX)) { s.a.anisotropy = s.n.anisotropy = level; } };
