import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import canon from './data/canonical.json';

/**
 * Hard-surface Doom mask, designed as a height field z = H(x, y) in the tracker's canonical
 * face space (cm, face looking toward +z). Each feature is a plane or a crease, so the
 * surface has flat facets meeting at sharp edges:
 *   brow band (riveted, scowling V), forehead V-crease, angular eye slots, faceted nose with
 *   nostrils, flat cheekbone plates, a protruding muzzle split from the cheeks by a diagonal
 *   crease, mouth slot with grille teeth, frown creases, squared chin, riveted side plates.
 * Wherever the design would come closer than CLEAR to the wearer's real face, it is pushed out.
 */

const CLEAR = 0.35;

// ---------- the wearer's face: max-depth envelope of the canonical mesh ----------
const FX0 = -8.4, FY0 = -10.8, FR = 0.1, FNX = 169, FNY = 205;
const FZ = new Float32Array(FNX * FNY).fill(-99);
{
  const P = canon.positions, F = canon.faces;
  for (let t = 0; t < F.length; t += 3) {
    const A = F[t] * 3, B = F[t + 1] * 3, C = F[t + 2] * 3;
    const ax = P[A], ay = P[A + 1], az = P[A + 2], bx = P[B], by = P[B + 1], bz = P[B + 2], cx = P[C], cy = P[C + 1], cz = P[C + 2];
    const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(det) < 1e-9) continue;
    const i0 = Math.max(0, Math.floor((Math.min(ax, bx, cx) - FX0) / FR)), i1 = Math.min(FNX - 1, Math.ceil((Math.max(ax, bx, cx) - FX0) / FR));
    const j0 = Math.max(0, Math.floor((Math.min(ay, by, cy) - FY0) / FR)), j1 = Math.min(FNY - 1, Math.ceil((Math.max(ay, by, cy) - FY0) / FR));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = FX0 + i * FR, y = FY0 + j * FR;
      const l1 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / det;
      const l2 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / det;
      const l3 = 1 - l1 - l2;
      if (l1 < -0.02 || l2 < -0.02 || l3 < -0.02) continue; // slight dilation: conservative
      const z = l1 * az + l2 * bz + l3 * cz;
      const k = j * FNX + i;
      if (z > FZ[k]) FZ[k] = z;
    }
  }
}
// Dilate by one cell (conservative), then sample bilinearly so the envelope is smooth, not blocky.
const FZD = new Float32Array(FNX * FNY).fill(-99);
for (let j = 1; j < FNY - 1; j++) for (let i = 1; i < FNX - 1; i++) {
  let m = -99;
  for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) m = Math.max(m, FZ[(j + dj) * FNX + i + di]);
  FZD[j * FNX + i] = m;
}
/** Depth of the wearer's real face (slightly dilated); -99 where there is no face. */
export function faceZ(x: number, y: number) {
  const fx = (x - FX0) / FR, fy = (y - FY0) / FR;
  const i = Math.floor(fx), j = Math.floor(fy);
  if (i < 0 || j < 0 || i >= FNX - 1 || j >= FNY - 1) return -99;
  const a = FZD[j * FNX + i], b = FZD[j * FNX + i + 1], c = FZD[(j + 1) * FNX + i], d = FZD[(j + 1) * FNX + i + 1];
  if (a < -90 || b < -90 || c < -90 || d < -90) return Math.max(a, b, c, d);
  const tx = fx - i, ty = fy - j;
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
}

// ---------- design ----------
export const Y_TOP = 8.7, Y_BOT = -9.9;
const lerp = (a: number, b: number, t: number) => a + (b - a) * Math.min(1, Math.max(0, t));
/** Half-width of the mask's front silhouette at height y. */
export function halfWidth(y: number) {
  if (y >= -4) return 7.62;
  if (y >= -6.5) return lerp(7.62, 6.6, (-4 - y) / 2.5);
  return lerp(6.6, 3.4, (-6.5 - y) / 3.4);
}
/** Lower edge of the brow band (= top edge of the eye slots): dips toward the centre, a scowl. */
export const browBottom = (a: number) => 2.5 + 0.34 * Math.min(a, 6.2);
const BROW_H = 1.3;

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax, dy = by - ay;
  const t = Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}
const groove = (d: number, w: number, depth: number) => (d < w ? depth * (1 - d / w) : 0);
/** 0→1 over a short bevel: steps become crisp machined edges instead of grid-aliased stairs. */
const bevel = (t: number, w = 0.2) => { const k = Math.min(1, Math.max(0, t / w + 0.5)); return k * k * (3 - 2 * k); };

