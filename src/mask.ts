import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import canon from './data/canonical.json';

/**
 * Procedural iron mask built from MediaPipe's canonical face mesh.
 * Units are centimetres in the canonical face space, which is exactly the space the
 * face tracker's transformation matrix maps from, so the mask lines up automatically.
 *
 * This is a placeholder for an artist-made GLB authored around the same canonical face.
 */

// MediaPipe landmark index rings.
export const EYE_R = [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246];
export const EYE_L = [263, 249, 390, 373, 374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466];

const N = canon.positions.length / 3;
const canonPos = (): THREE.Vector3[] =>
  Array.from({ length: N }, (_, i) => new THREE.Vector3(canon.positions[i * 3], canon.positions[i * 3 + 1], canon.positions[i * 3 + 2]));

function triangles(): number[][] {
  const f: number[][] = [];
  for (let i = 0; i < canon.faces.length; i += 3) f.push([canon.faces[i], canon.faces[i + 1], canon.faces[i + 2]]);
  // Make winding counter-clockwise when seen from the front (+z): test with the nose tip region.
  const P = canonPos();
  const nz = f.reduce((s, [a, b, c]) => {
    const n = new THREE.Vector3().subVectors(P[b], P[a]).cross(new THREE.Vector3().subVectors(P[c], P[a]));
    return s + n.z;
  }, 0);
  return nz < 0 ? f.map(([a, b, c]) => [a, c, b]) : f;
}

function vertexNormals(P: THREE.Vector3[], F: number[][]) {
  const n = P.map(() => new THREE.Vector3());
  const e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
  for (const [a, b, c] of F) {
    e1.subVectors(P[b], P[a]); e2.subVectors(P[c], P[a]);
    const fn = e1.cross(e2); // area weighted
    n[a].add(fn); n[b].add(fn); n[c].add(fn);
  }
  return n.map(v => v.lengthSq() > 0 ? v.normalize() : v.set(0, 0, 1));
}

const smooth01 = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Shared surface helper: ray-cast onto the mask front from the camera side. */
class Surface {
  private mesh: THREE.Mesh;
  private ray = new THREE.Raycaster();
  constructor(geo: THREE.BufferGeometry) {
    this.mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    this.mesh.updateMatrixWorld();
  }
  at(x: number, y: number) {
    this.ray.set(new THREE.Vector3(x, y, 40), new THREE.Vector3(0, 0, -1));
    const hit = this.ray.intersectObject(this.mesh)[0];
    if (!hit) return null;
    const n = hit.face!.normal.clone();
    if (n.z < 0) n.negate();
    return { p: hit.point, n };
  }
}

