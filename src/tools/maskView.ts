// Dev-only mask viewer (npm run dev → /tools/mask-view.html): front, three-quarter and side views
// over the canonical face. ?face=0 hides the face, ?green=1 lights it like the reference photos.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { buildDoomMask, clearanceReport, bakeNormalMap } from '../doomMask';
import { makeIronTextures } from '../textures';
import canon from '../data/canonical.json';

const qs = new URLSearchParams(location.search);
const W = 1200, Hh = 560;
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(W, Hh);
renderer.setScissorTest(true);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x1b2a1b);
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
const key = new THREE.DirectionalLight(qs.get('green') ? 0x9dff7a : 0xffffff, 2.2);
key.position.set(-20, 30, 40);
scene.add(key, new THREE.HemisphereLight(0xffffff, 0x223322, 0.4));

if (qs.get('face') !== '0') {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(canon.positions, 3));
  g.setIndex(canon.faces);
  g.computeVertexNormals();
  scene.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0xc89878, roughness: 0.7, side: THREE.DoubleSide })));
}
const t0 = performance.now();
const mask = buildDoomMask(makeIronTextures(), Promise.resolve().then(() => { const d = bakeNormalMap(); console.log('clearance bake ms', (performance.now() - t0).toFixed(0)); return d; }));
scene.add(mask);
console.log('clearance', JSON.stringify(clearanceReport()));

const views: [number, number][] = [[0, 0], [38, 8], [82, 4]]; // yaw, pitch (degrees)
const target = new THREE.Vector3(0, -0.6, 1);
function draw() {
  views.forEach(([yaw, pitch], k) => {
    const cam = new THREE.PerspectiveCamera(24, (W / 3) / Hh, 1, 500);
    const r = 62, y = THREE.MathUtils.degToRad(yaw), p = THREE.MathUtils.degToRad(pitch);
    cam.position.set(target.x + r * Math.sin(y) * Math.cos(p), target.y + r * Math.sin(p), target.z + r * Math.cos(y) * Math.cos(p));
    cam.lookAt(target);
    renderer.setViewport((k * W) / 3, 0, W / 3, Hh);
    renderer.setScissor((k * W) / 3, 0, W / 3, Hh);
    renderer.render(scene, cam);
  });
}
// Draw once the baked normal map has been applied.
setTimeout(() => { draw(); (window as any).__ready = true; }, 300);
