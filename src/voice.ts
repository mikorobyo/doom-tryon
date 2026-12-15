import workletUrl from './voice.worklet.js?url';

/**
 * Doom's voice: the microphone, lowered in pitch and filtered as if spoken from inside an iron
 * mask. Chain: high-pass → pitch shift ↓ → chest boost + nasal cut → soft drive → short metallic
 * comb (the mask cavity) → small dark reverb → compressor. Output is a MediaStream for recording.
 * Not played live through the speaker: on a phone that would feed back into the microphone.
 */
export class DoomVoice {
  private ctx: AudioContext | null = null;
  private mic: MediaStream | null = null;
  stream: MediaStream | null = null;

  /**
   * Call synchronously inside the tap, before anything awaits: iOS only lets audio start
   * directly in a user gesture.
   */
  prime() {
    if (!this.ctx) this.ctx = new AudioContext();
    void this.ctx.resume();
  }

  async start(): Promise<MediaStream> {
    if (this.stream) return this.stream;
    this.prime();
    const ctx = this.ctx!;
    this.mic = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    await ctx.resume();
    const src = ctx.createMediaStreamSource(this.mic);
    const out = ctx.createMediaStreamDestination();

    const hp = new BiquadFilterNode(ctx, { type: 'highpass', frequency: 85 });
    let chain: AudioNode = hp;
    src.connect(hp);
    try {
      await ctx.audioWorklet.addModule(workletUrl);
      const shift = new AudioWorkletNode(ctx, 'doom-pitch', { parameterData: { ratio: 0.76 } });
      chain.connect(shift);
      chain = shift;
    } catch (e) {
      console.warn('Pitch shift unavailable; using filters only', e);
    }
    const chest = new BiquadFilterNode(ctx, { type: 'peaking', frequency: 220, Q: 0.9, gain: 5 });
    const nasal = new BiquadFilterNode(ctx, { type: 'peaking', frequency: 2600, Q: 1.2, gain: -4 });
    const air = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 5200, Q: 0.5 });
    const drive = new WaveShaperNode(ctx, { curve: softClip(1.8), oversample: '2x' });
    chain.connect(chest); chest.connect(nasal); nasal.connect(air); air.connect(drive);

    // Mask cavity: a short feedback delay gives the metallic, boxed-in ring.
    const comb = new DelayNode(ctx, { delayTime: 0.0062 });
    const fb = new GainNode(ctx, { gain: 0.42 });
    const combWet = new GainNode(ctx, { gain: 0.35 });
    drive.connect(comb); comb.connect(fb); fb.connect(comb); comb.connect(combWet);

    // Small, dark room.
    const verb = new ConvolverNode(ctx, { buffer: impulse(ctx, 0.55, 3.2) });
    const verbWet = new GainNode(ctx, { gain: 0.18 });
    drive.connect(verb); verb.connect(verbWet);

    const mix = new GainNode(ctx, { gain: 1 });
    drive.connect(mix); combWet.connect(mix); verbWet.connect(mix);
    const comp = new DynamicsCompressorNode(ctx, { threshold: -20, ratio: 4, attack: 0.004, release: 0.2 });
    const level = new GainNode(ctx, { gain: 1.3 });
    mix.connect(comp); comp.connect(level); level.connect(out);

    this.stream = out.stream;
    return this.stream;
  }

  /** The plain microphone (when the voice effect is off). */
  async plainMic(): Promise<MediaStream> {
    return navigator.mediaDevices.getUserMedia({ audio: true });
  }

  stop() {
    this.mic?.getTracks().forEach(t => t.stop());
    this.ctx?.close();
    this.ctx = null; this.mic = null; this.stream = null;
  }
}

function softClip(k: number) {
  const n = 1024, c = new Float32Array(n);
  for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; c[i] = Math.tanh(k * x) / Math.tanh(k); }
  return c;
}

function impulse(ctx: BaseAudioContext, seconds: number, decay: number) {
  const len = Math.round(ctx.sampleRate * seconds), buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      lp += ((Math.random() * 2 - 1) - lp) * 0.25; // darker tail
      d[i] = lp * Math.pow(1 - i / len, decay);
    }
  }
  return buf;
}
