import * as THREE from 'three';

/**
 * One Euro filter (Casiez et al.): heavy smoothing when still, low lag when moving fast.
 * minCutoff: lower = smoother at rest. beta: higher = less lag during fast motion.
 */
const alphaFor = (cutoff: number, dt: number) => 1 / (1 + 1 / (2 * Math.PI * cutoff * dt));

export class OneEuro {
  private x: number | null = null;
  private dx = 0;
  constructor(public minCutoff = 1.2, public beta = 0.02, public dCutoff = 1.0) {}
  reset() { this.x = null; this.dx = 0; }
  filter(v: number, dt: number): number {
    if (this.x === null || dt <= 0) { this.x = v; return v; }
    const d = (v - this.x) / dt;
    this.dx += alphaFor(this.dCutoff, dt) * (d - this.dx);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    this.x += alphaFor(cutoff, dt) * (v - this.x);
    return this.x;
  }
}

export class OneEuroVec3 {
  private f = [new OneEuro(), new OneEuro(), new OneEuro()];
  constructor(minCutoff: number, beta: number) { this.f.forEach(f => { f.minCutoff = minCutoff; f.beta = beta; }); }
  reset() { this.f.forEach(f => f.reset()); }
  filter(v: THREE.Vector3, dt: number, out: THREE.Vector3) {
    return out.set(this.f[0].filter(v.x, dt), this.f[1].filter(v.y, dt), this.f[2].filter(v.z, dt));
  }
}

/** One-Euro-style adaptive slerp for rotations (speed measured in radians/second). */
export class OneEuroQuat {
  private q: THREE.Quaternion | null = null;
  private speed = 0;
  constructor(public minCutoff = 1.5, public beta = 0.6, public dCutoff = 1.0) {}
  reset() { this.q = null; this.speed = 0; }
  filter(target: THREE.Quaternion, dt: number, out: THREE.Quaternion) {
    if (!this.q || dt <= 0) { this.q = target.clone(); return out.copy(target); }
    const t = target.clone();
    if (this.q.dot(t) < 0) t.set(-t.x, -t.y, -t.z, -t.w);
    const angle = this.q.angleTo(t);
    this.speed += alphaFor(this.dCutoff, dt) * (angle / dt - this.speed);
    const cutoff = this.minCutoff + this.beta * this.speed;
    this.q.slerp(t, alphaFor(cutoff, dt));
    return out.copy(this.q);
  }
}
