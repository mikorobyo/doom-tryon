import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { occluderMaterial } from './mask';
import { SHOULDER } from './torso';

/**
 * Shoulder costume in torso space (see torso.ts: origin between the shoulder joints, x to the
 * wearer's left, y up, z out of the chest; cm):
 *   capelet over the shoulders and upper chest, thick cowl rolled around the neck,
 *   segmented silver pauldrons, two embossed medallions joined by a hanging chain.
 * The neck mail lives in the neck-pinned body space (built separately).
 */

const TAU = Math.PI * 2;

// ---------- textures ----------
function normalFromCanvas(cv: HTMLCanvasElement, strength: number) {
  const n = cv.width, g = cv.getContext('2d')!;
  const src = g.getImageData(0, 0, n, n).data;
  const H = (x: number, y: number) => src[(((y + n) % n) * n + ((x + n) % n)) * 4] / 255;
  const out = g.createImageData(n, n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const dx = (H(x + 1, y) - H(x - 1, y)) * strength, dy = (H(x, y + 1) - H(x, y - 1)) * strength;
    const l = Math.hypot(dx, dy, 1), i = (y * n + x) * 4;
    out.data[i] = (-dx / l * 0.5 + 0.5) * 255; out.data[i + 1] = (dy / l * 0.5 + 0.5) * 255;
    out.data[i + 2] = (1 / l * 0.5 + 0.5) * 255; out.data[i + 3] = 255;
  }
  const c2 = document.createElement('canvas'); c2.width = c2.height = n;
  c2.getContext('2d')!.putImageData(out, 0, 0);
  const t = new THREE.CanvasTexture(c2);
  t.colorSpace = THREE.NoColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Embossed medallion face: star (compass) or the geometric emblem. Height map → normal map. */
function medallionNormal(kind: 'star' | 'emblem') {
  const n = 512, cv = document.createElement('canvas');
  cv.width = cv.height = n;
  const g = cv.getContext('2d')!;
  const c = n / 2;
  g.fillStyle = '#606060'; g.fillRect(0, 0, n, n);
  const ring = (r: number, w: number, col: string) => { g.strokeStyle = col; g.lineWidth = w; g.beginPath(); g.arc(c, c, r, 0, TAU); g.stroke(); };
  ring(c * 0.93, n * 0.05, '#d8d8d8');          // raised rim
  ring(c * 0.78, n * 0.012, '#a0a0a0');
  for (let i = 0; i < 36; i++) {                // bead ring
    const a = (i / 36) * TAU;
    g.fillStyle = '#c8c8c8'; g.beginPath(); g.arc(c + Math.cos(a) * c * 0.85, c + Math.sin(a) * c * 0.85, n * 0.012, 0, TAU); g.fill();
  }
  if (kind === 'star') {
    for (const [pts, r0, r1, col] of [[8, 0.18, 0.72, '#ffffff'], [8, 0.1, 0.45, '#b0b0b0']] as [number, number, number, string][]) {
      g.fillStyle = col; g.beginPath();
      for (let i = 0; i < pts * 2; i++) {
        const a = (i / (pts * 2)) * TAU + (col === '#b0b0b0' ? Math.PI / pts : 0) - Math.PI / 2;
        const r = (i % 2 ? r0 : r1) * c;
        g.lineTo(c + Math.cos(a) * r, c + Math.sin(a) * r);
      }
      g.closePath(); g.fill();
    }
    g.fillStyle = '#ffffff'; g.beginPath(); g.arc(c, c, n * 0.05, 0, TAU); g.fill();
  } else {
    g.strokeStyle = '#ffffff'; g.lineWidth = n * 0.035;
    g.strokeRect(c - n * 0.22, c - n * 0.26, n * 0.44, n * 0.52);   // tall frame
    g.lineWidth = n * 0.02;
    g.strokeRect(c - n * 0.13, c - n * 0.17, n * 0.26, n * 0.22);   // window
    g.beginPath(); g.moveTo(c, c - n * 0.17); g.lineTo(c, c + n * 0.05); g.stroke();
    for (let i = 0; i < 4; i++) { g.beginPath(); g.moveTo(c - n * 0.13, c + n * 0.09 + i * n * 0.04); g.lineTo(c + n * 0.13, c + n * 0.09 + i * n * 0.04); g.stroke(); } // ladder rungs
    g.beginPath(); g.moveTo(c - n * 0.38, c); g.lineTo(c - n * 0.22, c); g.moveTo(c + n * 0.22, c); g.lineTo(c + n * 0.38, c); g.stroke(); // crossbar
  }
  return normalFromCanvas(cv, 6);
}

// ---------- capelet + cowl ----------
function quadBezier(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, t: number, out: THREE.Vector3) {
  const u = 1 - t;
  return out.set(0, 0, 0).addScaledVector(a, u * u).addScaledVector(b, 2 * u * t).addScaledVector(c, t * t);
}

function capeletGeometry() {
  const SEG = 96, ROWS = 22;
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  const p0 = new THREE.Vector3(), p1 = new THREE.Vector3(), p2 = new THREE.Vector3(), q = new THREE.Vector3();
  for (let j = 0; j <= ROWS; j++) {
    const t = j / ROWS;
    for (let i = 0; i <= SEG; i++) {
      const a = (i / SEG) * TAU, c = Math.cos(a), s = Math.sin(a); // s > 0: front
      const fold = 1 + 0.035 * Math.sin(a * 13 + 0.7) * t * t;
      const front = Math.max(0, s) ** 1.5;
      p0.set(11 * c, 4.5 - 3 * front, 9 * s - 2.5);                        // under the cowl
      p1.set(22 * c, 3 - 6 * front, 13 * s - 1);                           // over the shoulders; drops in front
      p2.set(25 * c * fold, -21 + 4 * s, (15.5 * s - 1) * fold);           // hem: higher in front
      quadBezier(p0, p1, p2, t, q);
      pos.push(q.x, q.y, q.z); uv.push((i / SEG) * 12, t * 5);
    }
  }
  const row = SEG + 1;
  for (let j = 0; j < ROWS; j++) for (let i = 0; i < SEG; i++) {
    const a = j * row + i, b = a + 1, c = a + row, d = c + 1;
    idx.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  // Normals outward (away from the neck axis).
  const n = g.getAttribute('normal');
  const probe = row * 10 + SEG / 4; // front, mid-way down
  if (n.getZ(probe) < 0) { for (let k = 0; k < idx.length; k += 3) [idx[k + 1], idx[k + 2]] = [idx[k + 2], idx[k + 1]]; g.setIndex(idx); g.computeVertexNormals(); }
  return g;
}

/** A thick fabric roll around the base of the neck, lower in front like a wrapped scarf. */
function cowlGeometry() {
  const SEG = 120, SIDES = 14;
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let i = 0; i <= SEG; i++) {
    const a = (i / SEG) * TAU, c = Math.cos(a), s = Math.sin(a);
    const centre = new THREE.Vector3(11 * c, 4.6 - 3.6 * Math.max(0, s) ** 1.5, (s > 0 ? 10.5 : 9) * s - 2.5); // rests on the capelet in front
    const out = new THREE.Vector3(c, 0, s).normalize();
    const r = 4.2 * (1 + 0.14 * Math.sin(a * 5 + 1) + 0.08 * Math.sin(a * 11));
    for (let k = 0; k <= SIDES; k++) {
      const b = (k / SIDES) * TAU;
      const p = centre.clone().addScaledVector(out, Math.cos(b) * r).add(new THREE.Vector3(0, Math.sin(b) * r * 0.85, 0));
      pos.push(p.x, p.y, p.z); uv.push((i / SEG) * 16, (k / SIDES) * 2);
    }
  }
  const row = SIDES + 1;
  for (let i = 0; i < SEG; i++) for (let k = 0; k < SIDES; k++) {
    const a = i * row + k, b = a + 1, c = a + row, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  // The tube's normals must point out of the tube (k = 0 is its outer side), or it renders inside-out.
  const probe = Math.round(SEG / 4) * row; // front of the ring, outer side of the tube
  if (g.getAttribute('normal').getZ(probe) < 0) {
    for (let t = 0; t < idx.length; t += 3) [idx[t + 1], idx[t + 2]] = [idx[t + 2], idx[t + 1]];
    g.setIndex(idx);
    g.computeVertexNormals();
  }
  return g;
}

// ---------- pauldrons ----------
/**
 * Segmented pauldron: a dome over the shoulder made of four overlapping rings (lames), from a cap
 * on top down over the outer upper arm, each a little larger than the one above it, with a raised
 * bead along each lower edge. Covers the front, top, outside and back of the shoulder.
 */
function pauldronGeometry(side: 1 | -1) {
  const c = new THREE.Vector3(side * (SHOULDER - 3.5), -4, -0.5);
  // Polar angle from straight up; azimuth from straight out (0) toward the front (+) and back (−).
  const dir = (th: number, ph: number) => new THREE.Vector3(side * Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph));
  const PH = THREE.MathUtils.degToRad(78);
  const bands: [number, number, number][] = [[0, 36, 9.2], [28, 60, 9.6], [52, 84, 10.0], [76, 108, 10.4]];
  const lames: THREE.BufferGeometry[] = [], beads: THREE.BufferGeometry[] = [];
  for (const [d0, d1, r] of bands) {
    const t0 = THREE.MathUtils.degToRad(d0), t1 = THREE.MathUtils.degToRad(d1);
    const NT = 8, NP = 24;
    const pos: number[] = [], idx: number[] = [];
    for (let i = 0; i <= NT; i++) for (let j = 0; j <= NP; j++) {
      const th = t0 + ((t1 - t0) * i) / NT, ph = -PH + (2 * PH * j) / NP;
      pos.push(...dir(th, ph).multiplyScalar(r).add(c).toArray());
    }
    for (let i = 0; i < NT; i++) for (let j = 0; j < NP; j++) {
      const a = i * (NP + 1) + j, b = a + 1, cc = a + NP + 1, d = cc + 1;
      if (side > 0) idx.push(a, cc, b, b, cc, d); else idx.push(a, b, cc, b, d, cc);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals(); // smooth within a lame, a hard step between lames
    lames.push(g);
    const edge = Array.from({ length: 25 }, (_, j) => dir(t1, -PH + (2 * PH * j) / 24).multiplyScalar(r + 0.05).add(c));
    beads.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(edge), 32, 0.3, 6));
  }
  return { plates: mergeGeometries(lames), beads: mergeGeometries(beads) };
}

