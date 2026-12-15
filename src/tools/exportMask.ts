// Dev-only page (npm run dev → /tools/export-mask.html): exports the procedural mask as a GLB
// to use as a starting point in Blender. Not part of the production build.
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { buildDoomMask, bakeNormalMap } from '../doomMask';
import { makeIronTextures } from '../textures';

const bake = Promise.resolve(bakeNormalMap());
const mask = { group: buildDoomMask(makeIronTextures(), bake) };
const out = document.getElementById('out')!;

async function exportGLB(): Promise<ArrayBuffer> {
  await bake;
  await new Promise(r => setTimeout(r, 0)); // let the normal map attach
  return (await new GLTFExporter().parseAsync(mask.group, { binary: true })) as ArrayBuffer;
}
(window as any).__exportBase64 = async () => {
  const bytes = new Uint8Array(await exportGLB());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const a = document.createElement('a');
a.textContent = 'Download doom_mask_starter.glb';
a.addEventListener('click', async () => {
  a.href = URL.createObjectURL(new Blob([await exportGLB()], { type: 'model/gltf-binary' }));
  a.download = 'doom_mask_starter.glb';
}, { once: true });
out.replaceChildren(a);
