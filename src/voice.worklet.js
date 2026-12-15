// Pitch shifter (delay-line, two crossfaded read heads): ratio < 1 lowers the voice without
// slowing it down. Runs on the audio thread.
class PitchShifter extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [{ name: 'ratio', defaultValue: 0.76, minValue: 0.5, maxValue: 2 }];
  }
  constructor() {
    super();
    this.buf = new Float32Array(8192);
    this.w = 0;
    this.phase = 0;
    this.win = Math.round(sampleRate * 0.045); // 45 ms grains
  }
  read(d) {
    const N = this.buf.length;
    let p = this.w - d - 1;
    while (p < 0) p += N;
    const i = Math.floor(p), f = p - i;
    return this.buf[i % N] * (1 - f) + this.buf[(i + 1) % N] * f;
  }
  process(inputs, outputs, params) {
    const inp = inputs[0] && inputs[0][0];
    const out = outputs[0];
    if (!inp) return true;
    const ratio = params.ratio[0], win = this.win, N = this.buf.length, half = win / 2;
    const o = out[0];
    for (let i = 0; i < inp.length; i++) {
      this.buf[this.w] = inp[i];
      this.phase += 1 - ratio;               // delay grows when lowering pitch
      if (this.phase >= win) this.phase -= win;
      if (this.phase < 0) this.phase += win;
      const d1 = this.phase, d2 = (this.phase + half) % win;
      const g1 = Math.sin((Math.PI * d1) / win) ** 2, g2 = Math.sin((Math.PI * d2) / win) ** 2; // sum = 1
      o[i] = this.read(d1) * g1 + this.read(d2) * g2;
      this.w = (this.w + 1) % N;
    }
    for (let c = 1; c < out.length; c++) out[c].set(o);
    return true;
  }
}
registerProcessor('doom-pitch', PitchShifter);
