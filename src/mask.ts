import * as THREE from 'three';
import canon from './data/canonical.json';

/** Shared face helpers. The mask itself is in doomMask.ts. */

// MediaPipe landmark index rings around each eye opening.
export const EYE_R = [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246];
export const EYE_L = [263, 249, 390, 373, 374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466];

export function occluderMaterial() {
  return new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide });
}

/** Depth-only stand-in for the wearer's real face, just behind the skin: hides whatever is behind it. */
export function buildFaceOccluder() {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(canon.positions, 3));
  g.setIndex(canon.faces);
  g.computeVertexNormals();
  const p = g.getAttribute('position'), n = g.getAttribute('normal');
  const front = n.getZ(4) >= 0 ? 1 : -1; // nose tip normal faces forward
  for (let i = 0; i < p.count; i++) {
    p.setXYZ(i, p.getX(i) - 0.2 * front * n.getX(i), p.getY(i) - 0.2 * front * n.getY(i), p.getZ(i) - 0.2 * front * n.getZ(i));
  }
  const m = new THREE.Mesh(g, occluderMaterial());
  m.renderOrder = -1;
  return m;
}
