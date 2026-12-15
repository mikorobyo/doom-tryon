import * as THREE from 'three';
import canon from './data/canonical.json';
import { EYE_L, EYE_R } from './mask';

/**
 * Effects drawn on the wearer's real skin (the video), in canonical face space:
 *  - eye sockets: the brow and the hole rim shade the eyes seen through the mask
 *  - contact shadow: the mask's jaw edge darkens the neck below it
 *  - eye glow: optional green light inside the eye holes
 * These sit between the skin and the mask's back face, so the mask covers everything else.
 */

const N = canon.positions.length / 3;
const P = Array.from({ length: N }, (_, i) => new THREE.Vector3(canon.positions[i * 3], canon.positions[i * 3 + 1], canon.positions[i * 3 + 2]));
const tris: number[][] = [];
for (let i = 0; i < canon.faces.length; i += 3) tris.push([canon.faces[i], canon.faces[i + 1], canon.faces[i + 2]]);

const smooth01 = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function normals() {
  const n = P.map(() => new THREE.Vector3());
  const e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
  for (const [a, b, c] of tris) {
    e1.subVectors(P[b], P[a]); e2.subVectors(P[c], P[a]);
    const f = e1.cross(e2);
    n[a].add(f); n[b].add(f); n[c].add(f);
  }
  const front = n[4].z >= 0 ? 1 : -1; // nose tip normal must face forward
  return n.map(v => v.normalize().multiplyScalar(front));
}

/** Black with per-vertex alpha (multiplies the video toward black). */
function shadowMaterial(strength: { value: number }) {
  return new THREE.ShaderMaterial({
    uniforms: { uStrength: strength },
    vertexShader: `attribute float aA; varying float vA;
      void main(){ vA = aA; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }`,
    fragmentShader: `uniform float uStrength; varying float vA;
      void main(){ gl_FragColor = vec4(0., 0., 0., clamp(vA * uStrength, 0., 0.95)); }`,
    transparent: true, depthWrite: false, toneMapped: false,
  });
}

export function eyeCentre(ring: number[]) {
  return ring.reduce((a, i) => a.add(P[i]), new THREE.Vector3()).divideScalar(ring.length);
}

