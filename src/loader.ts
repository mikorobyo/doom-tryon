import { FilesetResolver } from '@mediapipe/tasks-vision';

/**
 * Downloads what the first frame needs (the tracking engine and the face model) with real
 * progress, so phones on mobile data see "Downloading 6.1 of 13.4 MB" instead of a frozen screen.
 * The engine is fetched once here and then served to MediaPipe from the HTTP / service-worker cache.
 */
const base = () => new URL('./', document.baseURI).href;

// Fallback sizes when a server sends no (or a compressed) Content-Length.
const SIZES: Record<string, number> = {
  'wasm/vision_wasm_internal.wasm': 9574032,
  'wasm/vision_wasm_nosimd_internal.wasm': 9448638,
  'models/face_landmarker.task': 3758596,
};

async function fetchWithProgress(path: string, onBytes: (n: number) => void): Promise<Uint8Array> {
  const res = await fetch(base() + path);
  if (!res.ok || !res.body) throw new Error(`Could not download ${path} (${res.status})`);
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    onBytes(value.length);
  }
  const out = new Uint8Array(got);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

export interface Core { faceModel: Uint8Array; seconds: number }

export async function preloadCore(onProgress: (done: number, total: number) => void): Promise<Core> {
  const t0 = performance.now();
  const simd = await FilesetResolver.isSimdSupported();
  const files = [simd ? 'wasm/vision_wasm_internal.wasm' : 'wasm/vision_wasm_nosimd_internal.wasm', 'models/face_landmarker.task'];
  const total = files.reduce((s, f) => s + SIZES[f], 0);
  let done = 0;
  const tick = (n: number) => { done += n; onProgress(Math.min(done, total), total); };
  const [, faceModel] = await Promise.all(files.map(f => fetchWithProgress(f, tick)));
  return { faceModel, seconds: (performance.now() - t0) / 1000 };
}
