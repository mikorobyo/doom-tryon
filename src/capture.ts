/**
 * Photo and video capture of exactly what's on screen (mirrored like the live view).
 * The WebGL canvas is copied right after it is drawn each frame (no preserveDrawingBuffer needed).
 */
const MAX_SIDE = 1280;
// H.264 first: every phone gallery plays it. Then whatever the browser offers.
const VIDEO_TYPES = [
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a', 'video/mp4;codecs=avc1,opus', 'video/mp4;codecs=avc1',
  'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm',
];

export class Capture {
  private out = document.createElement('canvas');
  private octx = this.out.getContext('2d')!;
  private wantPhoto: ((b: Blob) => void) | null = null;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private stopped: ((b: Blob) => void) | null = null;
  recording = false;
  startedAt = 0;

  constructor(private gl: HTMLCanvasElement) {}

  /** The format videos will be saved in on this browser ('' if it can't record). */
  static recorderType() {
    return typeof MediaRecorder === 'undefined' ? '' : VIDEO_TYPES.find(t => MediaRecorder.isTypeSupported(t)) ?? '';
  }

  static canRecord() {
    return typeof MediaRecorder !== 'undefined' && typeof HTMLCanvasElement.prototype.captureStream === 'function';
  }

  private sizeFor(w: number, h: number) {
    const s = Math.min(1, MAX_SIDE / Math.max(w, h));
    return [Math.round((w * s) / 2) * 2, Math.round((h * s) / 2) * 2]; // even sizes for encoders
  }

  /** Mirrors the just-rendered frame into the output canvas. */
  private copyFrame() {
    const [w, h] = this.sizeFor(this.gl.width, this.gl.height);
    if (this.out.width !== w || this.out.height !== h) { this.out.width = w; this.out.height = h; }
    this.octx.setTransform(-1, 0, 0, 1, w, 0);
    this.octx.drawImage(this.gl, 0, 0, w, h);
    this.octx.setTransform(1, 0, 0, 1, 0, 0);
  }

  /** Call right after rendering each frame. */
  afterRender() {
    if (this.wantPhoto) {
      // Full resolution for photos.
      const w = this.gl.width, h = this.gl.height;
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const g = c.getContext('2d')!;
      g.setTransform(-1, 0, 0, 1, w, 0);
      g.drawImage(this.gl, 0, 0);
      const done = this.wantPhoto;
      this.wantPhoto = null;
      c.toBlob(b => b && done(b), 'image/jpeg', 0.92);
    }
    if (this.recording) this.copyFrame();
  }

  photo(): Promise<Blob> {
    return new Promise(resolve => { this.wantPhoto = resolve; });
  }

  start(audio: MediaStream | null) {
    this.copyFrame();
    const video = this.out.captureStream(30);
    const tracks = [...video.getVideoTracks(), ...(audio?.getAudioTracks() ?? [])];
    const mimeType = VIDEO_TYPES.find(t => MediaRecorder.isTypeSupported(t)) ?? '';
    this.recorder = new MediaRecorder(new MediaStream(tracks), { mimeType, videoBitsPerSecond: 5_000_000 });
    this.chunks = [];
    this.recorder.ondataavailable = e => { if (e.data.size) this.chunks.push(e.data); };
    this.recorder.onstop = () => {
      const blob = new Blob(this.chunks, { type: this.recorder?.mimeType || mimeType || 'video/webm' });
      video.getTracks().forEach(t => t.stop());
      this.stopped?.(blob);
    };
    this.recorder.start(250);
    this.recording = true;
    this.startedAt = performance.now();
  }

  stop(): Promise<Blob> {
    return new Promise(resolve => {
      this.stopped = resolve;
      this.recording = false;
      this.recorder?.stop();
    });
  }
}

/** Share sheet on phones (save to Photos, send); download elsewhere. */
export async function saveOrShare(blob: Blob, name: string): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const file = new File([blob], name, { type: blob.type });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: 'Doom try-on' });
      return 'shared';
    } catch (e) {
      if ((e as DOMException).name === 'AbortError') return 'cancelled';
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
  return 'downloaded';
}

export function stamp() {
  const d = new Date(), p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}
