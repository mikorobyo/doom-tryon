import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

/**
 * Costume packs: artist-made GLB files in public/costumes/<pack>/.
 * Convention (see art/README.md): authored around MediaPipe's canonical face, 1 unit = 1 cm,
 * Y up, face looking toward +Z. Then the file drops in with no fitting code.
 * Missing files are fine: the app keeps its procedural placeholder for that part.
 */
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);

export async function loadCostumePart(pack: string, part: string): Promise<THREE.Object3D | null> {
  const url = new URL(`./costumes/${pack}/${part}.glb`, document.baseURI).href;
  try {
    const head = await fetch(url, { method: 'HEAD' });
    // Dev servers answer unknown paths with index.html, so check the type too.
    if (!head.ok || (head.headers.get('content-type') ?? '').includes('text/html')) return null;
    const gltf = await loader.loadAsync(url);
    gltf.scene.name = `${pack}:${part}`;
    return gltf.scene;
  } catch (e) {
    console.warn(`Costume part ${pack}/${part} failed to load, using placeholder`, e);
    return null;
  }
}