const forehead = (a: number, y: number) => Math.min(6.05 - 0.18 * a, 7.15 - 0.55 * a, 10.6 - 1.25 * a) - 0.25 * (y - 5);
const cheek = (a: number, y: number) => 6.5 - 0.45 * a + 0.12 * y;
/** Rounded wrap toward the ears. */
const wrap = (a: number) => -1.9 + 4.6 * Math.sqrt(Math.max(0, 7.75 - a));
const crease = (y: number) => 2.5 - 0.24 * y; // muzzle / cheek split, for rivet placement

/** The designed surface, before clearance. a = |x|. */
export function designZ(a: number, y: number) { return design(a, y); }
function design(a: number, y: number) {
  const bb = browBottom(a), bt = bb + BROW_H;
  // Cheek below the brow, forehead above; the brow band is raised and overhangs the eyes.
  let z = lerp(cheek(a, y), forehead(a, y), bevel(y - bb));
  z += (0.32 + 0.32 * Math.min(1, Math.max(0, (bt - y) / BROW_H))) * bevel(y - bb) * bevel(bt - y);

  // Nose: two facets a side (flat top bevel, steep flanks), ridge rising to the tip, flat underside.
  if (y < bb + 0.3 && y > -2.4) {
    const ridge = 6.75 + 1.95 * Math.min(1, Math.max(0, (2.5 - y) / 3.65));
    let nose = Math.min(ridge - 0.5 * a, ridge + 1.0 - 1.8 * a);
    if (y < -1.15) nose = Math.min(nose, ridge - 2.4 * (-1.15 - y));
    z = Math.max(z, nose);
  }

  // Muzzle: a protruding front plate below the nose; its flanks meet the cheeks in a sharp diagonal.
  if (y < -1.3) {
    let m = Math.min(6.95 - 0.1 * a, 7.75 - 0.95 * a) + 0.06 * (y + 4);
    m -= 4 * Math.max(0, y + 1.6); // tuck under the nose
    m += 0.12 * bevel(-4.6 - y, 0.15) * bevel(y + 5.5) * bevel(2.6 - a); // lower-lip ledge
    z = Math.max(z, m);
  }

  // Squared chin: a steep underside bevel.
  if (y < -9.0) z -= 2.2 * (-9.0 - y);

  // Riveted side plates sit a step behind the face plate.
  z -= 0.14 * bevel(a - 5.35) * bevel(bt - y) * bevel(y + 7);
  z = Math.min(z, wrap(a));

  // Engraved lines.
  z -= groove(segDist(a, y, 0.12, 3.95, 1.05, 6.4), 0.24, 0.12);     // forehead V
  z -= groove(segDist(a, y, 0, 6.5, 0, 9), 0.22, 0.1);                // centre seam, upper forehead
  z -= groove(segDist(a, y, 2.35, -4.35, 3.15, -6.9), 0.26, 0.16);    // frown creases
  z -= groove(segDist(a, y, 0.55, -1.32, 1.05, -1.38), 0.22, 0.3);    // nostrils
  return z;
}

export function H(x: number, y: number) {
  const a = Math.abs(x);
  return Math.max(design(a, y), faceZ(x, y) + CLEAR);
}

// ---------- openings (in front view, right half; mirrored) ----------
// Tilted slots: both edges slant down toward the nose (the wearer's eye stays inside).
const eyeHole = (): [number, number][] => [
  [1.3, 1.72], [4.95, 2.3], [5.1, browBottom(5.1) - 0.06], [1.45, browBottom(1.45) - 0.06],
];
const mouthHole: [number, number][] = [[0, -3.96], [2.05, -4.0], [2.35, -4.24], [2.05, -4.56], [0, -4.54]];
const mirrored = (poly: [number, number][]) => poly.map(([x, y]) => [-x, y] as [number, number]).reverse();

// ---------- texture space: front projection ----------
const U0 = -8, U1 = 8, V0 = -10.5, V1 = 9.5;
const toU = (x: number) => (x - U0) / (U1 - U0), toV = (y: number) => (y - V0) / (V1 - V0);

