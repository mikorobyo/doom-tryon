import * as THREE from 'three';
import { occluderMaterial } from './mask';

/**
 * Placeholder hood + short mantle, in canonical head space (cm).
 * Built as an ellipsoid whose "pole" points forward, with the face opening cut around it.
 * Lower vertices are blended toward a body transform (head position, damped rotation)
 * so the drape does not swing rigidly with the head, and ClothSway adds spring-driven
 * secondary motion (lag, swing, settle) on top.
 */

const C = new THREE.Vector3(0, 2.6, -4.6);
const R = new THREE.Vector3(10.6, 14.6, 13.6);
const DRAPE_Y = -6;
const deg = Math.PI / 180;
const smooth01 = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Opening angle measured from the forward axis, per direction around the face. */
function openAngle(phi: number) {
  const s = Math.sin(phi);
  return s >= 0 ? (50 - 30 * Math.pow(s, 1.2)) * deg : (50 + 62 * Math.pow(-s, 1.6)) * deg;
}

function surfacePoint(phi: number, u: number, out: THREE.Vector3) {
  const t0 = openAngle(phi);
  const th = t0 + u * (Math.PI - t0);
  // Soft folds: gathered near the face opening, long vertical folds in the drape.
  const lower = Math.max(0, -Math.sin(th) * Math.sin(phi));
  const fold = 1 + 0.025 * Math.sin(phi * 11 + u * 3) * (1 - u) + 0.05 * lower * lower * Math.sin(phi * 14 + 1.3);
  out.set(Math.sin(th) * Math.cos(phi) * R.x * fold, Math.sin(th) * Math.sin(phi) * R.y, Math.cos(th) * R.z * fold).add(C);
  // Drape: stretch the lower part down toward the shoulders and flare it out.
  if (out.y < DRAPE_Y) {
    const t = DRAPE_Y - out.y;
    // Ends at the neck: the cowl (armor.ts) rolls over the hem.
    const flare = 1 + t * 0.07;
    out.y = DRAPE_Y - t * 1.9;
    out.x *= flare;
    out.z = C.z + (out.z - C.z) * flare;
  }
  return out;
}

const SWAY_N = 8;
export interface BodyBlend { uBodyRel: { value: THREE.Matrix4 }; uSway: { value: THREE.Vector3[] } }