/** A thin strip that follows the mask surface along a 2D path (in front view x,y). */
function ribbon(surf: Surface, path: [number, number][], width: number, lift: number, steps = 24) {
  const pts: { p: THREE.Vector3; n: THREE.Vector3 }[] = [];
  const curve = new THREE.SplineCurve(path.map(([x, y]) => new THREE.Vector2(x, y)));
  for (let i = 0; i <= steps; i++) {
    const v = curve.getPoint(i / steps);
    const s = surf.at(v.x, v.y);
    if (s) pts.push(s);
  }
  const pos: number[] = [], idx: number[] = [];
  pts.forEach((s, i) => {
    const prev = pts[Math.max(0, i - 1)].p, next = pts[Math.min(pts.length - 1, i + 1)].p;
    const t = new THREE.Vector3().subVectors(next, prev).normalize();
    const side = new THREE.Vector3().crossVectors(s.n, t).normalize().multiplyScalar(width / 2);
    const base = s.p.clone().addScaledVector(s.n, lift);
    pos.push(...base.clone().add(side).toArray(), ...base.clone().sub(side).toArray());
    if (i > 0) { const k = i * 2; idx.push(k - 2, k - 1, k, k - 1, k + 1, k); }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export interface MaskParts {
  group: THREE.Group;
  /** Depth-only stand-in for the real face (keeps hidden geometry hidden). */
  faceOccluder: THREE.Mesh;
}

export function buildMask(tex: { normal: THREE.Texture; rough: THREE.Texture; color: THREE.Texture }): MaskParts {
  const P = canonPos();
  const orig = P.map(p => p.clone());
  const allF = triangles();
  const eyeSet = new Set([...EYE_R, ...EYE_L]);
  const isEyeTri = (t: number[]) => t.every(i => eyeSet.has(i)) && (t.every(i => EYE_R.includes(i)) || t.every(i => EYE_L.includes(i)));
  const F = allF.filter(t => !isEyeTri(t));

  // Topology: neighbours and boundary edges.
  const nb = P.map(() => new Set<number>());
  const edgeCount = new Map<string, number>();
  const key = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`);
  for (const [a, b, c] of F) {
    nb[a].add(b).add(c); nb[b].add(a).add(c); nb[c].add(a).add(b);
    for (const [u, v] of [[a, b], [b, c], [c, a]]) edgeCount.set(key(u, v), (edgeCount.get(key(u, v)) ?? 0) + 1);
  }
  const boundary = new Set<number>();
  const bEdges: { a: number; b: number; c: number }[] = [];
  for (const [a, b, c] of F) for (const [u, v, w] of [[a, b, c], [b, c, a], [c, a, b]]) {
    if (edgeCount.get(key(u, v)) === 1) { boundary.add(u); boundary.add(v); bEdges.push({ a: u, b: v, c: w }); }
  }

  // --- Stylise: smooth soft tissue away so it reads as forged metal, not a skin cast. ---
  const w = P.map((p, i) => {
    if (eyeSet.has(i)) return 0.08;
    if (boundary.has(i)) return 0;
    const mouth = Math.abs(p.x) < 3.4 && p.y > -6.6 && p.y < -2.3 && p.z > 2;
    if (mouth) return 1;
    const nose = Math.abs(p.x) < 1.7 && p.y > -2.4 && p.y < 4.6;
    if (nose) return 0.3;
    return 0.6;
  });
  const lap = (lambda: number, only?: (i: number) => boolean) => {
    const next = P.map((p, i) => {
      if (only && !only(i)) return p.clone();
      const avg = new THREE.Vector3();
      nb[i].forEach(j => avg.add(P[j]));
      avg.divideScalar(Math.max(1, nb[i].size));
      return p.clone().addScaledVector(avg.sub(p), lambda * w[i]);
    });
    next.forEach((v, i) => P[i].copy(v));
  };
  for (let k = 0; k < 12; k++) { lap(0.6); lap(-0.63); } // Taubin: smooths without shrinking
  for (let k = 0; k < 18; k++) lap(0.75, i => w[i] === 1); // flatten the lips into a plate

  // Offsets use heavily smoothed normals: eyelid normals tilt toward each other and would
  // close the eye holes if we pushed along them.
  const smoothN = (pts: THREE.Vector3[], faces: number[][]) => {
    let n = vertexNormals(pts, faces);
    for (let k = 0; k < 6; k++) {
      n = n.map((v, i) => {
        const a = v.clone();
        nb[i].forEach(j => a.add(n[j]));
        return a.normalize();
      });
    }
    // Around the eyes, push straight forward.
    return n.map((v, i) => (eyeSet.has(i) ? v.set(v.x * 0.3, v.y * 0.3, 1).normalize() : v));
  };

  // Tame the nose into a narrower, forged ridge.
  P.forEach(p => {
    const g = Math.exp(-((p.x / 1.6) ** 2) - (((p.y + 0.6) / 1.7) ** 2));
    p.z -= 0.75 * g;
    p.x *= 1 - 0.3 * g;
  });

  // Heavy, scowling brow ridge (lower at the centre, like Doom's), pushed straight forward.
  P.forEach((p, i) => {
    if (p.z < 1.5 || eyeSet.has(i)) return;
    const ax = Math.abs(p.x);
    const browY = 3.45 + 0.35 * Math.min(1, Math.max(0, (ax - 0.8) / 4.2));
    const above = p.y > browY - 0.5 ? 1 : Math.exp(-(((p.y - browY + 0.5) / 0.35) ** 2));
    const bump = 0.6 * Math.exp(-(((p.y - browY) / 0.9) ** 2)) * above * smooth01(0.4, 1.3, ax) * (1 - smooth01(5.2, 6.6, ax));
    // A flat, squared cheek plane under the eyes.
    const cheek = 0.22 * Math.exp(-(((p.y + 1.4) / 1.5) ** 2)) * smooth01(1.8, 3.0, ax) * (1 - smooth01(5.0, 6.5, ax));
    p.z += bump + cheek;
  });

  // Open the eye holes into wider, angular slots (the wearer's eyes show through).
  for (const ring of [EYE_R, EYE_L]) {
    const c = ring.reduce((a, i) => a.add(P[i]), new THREE.Vector3()).divideScalar(ring.length);
    for (const i of ring) { P[i].x = c.x + (P[i].x - c.x) * 1.08; P[i].y = c.y + (P[i].y - c.y) * 1.45; }
  }

  // Never let smoothing sink the plate into the real face (lips, nose sides would poke through).
  const origN = smoothN(orig, allF);
  P.forEach((p, i) => {
    const d = new THREE.Vector3().subVectors(p, orig[i]).dot(origN[i]);
    if (d < 0.15) p.addScaledVector(origN[i], 0.15 - d);
  });

  // Mouth: replace the lip shape with a flat forged plate that sits just in front of the lips.
  const MC = new THREE.Vector2(0, -4.5), MR = new THREE.Vector2(3.7, 2.1), K = 0.085;
  const mouthW = (p: THREE.Vector3) => {
    const d = Math.hypot((p.x - MC.x) / MR.x, (p.y - MC.y) / MR.y);
    return p.z > 2 ? 1 - smooth01(0.8, 1.25, d) : 0;
  };
  let zc = -Infinity;
  orig.forEach(o => { if (mouthW(o) > 0.5) zc = Math.max(zc, o.z + K * o.x * o.x - 0.012 * (o.y - MC.y) ** 2 * 0); });
  P.forEach(p => {
    const m = mouthW(p);
    if (m > 0) p.z += (Math.max(p.z, zc + 0.2 - K * p.x * p.x) - p.z) * m;
  });

  // Lift off the skin and give the plate real thickness.
  const n0 = smoothN(P, F);
  const OFFSET = 0.45, THICK = 0.32;
  P.forEach((p, i) => p.addScaledVector(n0[i], OFFSET));
  const nf = vertexNormals(P, F);

  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  const push = (v: THREE.Vector3, u = 0, t = 0) => { pos.push(v.x, v.y, v.z); uv.push(u, t); return pos.length / 3 - 1; };
  const front = P.map((p, i) => push(p, canon.uvs[i * 2], canon.uvs[i * 2 + 1]));
  const back = P.map((p, i) => push(p.clone().addScaledVector(nf[i], -THICK), canon.uvs[i * 2], canon.uvs[i * 2 + 1]));
  for (const [a, b, c] of F) { idx.push(front[a], front[b], front[c]); idx.push(back[a], back[c], back[b]); }
  // Side walls on every open edge (outer rim and the eye holes).
  for (const { a, b, c } of bEdges) {
    const fa = P[a], fb = P[b];
    const ba = fa.clone().addScaledVector(nf[a], -THICK), bb = fb.clone().addScaledVector(nf[b], -THICK);
    const i0 = push(fa, 0, 0), i1 = push(fb, 1, 0), i2 = push(bb, 1, 1), i3 = push(ba, 0, 1);
    const wn = new THREE.Vector3().subVectors(fb, fa).cross(new THREE.Vector3().subVectors(ba, fa));
    const out = new THREE.Vector3().addVectors(fa, fb).multiplyScalar(0.5).sub(P[c]);
    if (wn.dot(out) >= 0) idx.push(i0, i1, i2, i0, i2, i3); else idx.push(i0, i2, i1, i0, i3, i2);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();

  const iron = new THREE.MeshStandardMaterial({
    name: 'iron',
    color: 0x9ca2a7, metalness: 1, roughness: 1,
    map: tex.color, roughnessMap: tex.rough, normalMap: tex.normal, normalScale: new THREE.Vector2(0.22, 0.22),
  });
  const group = new THREE.Group();
  group.name = 'mask';
  const plate = new THREE.Mesh(geo, iron);
  plate.name = 'MaskPlate';
  group.add(plate);

  // --- Surface details placed by ray-casting onto the finished plate. ---
  const frontGeo = new THREE.BufferGeometry();
  frontGeo.setAttribute('position', new THREE.Float32BufferAttribute(P.flatMap(p => p.toArray()), 3));
  frontGeo.setIndex(F.flat());
  const surf = new Surface(frontGeo);

  const slotMat = new THREE.MeshStandardMaterial({ name: 'slot', color: 0x050505, roughness: 0.95, metalness: 0 });
  const seamMat = new THREE.MeshStandardMaterial({ name: 'seam', color: 0x1a1c1d, roughness: 0.7, metalness: 0.6 });
  const named = (m: THREE.Mesh, n: string) => { m.name = n; return m; };
  // Mouth grille: stacked horizontal slots.
  const slots: [number, number][] = [[-3.55, 3.3], [-4.0, 3.9], [-4.45, 4.1], [-4.9, 3.9], [-5.35, 3.3]];
  group.add(named(new THREE.Mesh(mergeGeometries(slots.map(([y, wdt]) =>
    ribbon(surf, [[-wdt / 2, y], [0, y - 0.04], [wdt / 2, y]], 0.17, 0.015, 18))), slotMat), 'MouthGrille'));
  // Plate seams down each cheek, and across the brow line.
  group.add(named(new THREE.Mesh(mergeGeometries([
    ...[-1, 1].map(s => ribbon(surf, [[s * 4.75, 1.4], [s * 4.9, -1.5], [s * 4.75, -4.5], [s * 4.2, -7.3]], 0.07, 0.02)),
    ribbon(surf, [[-5.6, 5.2], [-2.5, 5.55], [0, 5.65], [2.5, 5.55], [5.6, 5.2]], 0.07, 0.02),
  ]), seamMat), 'Seams'));

  // Rivets: domed heads beside the seams and along the brow band.
  const rivetSpots: [number, number][] = [];
  for (const s of [-1, 1]) {
    for (const y of [0.8, -1.2, -3.2, -5.2]) rivetSpots.push([s * 5.45, y]);
    rivetSpots.push([s * 4.9, -7.0], [s * 4.3, 6.2], [s * 2.2, 6.55]);
  }
  const rivetGeo = new THREE.SphereGeometry(0.2, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2).scale(1, 1, 0.75);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), Z = new THREE.Vector3(0, 0, 1);
  const heads: THREE.BufferGeometry[] = [];
  for (const [x, y] of rivetSpots) {
    const s = surf.at(x, y);
    if (!s) continue;
    q.setFromUnitVectors(Z, s.n);
    heads.push(rivetGeo.clone().applyMatrix4(m.compose(s.p.clone().addScaledVector(s.n, -0.03), q, new THREE.Vector3(1, 1, 1))));
  }
  const rivets = named(new THREE.Mesh(mergeGeometries(heads), iron), 'Rivets');
  group.add(rivets);

  // Depth-only real-face stand-in, pushed slightly behind the skin surface.
  const on = vertexNormals(orig, allF);
  const occGeo = new THREE.BufferGeometry();
  occGeo.setAttribute('position', new THREE.Float32BufferAttribute(orig.flatMap((p, i) => p.clone().addScaledVector(on[i], -0.2).toArray()), 3));
  occGeo.setIndex(allF.flat());
  const faceOccluder = new THREE.Mesh(occGeo, occluderMaterial());
  faceOccluder.renderOrder = -1;

  return { group, faceOccluder };
}

export function occluderMaterial() {
  return new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide });
}
