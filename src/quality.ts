/**
 * Automatic quality. Watches the frame rate and steps the expensive work down when the phone
 * struggles (or heats up and throttles), and back up when there is headroom again.
 * Tiers trade sharpness and tracking rates for smoothness; the costume itself never changes.
 * Override for testing with ?q=0..3 in the address.
 */
export interface Tier {
  name: string;
  pixelRatio: number;   // cap on devicePixelRatio
  msaa: number;         // samples for the costume layer
  envEvery: number;     // frames between reflection updates (0 = never)
  hairEvery: number;    // frames between hair/person segmentation runs (0 = off)
  poseEvery: number;    // frames between body-tracking runs
}

export const TIERS: Tier[] = [
  { name: 'high', pixelRatio: 2, msaa: 4, envEvery: 15, hairEvery: 2, poseEvery: 4 },
  { name: 'medium', pixelRatio: 1.5, msaa: 4, envEvery: 30, hairEvery: 4, poseEvery: 6 },
  { name: 'low', pixelRatio: 1.25, msaa: 2, envEvery: 60, hairEvery: 6, poseEvery: 8 },
  { name: 'lowest', pixelRatio: 1, msaa: 0, envEvery: 0, hairEvery: 0, poseEvery: 12 },
];

export class QualityGovernor {
  tier: number;
  readonly fixed: boolean;
  private windowStart = 0;
  private frames = 0;
  private goodSince = 0;
  private holdUntil = 0;
  private judgeAfter = 0; // ignore startup stalls (shader compiles) and the frames right after a change
  history: number[] = []; // fps per 2 s window, newest last (for the report)

  constructor(private onChange: (t: Tier, index: number) => void) {
    const q = new URLSearchParams(location.search).get('q');
    this.fixed = q !== null && /^[0-3]$/.test(q);
    // First guess from the hardware, then let measurements decide.
    const cores = navigator.hardwareConcurrency || 4;
    const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 4;
    this.tier = this.fixed ? Number(q) : cores <= 4 || mem <= 3 ? 1 : 0;
  }

  get current() { return TIERS[this.tier]; }

  start() {
    this.onChange(this.current, this.tier);
    this.judgeAfter = performance.now() + 4000;
  }

  /** Call once per rendered frame. */
  frame(now: number) {
    if (!this.windowStart) this.windowStart = now;
    this.frames++;
    const span = now - this.windowStart;
    if (span < 2000) return;
    const fps = (this.frames * 1000) / span;
    this.history.push(Math.round(fps));
    if (this.history.length > 30) this.history.shift();
    this.frames = 0;
    this.windowStart = now;
    if (this.fixed || now < this.judgeAfter) return;

    if (fps < 24 && this.tier < TIERS.length - 1) {
      this.set(this.tier + 1);
      this.holdUntil = now + 15000; // no stepping back up for a while: avoids see-sawing
      this.goodSince = 0;
    } else if (fps > 50 && this.tier > 0 && now > this.holdUntil) {
      if (!this.goodSince) this.goodSince = now;
      if (now - this.goodSince > 8000) { this.set(this.tier - 1); this.goodSince = 0; this.holdUntil = now + 8000; }
    } else {
      this.goodSince = 0;
    }
  }

  private set(t: number) {
    this.tier = t;
    this.onChange(this.current, t);
    this.judgeAfter = performance.now() + 2500; // let the new settings settle before judging again
  }
}