/** Injects the head/body blend and the cloth sway into a built-in three.js material. */
function withBodyBlend<T extends THREE.Material>(mat: T, blend: BodyBlend): T {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uBodyRel = blend.uBodyRel;
    sh.uniforms.uSway = blend.uSway;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
uniform mat4 uBodyRel;
uniform vec3 uSway[${SWAY_N}];
attribute float aBody;
attribute vec2 aSway; // x: position around the hood (0..1), y: how much it swings`)
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nobjectNormal = normalize(mix(objectNormal, mat3(uBodyRel) * objectNormal, aBody));')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
transformed = mix(transformed, (uBodyRel * vec4(transformed, 1.0)).xyz, aBody);
float sf = aSway.x * ${SWAY_N}.0;
int s0 = int(floor(sf)) % ${SWAY_N};
transformed += mix(uSway[s0], uSway[(s0 + 1) % ${SWAY_N}], fract(sf)) * aSway.y;`);
  };
  return mat;
}

const swayWeight = (y: number) => smooth01(DRAPE_Y + 2, DRAPE_Y - 16, y);
const swayPhi = (x: number, y: number) => {
  const a = Math.atan2((y - C.y) / R.y, x / R.x) / (Math.PI * 2);
  return a < 0 ? a + 1 : a;
};

/**
 * Secondary motion: one damped spring per column of the drape. Each spring chases where its
 * patch of cloth would hang (rigidly attached), lagging, overshooting a little and settling.
 */
export class ClothSway {
  private anchors: { p: THREE.Vector3; body: number }[] = [];
  private pos: THREE.Vector3[] = [];
  private vel: THREE.Vector3[] = [];
  private init = false;
  private tmpA = new THREE.Vector3(); private tmpB = new THREE.Vector3(); private rest = new THREE.Vector3();
  private inv = new THREE.Matrix3();
  stiffness = 45;      // ~1 Hz swing
  damping = 4.0;       // damping ratio ≈ 0.3
  maxOffset = 3.0;     // cm

  constructor(private uniform: { value: THREE.Vector3[] }) {
    for (let k = 0; k < SWAY_N; k++) {
      // Lowest point of this column of the hood = where the cloth swings most.
      const phi = (k / SWAY_N) * Math.PI * 2;
      let best = new THREE.Vector3(0, 1e9, 0);
      for (let u = 0; u <= 1; u += 0.02) { const q = surfacePoint(phi, u, new THREE.Vector3()); if (q.y < best.y) best = q; }
      this.anchors.push({ p: best, body: smooth01(DRAPE_Y + 1, DRAPE_Y - 14, best.y) });
      this.pos.push(new THREE.Vector3()); this.vel.push(new THREE.Vector3());
    }
  }

  reset() { this.init = false; this.uniform.value.forEach(v => v.set(0, 0, 0)); }

  /** head, body: the world matrices of the head and the neck-pinned body. */
  step(head: THREE.Matrix4, body: THREE.Matrix4, dt: number) {
    this.inv.setFromMatrix4(head).invert();
    const scale = new THREE.Vector3().setFromMatrixScale(head).x;
    const n = Math.max(1, Math.ceil(dt / (1 / 120))), h = dt / n;
    this.anchors.forEach((a, k) => {
      this.rest.copy(this.tmpA.copy(a.p).applyMatrix4(head)).lerp(this.tmpB.copy(a.p).applyMatrix4(body), a.body);
      const p = this.pos[k], v = this.vel[k];
      if (!this.init) { p.copy(this.rest); v.set(0, 0, 0); }
      for (let s = 0; s < n; s++) {
        const ax = this.stiffness * (this.rest.x - p.x) - this.damping * v.x;
        const ay = this.stiffness * (this.rest.y - p.y) - this.damping * v.y;
        const az = this.stiffness * (this.rest.z - p.z) - this.damping * v.z;
        v.x += ax * h; v.y += ay * h; v.z += az * h;
        p.addScaledVector(v, h);
      }
      // World offset → head-local, limited, and never swung into the wearer's neck.
      const off = this.tmpA.subVectors(p, this.rest);
      const max = this.maxOffset * scale;
      if (off.length() > max) { off.setLength(max); p.copy(this.rest).add(off); }
      const local = off.applyMatrix3(this.inv);
      const radial = this.tmpB.set(a.p.x, 0, a.p.z + 4.5).normalize();
      const inward = local.dot(radial);
      if (inward < 0) local.addScaledVector(radial, -inward * 0.85);
      this.uniform.value[k].copy(local);
    });
    this.init = true;
  }
}

export function buildHood(weave: THREE.Texture) {
  const blend: BodyBlend = {
    uBodyRel: { value: new THREE.Matrix4() },
    uSway: { value: Array.from({ length: SWAY_N }, () => new THREE.Vector3()) },
  };
  const SEG = 72, RINGS = 30;
  const pos: number[] = [], uv: number[] = [], body: number[] = [], sway: number[] = [], idx: number[] = [];
  const p = new THREE.Vector3();
  for (let j = 0; j <= RINGS; j++) {
    const u = j / RINGS;
    for (let i = 0; i <= SEG; i++) {
      const phi = (i / SEG) * Math.PI * 2;
      surfacePoint(phi, u, p);
      pos.push(p.x, p.y, p.z);
      uv.push((i / SEG) * 10, u * 7);
      body.push(smooth01(DRAPE_Y + 1, DRAPE_Y - 14, p.y));
      sway.push(i / SEG, swayWeight(p.y));
    }
  }
  const row = SEG + 1;
  for (let j = 0; j < RINGS; j++) for (let i = 0; i < SEG; i++) {
    const a = j * row + i, b = a + 1, c = a + row, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('aBody', new THREE.Float32BufferAttribute(body, 1));
  geo.setAttribute('aSway', new THREE.Float32BufferAttribute(sway, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  // Make sure normals point outward (away from the head centre).
  const n = geo.getAttribute('normal');
  const probe = row * Math.floor(RINGS / 2) + Math.floor(SEG / 4); // a vertex on top of the head
  const out = new THREE.Vector3().fromBufferAttribute(geo.getAttribute('position'), probe).sub(C);
  if (new THREE.Vector3().fromBufferAttribute(n, probe).dot(out) < 0) {
    for (let k = 0; k < idx.length; k += 3) [idx[k + 1], idx[k + 2]] = [idx[k + 2], idx[k + 1]];
    geo.setIndex(idx);
    geo.computeVertexNormals();
  }

  const mats = clothMaterials(weave);
  const outer = withBodyBlend(mats.cloth, blend);
  const inner = withBodyBlend(mats.clothInner, blend);

  const group = new THREE.Group();
  group.name = 'hood';
  group.add(new THREE.Mesh(geo, outer), new THREE.Mesh(geo, inner));

  // Rolled hem around the face opening gives the cloth visible thickness.
  const rim: THREE.Vector3[] = [];
  for (let i = 0; i < SEG; i++) rim.push(surfacePoint((i / SEG) * Math.PI * 2, 0.0, new THREE.Vector3()));
  const rimGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(rim, true), 160, 0.55, 8, true);
  const rp = rimGeo.getAttribute('position');
  rimGeo.setAttribute('aBody', new THREE.Float32BufferAttribute(
    Array.from({ length: rp.count }, (_, k) => smooth01(DRAPE_Y + 1, DRAPE_Y - 14, rp.getY(k))), 1));
  rimGeo.setAttribute('aSway', new THREE.Float32BufferAttribute(
    Array.from({ length: rp.count }, (_, k) => [swayPhi(rp.getX(k), rp.getY(k)), swayWeight(rp.getY(k))]).flat(), 2));
  group.add(new THREE.Mesh(rimGeo, outer));

  return { group, blend, sway: new ClothSway(blend.uSway) };
}

/** Doom's heavy green wool: outside (with sheen) and the darker inside. Fresh instances each call. */
export function clothMaterials(weave: THREE.Texture) {
  return {
    cloth: new THREE.MeshPhysicalMaterial({
      name: 'wool', color: 0x163413, roughness: 0.9, metalness: 0,
      sheen: 1, sheenColor: new THREE.Color(0x4f7a42), sheenRoughness: 0.55,
      normalMap: weave, normalScale: new THREE.Vector2(0.5, 0.5),
    }),
    clothInner: new THREE.MeshStandardMaterial({
      name: 'wool_inner', color: 0x0c1a0a, roughness: 1, metalness: 0, side: THREE.BackSide,
      normalMap: weave, normalScale: new THREE.Vector2(0.4, 0.4),
    }),
  };
}

/** Depth-only head and neck stand-ins so hood parts behind the wearer stay hidden. */
export function buildHeadOccluders() {
  const head = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), occluderMaterial());
  // Kept behind the eye sockets (the face occluder covers the front of the face).
  head.scale.set(7.4, 10.4, 9.0);
  head.position.set(0, 1.6, -6.0);
  head.renderOrder = -1;
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(5.6, 6.5, 26, 24), occluderMaterial());
  neck.position.set(0, -19, -4.5);
  neck.renderOrder = -1;
  return { head, neck };
}
