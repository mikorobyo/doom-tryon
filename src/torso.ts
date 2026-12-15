import * as THREE from 'three';
import type { PoseLandmarker } from '@mediapipe/tasks-vision';
import { OneEuroVec3 } from './filter';

/**
 * Torso frame for the shoulder costume, in the tracker's camera space (cm):
 * origin at the midpoint between the shoulder joints, x toward the wearer's left shoulder,
 * y up, z out of the chest (toward the camera), scaled so the shoulder joints sit at x = ±SHOULDER.
 *
 * From the body tracker: the 2D shoulder points are lifted to 3D at the neck's depth (known from
 * the face tracker), with the front/back difference between the shoulders taken from the pose
 * model's own 3D estimate. When the shoulders aren't reliably visible, it blends to an estimate
 * hung from the neck (the head-driven "body" transform).
 */
export const SHOULDER = 18; // design half-width between shoulder joints, cm
/** Shoulder midpoint relative to the face, in the neck-pinned body space (cm). */
const FROM_NECK = new THREE.Matrix4().makeTranslation(0, -20, -5);

export class TorsoTracker {
  readonly matrix = new THREE.Matrix4();
  debug = { vis: 0, width: 0 };
  confidence = 0;   // eased 0..1: how much the pose (vs the head estimate) drives the costume
  ms = 0;
  ready = false;
  private pose: PoseLandmarker | null = null;
  private input = document.createElement('canvas');
  private ictx = this.input.getContext('2d')!;
  private lastTs = 0;
  private fL = new OneEuroVec3(1.2, 0.03);
  private fR = new OneEuroVec3(1.2, 0.03);
  private L = new THREE.Vector3(); private R = new THREE.Vector3();
  private target = 0;      // raw confidence of the latest detection
  private lastDet = -1e9;
  private lastPoseTime = 0;
  private interval = 150; // ms between detections (running average)

  constructor(private video: HTMLVideoElement) {}

  attach(pose: PoseLandmarker) { this.pose = pose; this.ready = true; }

  /** Runs the body tracker on the current frame. neckZ: camera-space depth of the neck (cm, < 0). */
  detect(now: number, cam: THREE.PerspectiveCamera, neckZ: number) {
    if (!this.pose) return;
    const vw = this.video.videoWidth, vh = this.video.videoHeight;
    if (!vw) return;
    const s = 256 / Math.max(vw, vh);
    const w = Math.round(vw * s), h = Math.round(vh * s);
    if (this.input.width !== w || this.input.height !== h) { this.input.width = w; this.input.height = h; }
    this.ictx.drawImage(this.video, 0, 0, w, h);
    const t0 = performance.now();
    const ts = (this.lastTs = Math.max(this.lastTs + 1, Math.round(now)));
    const res = this.pose.detectForVideo(this.input, ts);
    this.ms += (performance.now() - t0 - this.ms) * 0.2;
    const lm = res.landmarks?.[0], wl = res.worldLandmarks?.[0];
    res.close();
    if (!lm || !wl) { this.target = 0; return; }
    const l = lm[11], r = lm[12];                 // wearer's left / right shoulder
    const vis = Math.min(l.visibility ?? 0, r.visibility ?? 0);
    // Front/back offset of each shoulder from the pose model's metric 3D (m, smaller z = closer).
    const dz = ((wl[11].z - wl[12].z) / 2) * 100 * 0.7;
    const lift = (u: number, v: number, z: number, out: THREE.Vector3) => {
      const t = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
      return out.set((2 * u - 1) * t * cam.aspect * -z, (1 - 2 * v) * t * -z, z);
    };
    const Lr = lift(l.x, l.y, neckZ + dz, new THREE.Vector3());
    const Rr = lift(r.x, r.y, neckZ - dz, new THREE.Vector3());
    const width = Lr.distanceTo(Rr);
    // Plausible shoulders only: about 22–60 cm apart.
    const plausible = width > 22 && width < 60 ? 1 : 0;
    this.debug = { vis: +vis.toFixed(2), width: +width.toFixed(1) };
    this.target = THREE.MathUtils.smoothstep(vis, 0.45, 0.8) * plausible;
    if (this.target > 0) {
      const dt = this.lastDet > 0 ? Math.min(0.5, (now - this.lastDet) / 1000) : 0;
      if (this.lastDet > 0) this.interval += (Math.min(5000, now - this.lastDet) - this.interval) * 0.3;
      this.fL.filter(Lr, dt, this.L);
      this.fR.filter(Rr, dt, this.R);
      this.lastDet = now;
      this.lastPoseTime = now;
    }
  }

  /** Final torso matrix for this frame; body = neck-pinned body matrix from the head tracker. */
  compose(body: THREE.Matrix4, now: number, dt: number) {
    // Stale after ~3 missed detections, however fast this phone runs them.
    const stale = now - this.lastPoseTime > Math.max(1000, this.interval * 3);
    Object.assign(this.debug, { age: Math.round(now - this.lastPoseTime), interval: Math.round(this.interval), target: this.target, stale: stale ? 1 : 0 });
    const goal = stale ? 0 : this.target;
    this.confidence += (goal - this.confidence) * Math.min(1, dt * 4);

    const fb = new THREE.Matrix4().multiplyMatrices(body, FROM_NECK);
    if (this.confidence < 0.01) { this.matrix.copy(fb); return this.matrix; }

    const x = new THREE.Vector3().subVectors(this.L, this.R);
    const width = x.length();
    x.normalize();
    const y = new THREE.Vector3(0, 1, 0).addScaledVector(x, -x.y).normalize();
    const z = new THREE.Vector3().crossVectors(x, y);
    const sc = THREE.MathUtils.clamp(width / (2 * SHOULDER), 0.75, 1.35);
    const pm = new THREE.Matrix4().makeBasis(x, y, z).scale(new THREE.Vector3(sc, sc, sc))
      .setPosition(new THREE.Vector3().addVectors(this.L, this.R).multiplyScalar(0.5));

    // Blend head-estimate → pose by confidence.
    const pa = new THREE.Vector3(), qa = new THREE.Quaternion(), sa = new THREE.Vector3();
    const pb = new THREE.Vector3(), qb = new THREE.Quaternion(), sb = new THREE.Vector3();
    fb.decompose(pa, qa, sa); pm.decompose(pb, qb, sb);
    const c = this.confidence;
    this.matrix.compose(pa.lerp(pb, c), qa.slerp(qb, c), sa.lerp(sb, c));
    return this.matrix;
  }
}
