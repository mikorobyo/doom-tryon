// Checks a costume GLB against the phone budget: npm run check:glb <file.glb>
import fs from 'fs';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';

const BUDGET = { mask: { tris: 25000, mb: 2.5 }, hood: { tris: 12000, mb: 2 }, shoulders: { tris: 18000, mb: 3 } };
const file = process.argv[2];
if (!file) { console.error('usage: npm run check:glb <file.glb>'); process.exit(2); }
const part = Object.keys(BUDGET).find(k => file.toLowerCase().includes(k)) ?? 'mask';

await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(file);
const root = doc.getRoot();
let tris = 0;
for (const mesh of root.listMeshes()) for (const prim of mesh.listPrimitives()) {
  const idx = prim.getIndices();
  tris += (idx ? idx.getCount() : prim.getAttribute('POSITION').getCount()) / 3;
}
const mb = fs.statSync(file).size / 1e6;
const tex = root.listTextures().map(t => {
  const s = t.getSize();
  return `${t.getName() || '(unnamed)'} ${s ? s.join('×') : '?'} ${t.getMimeType()}`;
});
const b = BUDGET[part];
const ok = (v, max) => (v <= max ? 'ok  ' : 'OVER');
console.log(`${file} (budget: ${part})`);
console.log(`  ${ok(tris, b.tris)} triangles ${tris.toLocaleString()} / ${b.tris.toLocaleString()}`);
console.log(`  ${ok(mb, b.mb)} file size ${mb.toFixed(2)} MB / ${b.mb} MB`);
console.log(`       meshes ${root.listMeshes().length}, materials ${root.listMaterials().map(m => m.getName()).join(', ')}`);
for (const t of tex) console.log(`       texture ${t}${/ (\d+)×/.exec(t) && +/ (\d+)×/.exec(t)[1] > 2048 ? '  (too large for phones: keep ≤ 2048)' : ''}`);
if (tris > b.tris || mb > b.mb) {
  console.log('\nTo shrink it:  npx @gltf-transform/cli optimize in.glb out.glb --compress meshopt --texture-compress webp --texture-size 1024');
  process.exit(1);
}