// ---------- medallions + chain ----------
function chainGeometry(from: THREE.Vector3, to: THREE.Vector3, sag: number) {
  const links: THREE.BufferGeometry[] = [];
  const link = new THREE.TorusGeometry(0.5, 0.13, 6, 12).scale(1.35, 1, 1);
  const N = 15, pts: THREE.Vector3[] = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    pts.push(new THREE.Vector3().lerpVectors(from, to, t).add(new THREE.Vector3(0, -sag * 4 * t * (1 - t), 0.3 * Math.sin(Math.PI * t))));
  }
  for (let i = 0; i < N; i++) {
    const a = pts[i], b = pts[i + 1];
    const dir = new THREE.Vector3().subVectors(b, a).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), dir);
    if (i % 2) q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2));
    links.push(link.clone().applyQuaternion(q).translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2));
  }
  return mergeGeometries(links);
}

export interface ArmorMaterials { cloth: THREE.Material; clothInner: THREE.Material }

export function buildArmor(mats: ArmorMaterials) {
  const group = new THREE.Group();
  group.name = 'armor';
  const steel = new THREE.MeshStandardMaterial({ name: 'steel', color: 0xc4cacf, metalness: 1, roughness: 0.28 });
  const add = (g: THREE.BufferGeometry, m: THREE.Material, name: string, order = 0) => {
    const mesh = new THREE.Mesh(g, m); mesh.name = name; mesh.renderOrder = order; group.add(mesh); return mesh;
  };

  const cape = capeletGeometry();
  add(cape, mats.cloth, 'Capelet');
  add(cape, mats.clothInner, 'CapeletInner');
  add(cowlGeometry(), mats.cloth, 'Cowl');

  for (const side of [1, -1] as const) {
    const p = pauldronGeometry(side);
    add(p.plates, new THREE.MeshStandardMaterial({ name: 'pauldron', color: 0xc4cacf, metalness: 1, roughness: 0.3, side: THREE.DoubleSide }), side > 0 ? 'PauldronL' : 'PauldronR');
    add(p.beads, steel, side > 0 ? 'PauldronBeadsL' : 'PauldronBeadsR');
  }

  // Medallions sit on the capelet at the top of the chest; star on the wearer's right.
  const disc = new THREE.CylinderGeometry(4.3, 4.3, 0.7, 48).rotateX(Math.PI / 2);
  for (const side of [-1, 1] as const) {
    const m = new THREE.MeshStandardMaterial({
      name: side < 0 ? 'medallion_star' : 'medallion_emblem', color: 0xd2d7db, metalness: 1, roughness: 0.32,
      normalMap: medallionNormal(side < 0 ? 'star' : 'emblem'), normalScale: new THREE.Vector2(1, 1),
    });
    // Cylinder material groups: rim, top cap (faces +z after the rotation), bottom cap.
    const mesh = new THREE.Mesh(disc, [steel, m, steel]);
    mesh.name = side < 0 ? 'MedallionR' : 'MedallionL';
    group.add(mesh);
    mesh.position.set(side * 9.5, -10.5, 14.4);
    mesh.rotation.set(-0.22, side * 0.12, 0);
  }
  add(chainGeometry(new THREE.Vector3(-5.6, -11.2, 14.6), new THREE.Vector3(5.6, -11.2, 14.6), 2.4), steel, 'Chain');

  // Depth-only stand-ins for the wearer's torso and upper arms (hide the cape's back, plates' insides).
  const torsoOcc = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 62, 32, 1), occluderMaterial());
  // Top kept below the capelet's slope in front, or it would punch a hole through it.
  torsoOcc.scale.set(16, 1, 8.5); torsoOcc.position.set(0, -35, -1.5); torsoOcc.renderOrder = -1;
  group.add(torsoOcc);
  for (const side of [1, -1]) {
    // Kept inside the pauldron dome so it never cuts into the plates.
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(4.6, 4.4, 34, 20), occluderMaterial());
    arm.position.set(side * (SHOULDER - 0.5), -22, -0.5); arm.renderOrder = -1;
    group.add(arm);
  }
  return group;
}