/** Base colour + alpha (openings) in front projection. Grille teeth are left solid. */
function makeFaceMap(ironColor: HTMLCanvasElement | OffscreenCanvas | ImageBitmap | HTMLImageElement) {
  const S = 1024;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d')!;
  // Polished steel: the grime texture only as a faint wash.
  for (let y = 0; y < S; y += 256) for (let x = 0; x < S; x += 256) g.drawImage(ironColor as CanvasImageSource, x, y, 256, 256);
  g.fillStyle = 'rgba(226,230,233,0.8)';
  g.fillRect(0, 0, S, S);
  const px = (x: number) => toU(x) * S, py = (y: number) => (1 - toV(y)) * S;
  const path = (poly: [number, number][]) => {
    g.beginPath();
    poly.forEach(([x, y], i) => (i ? g.lineTo(px(x), py(y)) : g.moveTo(px(x), py(y))));
    g.closePath();
  };
  // Nostrils: dark recesses.
  g.fillStyle = '#0b0b0b';
  for (const s of [-1, 1]) { g.beginPath(); g.ellipse(px(s * 0.8), py(-1.36), 0.32 * S / 16, 0.07 * S / 20, 0, 0, Math.PI * 2); g.fill(); }
  // Cut the openings.
  g.globalCompositeOperation = 'destination-out';
  for (const poly of [eyeHole(), mirrored(eyeHole()), [...mouthHole, ...mirrored(mouthHole).slice(1, -1)]]) { path(poly); g.fill(); }
  // Grille teeth along the top and bottom of the mouth slot.
  g.globalCompositeOperation = 'source-over';
  g.fillStyle = '#8d9296';
  for (let i = -4; i <= 4; i++) {
    const x = i * 0.46;
    g.fillRect(px(x - 0.09), py(-3.95), (0.18 * S) / 16, (0.15 * S) / 20);
    g.fillRect(px(x - 0.09), py(-4.4), (0.18 * S) / 16, (0.16 * S) / 20);
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// ---------- geometry ----------
const NX = 97, NY = 123;

/** The plate as a grid over the front silhouette. Normals are the mesh's own (smooth); the crisp
 *  edges come from the baked normal map, so the grid never needs to line up with the creases. */
export function surfaceGeometry() {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let j = 0; j < NY; j++) {
    const y = Y_BOT + (j / (NY - 1)) * (Y_TOP - Y_BOT);
    const w = halfWidth(y);
    for (let i = 0; i < NX; i++) {
      const x = -w + (i / (NX - 1)) * 2 * w;
      pos.push(x, y, H(x, y)); uv.push(toU(x), toV(y));
    }
  }
  for (let j = 0; j < NY - 1; j++) for (let i = 0; i < NX - 1; i++) {
    const a = j * NX + i, b = a + 1, c = a + NX, d = c + 1;
    idx.push(a, b, d, a, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  // Base frame: normals of a blurred copy of the surface plus tangents along +x. Smooth, so the
  // baked map carries every crease and the mesh triangles never show.
  const Z = new Float32Array(NX * NY);
  for (let k = 0; k < NX * NY; k++) Z[k] = pos[k * 3 + 2];
  for (let pass = 0; pass < 4; pass++) {
    const T = Z.slice();
    for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
      let sum = 0, n = 0;
      for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
        const jj = j + dj, ii = i + di;
        if (jj < 0 || ii < 0 || jj >= NY || ii >= NX) continue;
        sum += T[jj * NX + ii]; n++;
      }
      Z[j * NX + i] = sum / n;
    }
  }
  const nrm: number[] = [], tan: number[] = [];
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    const k = j * NX + i;
    const i0 = Math.max(0, i - 1), i1 = Math.min(NX - 1, i + 1), j0 = Math.max(0, j - 1), j1 = Math.min(NY - 1, j + 1);
    const dx = new THREE.Vector3(pos[(j * NX + i1) * 3] - pos[(j * NX + i0) * 3], 0, Z[j * NX + i1] - Z[j * NX + i0]);
    const dy = new THREE.Vector3(pos[(j1 * NX + i) * 3] - pos[(j0 * NX + i) * 3], pos[(j1 * NX + i) * 3 + 1] - pos[(j0 * NX + i) * 3 + 1], Z[j1 * NX + i] - Z[j0 * NX + i]);
    const n = new THREE.Vector3().crossVectors(dx, dy).normalize();
    const t = new THREE.Vector3(1, 0, 0).addScaledVector(n, -n.x).normalize();
    nrm.push(n.x, n.y, n.z); tan.push(t.x, t.y, t.z, 1);
    void k;
  }
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('tangent', new THREE.Float32BufferAttribute(tan, 4));
  return g;
}

/**
 * Bakes the exact surface normals of H into a tangent-space normal map (front projection),
 * relative to the mesh above. It reproduces three.js's derivative-based tangent frame
 * (getTangentFrame in normalmap_pars_fragment) per grid triangle, so the decoded normal equals
 * the analytic one. Pure maths: runs in a worker.
 */