export function buildSkinEffects() {
  const n = normals();
  const strength = { value: 1 };
  const group = new THREE.Group();
  group.name = 'skin-effects';

  const sockets: THREE.BufferGeometry[] = [];
  // --- Eye sockets: a patch of the real face around each eye, darker toward the rim and brow. ---
  for (const ring of [EYE_R, EYE_L]) {
    const c = eyeCentre(ring);
    // Covers the whole tilted eye slot (x ≈ 1.3–5.1, y ≈ 1.7–4.2 cm).
    const e = (p: THREE.Vector3) => Math.hypot((p.x - c.x) / 1.6, (p.y - c.y - 0.35) / 1.0);
    const keep = tris.filter(t => t.some(i => e(P[i]) < 2.0));
    const used = [...new Set(keep.flat())];
    const remap = new Map(used.map((v, k) => [v, k]));
    const pos: number[] = [], a: number[] = [], uv: number[] = [];
    for (const i of used) {
      uv.push((P[i].x - c.x) / 3.4 + 0.5, (P[i].y - c.y) / 2.0 + 0.5);
      const p = P[i].clone().addScaledVector(n[i], 0.08);
      pos.push(p.x, p.y, p.z);
      // Dark voids like the reference: the eye stays faintly visible in the middle.
      const rim = smooth01(0.3, 1.0, e(P[i]));
      const brow = smooth01(c.y - 0.2, c.y + 0.8, P[i].y);
      a.push(Math.min(0.96, 0.7 + 0.26 * rim + 0.1 * brow));
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aA', new THREE.Float32BufferAttribute(a, 1));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(keep.flatMap(t => t.map(i => remap.get(i)!)));
    const m = new THREE.Mesh(g, shadowMaterial(strength));
    m.renderOrder = 1;
    group.add(m);
    sockets.push(g);
  }

  // --- Mouth: the grille slot reads as a dark gap, not lips. ---
  {
    const e = (p: THREE.Vector3) => Math.hypot(p.x / 2.9, (p.y + 4.25) / 0.9);
    const keep = tris.filter(t => t.every(i => e(P[i]) < 1.4));
    const used = [...new Set(keep.flat())];
    const remap = new Map(used.map((v, k) => [v, k]));
    const pos: number[] = [], a: number[] = [];
    for (const i of used) {
      const p = P[i].clone().addScaledVector(n[i], 0.08);
      pos.push(p.x, p.y, p.z);
      a.push(0.9);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aA', new THREE.Float32BufferAttribute(a, 1));
    g.setIndex(keep.flatMap(t => t.map(i => remap.get(i)!)));
    const m = new THREE.Mesh(g, shadowMaterial(strength));
    m.renderOrder = 1;
    group.add(m);
  }

  // --- Contact shadow under the jaw: a band from the mask's lower edge down onto the neck. ---
  const count = new Map<string, number>();
  const key = (u: number, v: number) => (u < v ? `${u},${v}` : `${v},${u}`);
  for (const [x, y, z] of tris) for (const [u, v] of [[x, y], [y, z], [z, x]]) count.set(key(u, v), (count.get(key(u, v)) ?? 0) + 1);
  const pos: number[] = [], a: number[] = [], idx: number[] = [];
  const drop = new THREE.Vector3(0, -2.2, -2.8);
  for (const [x, y, z] of tris) for (const [u, v] of [[x, y], [y, z], [z, x]]) {
    if (count.get(key(u, v)) !== 1) continue;
    const A = P[u], B = P[v];
    if (A.y > -3.5 || B.y > -3.5) continue; // only the jaw and chin are not covered by the hood
    const k = pos.length / 3;
    for (const [p, i] of [[A, u], [B, v]] as [THREE.Vector3, number][]) {
      const inner = p.clone().addScaledVector(n[i], 0.05);
      pos.push(inner.x, inner.y, inner.z);
      a.push(0.55 * smooth01(-3.5, -7, p.y));
    }
    for (const p of [A, B]) { const o = p.clone().add(drop); pos.push(o.x, o.y, o.z); a.push(0); }
    idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
  }
  const band = new THREE.BufferGeometry();
  band.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  band.setAttribute('aA', new THREE.Float32BufferAttribute(a, 1));
  band.setIndex(idx);
  const bandMat = shadowMaterial(strength);
  bandMat.side = THREE.DoubleSide;
  const bandMesh = new THREE.Mesh(band, bandMat);
  bandMesh.renderOrder = 1;
  group.add(bandMesh);

  // --- Eye glow: additive green light filling each eye hole. ---
  const glowStrength = { value: 0 };
  const time = { value: 0 };
  const glowMat = new THREE.ShaderMaterial({
    uniforms: { uS: glowStrength, uT: time, uC: { value: new THREE.Color(0x46ff6a) } },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }`,
    fragmentShader: `uniform float uS, uT; uniform vec3 uC; varying vec2 vUv;
      void main(){
        vec2 d = (vUv - .5) * vec2(2., 2.);
        float r = length(d);
        float core = exp(-r * r * 9.);
        float halo = exp(-r * r * 2.5) * .45;
        float pulse = .85 + .15 * sin(uT * 2.3);
        float a = (core + halo) * uS * pulse;
        gl_FragColor = vec4(mix(uC, vec3(1.), core * .5) * a, 1.);
      }`,
    // Adds light without covering what's behind (alpha untouched), also in the composited layer.
    transparent: true, depthWrite: false, toneMapped: false,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
  });
  const glow = new THREE.Group();
  glow.name = 'eye-glow';
  for (const g of sockets) {
    const q = new THREE.Mesh(g, glowMat);
    q.renderOrder = 2;
    glow.add(q);
  }
  group.add(glow);

  return {
    group,
    /** 0..1; also deepens the socket shadow so the glow reads. */
    setGlow(v: number) { glowStrength.value = v; strength.value = 1 + 0.35 * v; glow.visible = v > 0.001; },
    tick(t: number) { time.value = t; },
  };
}