/** Chainmail between the mask and the cowl, in the neck-pinned body space (canonical units). */
export function buildNeckMail() {
  const n = 256, cv = document.createElement('canvas');
  cv.width = cv.height = n;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#303030'; g.fillRect(0, 0, n, n);
  const rows = 16, cols = 16;
  for (let r = 0; r < rows; r++) for (let c = 0; c <= cols; c++) {
    const x = ((c + (r % 2) * 0.5) / cols) * n, y = ((r + 0.5) / rows) * n;
    g.strokeStyle = '#e0e0e0'; g.lineWidth = n / cols * 0.22;
    g.beginPath(); g.ellipse(x, y, n / cols * 0.42, n / rows * 0.5, 0, 0, TAU); g.stroke();
  }
  const normal = normalFromCanvas(cv, 3);
  normal.wrapS = normal.wrapT = THREE.RepeatWrapping;
  normal.repeat.set(6, 2);
  const mat = new THREE.MeshStandardMaterial({ name: 'mail', color: 0x4a4f52, metalness: 1, roughness: 0.45, normalMap: normal });
  const geo = new THREE.CylinderGeometry(5.5, 6.6, 11, 40, 1, true);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'NeckMail';
  mesh.position.set(0, -13.5, -3.6);
  return mesh;
}