export function bakeNormalMap(size = 1024): Uint8Array {
  const g = surfaceGeometry();
  const Nn = g.getAttribute('normal').array as Float32Array;
  const Tn = g.getAttribute('tangent').array as Float32Array;
  const out = new Uint8Array(size * size * 4);
  const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const norm = (a: number[]) => { const l = Math.hypot(a[0], a[1], a[2]); return [a[0] / l, a[1] / l, a[2] / l]; };
  const e = 0.01;
  for (let r = 0; r < size; r++) {
    const y = V0 + ((r + 0.5) / size) * (V1 - V0);
    const tt = ((y - Y_BOT) / (Y_TOP - Y_BOT)) * (NY - 1);
    for (let c = 0; c < size; c++) {
      const o = (r * size + c) * 4;
      out[o] = 128; out[o + 1] = 128; out[o + 2] = 255; out[o + 3] = 255;
      const x = U0 + ((c + 0.5) / size) * (U1 - U0);
      const w = halfWidth(y);
      if (tt < 0 || tt > NY - 1 || Math.abs(x) > w) continue;
      const j = Math.min(NY - 2, Math.floor(tt)), ft = tt - j;
      const ss = ((x / w + 1) / 2) * (NX - 1);
      const i = Math.min(NX - 2, Math.max(0, Math.floor(ss))), fs = ss - i;
      const a = j * NX + i, b = a + 1, cc = a + NX, d = cc + 1;
      // Same triangle split as the mesh: (a,b,d) when fs >= ft, else (a,d,c).
      const wts: [number, number][] = fs >= ft ? [[a, 1 - fs], [b, fs - ft], [d, ft]] : [[a, 1 - ft], [d, fs], [cc, ft - fs]];
      const Nv = [0, 0, 0], Tv = [0, 0, 0], Bv = [0, 0, 0];
      for (const [k, wk] of wts) {
        const nk = [Nn[k * 3], Nn[k * 3 + 1], Nn[k * 3 + 2]], tk = [Tn[k * 4], Tn[k * 4 + 1], Tn[k * 4 + 2]];
        const bk = cross(nk, tk); // three.js: vBitangent = cross(vNormal, vTangent) * w, per vertex
        for (let q = 0; q < 3; q++) { Nv[q] += nk[q] * wk; Tv[q] += tk[q] * wk; Bv[q] += bk[q] * wk; }
      }
      const N = norm(Nv), T = norm(Tv), B = norm(Bv);
      // Target: the analytic normal of the design.
      const hx = (H(x + e, y) - H(x - e, y)) / (2 * e), hy = (H(x, y + e) - H(x, y - e)) / (2 * e);
      const n = [-hx, -hy, 1];
      // Solve [T B N] m = n, then normalise m (direction is preserved).
      const BxN = cross(B, N), NxT = cross(N, T), TxB = cross(T, B);
      const det = dot(T, BxN);
      let m = [dot(n, BxN) / det, dot(n, NxT) / det, dot(n, TxB) / det];
      const ml = Math.hypot(m[0], m[1], m[2]);
      m = m.map(v => v / ml);
      if (m[2] < 0.02) { m[2] = 0.02; const l = Math.hypot(m[0], m[1], m[2]); m = m.map(v => v / l); }
      out[o] = Math.round((m[0] * 0.5 + 0.5) * 255);
      out[o + 1] = Math.round((m[1] * 0.5 + 0.5) * 255);
      out[o + 2] = Math.round((m[2] * 0.5 + 0.5) * 255);
    }
  }
  return out;
}

export function normalTextureFrom(data: Uint8Array, size = 1024) {
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.colorSpace = THREE.NoColorSpace;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

/** Inner walls of an opening: from the surface straight back, so the plate shows its thickness. */
function walls(poly: [number, number][], depth: number) {
  const pos: number[] = [], idx: number[] = [];
  const pts: [number, number][] = [];
  for (let k = 0; k < poly.length; k++) {
    const [x0, y0] = poly[k], [x1, y1] = poly[(k + 1) % poly.length];
    const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 0.08));
    for (let s = 0; s < n; s++) pts.push([x0 + ((x1 - x0) * s) / n, y0 + ((y1 - y0) * s) / n]);
  }
  pts.forEach(([x, y], k) => {
    const z = H(x, y);
    pos.push(x, y, z - 0.01, x, y, z - depth);
    const a = k * 2, b = ((k + 1) % pts.length) * 2;
    idx.push(a, b, a + 1, b, b + 1, a + 1);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function outlinePoly(): [number, number][] {
  const right: [number, number][] = [], left: [number, number][] = [];
  for (let k = 0; k <= 60; k++) {
    const y = Y_BOT + (k / 60) * (Y_TOP - Y_BOT);
    right.push([halfWidth(y) - 0.001, y]);
    left.push([-halfWidth(y) + 0.001, y]);
  }
  return [...right, ...left.reverse()];
}

function rivets(spots: [number, number][]) {
  const head = new THREE.SphereGeometry(0.17, 10, 4, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2).scale(1, 1, 0.8);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), Z = new THREE.Vector3(0, 0, 1), e = 0.03;
  const parts: THREE.BufferGeometry[] = [];
  for (const [ax, y] of spots) for (const x of [ax, -ax]) {
    const hx = (H(x + e, y) - H(x - e, y)) / (2 * e), hy = (H(x, y + e) - H(x, y - e)) / (2 * e);
    const n = new THREE.Vector3(-hx, -hy, 1).normalize();
    q.setFromUnitVectors(Z, n);
    parts.push(head.clone().applyMatrix4(m.compose(new THREE.Vector3(x, y, H(x, y) - 0.02), q, new THREE.Vector3(1, 1, 1))));
  }
  return mergeGeometries(parts);
}

export function rivetSpots(): [number, number][] {
  const s: [number, number][] = [];
  for (const a of [1.55, 2.6, 3.65, 4.7, 5.75]) s.push([a, browBottom(a) + BROW_H * 0.5]);   // brow band
  for (const y of [2.3, 1.0, -0.3, -1.6, -2.9, -4.2, -5.5]) s.push([5.72, y]);            // side plates
  for (const y of [-2.2, -3.5, -4.8, -6.1]) s.push([crease(y) + 0.42, y]);                 // cheek plate edge
  s.push([0.9, 7.4], [2.3, 7.1]);                                                            // upper forehead
  return s;
}

export interface DoomMaskTextures { normal: THREE.Texture; rough: THREE.Texture; color: THREE.Texture }

/** Builds the mask now; the crisp normal map is applied when `bake` resolves (worker or inline). */
export function buildDoomMask(tex: DoomMaskTextures, bake?: Promise<Uint8Array>) {
  const map = makeFaceMap(tex.color.image);

  const iron = new THREE.MeshStandardMaterial({
    name: 'iron', color: 0xc4cacf, metalness: 1, roughness: 0.24,
    map, alphaTest: 0.5,
    side: THREE.DoubleSide,
  });
  const inner = new THREE.MeshStandardMaterial({ name: 'iron_inner', color: 0x3a3d40, metalness: 1, roughness: 0.55, side: THREE.DoubleSide });

  const group = new THREE.Group();
  group.name = 'mask';
  const add = (g: THREE.BufferGeometry, m: THREE.Material, name: string) => {
    const mesh = new THREE.Mesh(g, m);
    mesh.name = name;
    group.add(mesh);
  };
  add(surfaceGeometry(), iron, 'MaskPlate');
  (bake ?? Promise.resolve(bakeNormalMap())).then(data => {
    iron.normalMap = normalTextureFrom(data);
    iron.normalScale.set(1, 1);
    iron.needsUpdate = true;
  });
  add(mergeGeometries([
    walls(eyeHole(), 0.7), walls(mirrored(eyeHole()), 0.7),
    walls([...mouthHole, ...mirrored(mouthHole).slice(1, -1)], 0.5),
    walls(outlinePoly(), 0.3),
  ]), inner, 'PlateEdges');
  add(rivets(rivetSpots()), new THREE.MeshStandardMaterial({ name: 'rivet', color: 0xc4cacf, metalness: 1, roughness: 0.3 }), 'Rivets');
  return group;
}

/** Dev check: how much of the surface had to be pushed out to clear the face (0 = pure design). */
export function clearanceReport() {
  let n = 0, pushed = 0;
  for (let y = Y_BOT; y <= Y_TOP; y += 0.1) for (let x = -halfWidth(y); x <= halfWidth(y); x += 0.1) {
    const f = faceZ(x, y);
    if (f < -90) continue;
    n++;
    if (design(Math.abs(x), y) < f + CLEAR) pushed++;
  }
  return { samples: n, pushedPct: +(100 * pushed / n).toFixed(1) };
}

/** Starts the normal-map bake in a worker; falls back to baking inline. */
export function startBake(size = 1024): Promise<Uint8Array> {
  return new Promise(resolve => {
    try {
      const w = new Worker(new URL('./bake.worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (e: MessageEvent<Uint8Array>) => { resolve(e.data); w.terminate(); };
      w.onerror = () => { w.terminate(); resolve(bakeNormalMap(size)); };
      w.postMessage({ size });
    } catch {
      resolve(bakeNormalMap(size));
    }
  });
}
