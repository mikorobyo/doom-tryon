import * as THREE from 'three';

// Deterministic PRNG so the look is identical on every load.
function rng(seed: number) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
}

/** Tileable value-noise fBm sampled on an n×n grid, returns Float32Array in [0,1]. */
function fbm(n: number, cells: number, octaves: number, seed: number): Float32Array {
  const out = new Float32Array(n * n);
  let amp = 1, total = 0, c = cells;
  const r = rng(seed);
  for (let o = 0; o < octaves; o++) {
    const g = new Float32Array(c * c).map(() => r());
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const fx = (x / n) * c, fy = (y / n) * c;
      const x0 = Math.floor(fx), y0 = Math.floor(fy);
      const tx = fx - x0, ty = fy - y0;
      const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
      const at = (i: number, j: number) => g[((j % c) * c) + (i % c)];
      const a = at(x0, y0), b = at(x0 + 1, y0), cc = at(x0, y0 + 1), d = at(x0 + 1, y0 + 1);
      out[y * n + x] += amp * ((a + (b - a) * sx) * (1 - sy) + (cc + (d - cc) * sx) * sy);
    }
    total += amp; amp *= 0.5; c *= 2;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

function toTexture(n: number, fill: (i: number, px: Uint8ClampedArray) => void, srgb: boolean) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = n;
  const ctx = cv.getContext('2d')!;
  const img = ctx.createImageData(n, n);
  for (let i = 0; i < n * n; i++) fill(i, img.data);
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 4;
  return t;
}

function normalFromHeight(h: Float32Array, n: number, strength: number) {
  return toTexture(n, (i, px) => {
    const x = i % n, y = (i / n) | 0;
    const H = (xx: number, yy: number) => h[((yy + n) % n) * n + ((xx + n) % n)];
    const dx = (H(x + 1, y) - H(x - 1, y)) * strength;
    const dy = (H(x, y + 1) - H(x, y - 1)) * strength;
    const l = Math.hypot(dx, dy, 1);
    px[i * 4] = (-dx / l * 0.5 + 0.5) * 255;
    px[i * 4 + 1] = (dy / l * 0.5 + 0.5) * 255;
    px[i * 4 + 2] = (1 / l * 0.5 + 0.5) * 255;
    px[i * 4 + 3] = 255;
  }, false);
}

/** Hammered, scratched, slightly grimy iron. */
export function makeIronTextures(n = 512) {
  const hammer = fbm(n, 12, 3, 7);
  const grime = fbm(n, 6, 4, 11);
  const fine = fbm(n, 96, 2, 23);
  // Scratches: short straight strokes drawn into a mask.
  const scratch = new Float32Array(n * n);
  const r = rng(99);
  for (let s = 0; s < 140; s++) {
    let x = r() * n, y = r() * n;
    const a = r() * Math.PI, len = 6 + r() * 30, depth = 0.2 + r() * 0.5;
    for (let k = 0; k < len; k++) {
      const i = (((y | 0) % n + n) % n) * n + ((((x | 0) % n) + n) % n);
      scratch[i] = Math.max(scratch[i], depth);
      x += Math.cos(a); y += Math.sin(a);
    }
  }
  const height = new Float32Array(n * n);
  for (let i = 0; i < n * n; i++) height[i] = hammer[i] * 0.9 + fine[i] * 0.15 - scratch[i] * 0.25;

  const normal = normalFromHeight(height, n, 2.2);
  const rough = toTexture(n, (i, px) => {
    const v = 0.26 + (grime[i] - 0.5) * 0.4 + (fine[i] - 0.5) * 0.08 - scratch[i] * 0.16;
    px[i * 4] = 255; px[i * 4 + 1] = Math.min(1, Math.max(0.08, v)) * 255; px[i * 4 + 2] = 0; px[i * 4 + 3] = 255;
  }, false);
  const color = toTexture(n, (i, px) => {
    const g = 1 - Math.max(0, grime[i] - 0.45) * 0.9 - (1 - hammer[i]) * 0.08 + scratch[i] * 0.04;
    const c = Math.min(1, Math.max(0, g)) * 255;
    px[i * 4] = c; px[i * 4 + 1] = c * 0.99; px[i * 4 + 2] = c * 0.97; px[i * 4 + 3] = 255;
  }, true);
  return { normal, rough, color };
}

/** Heavy woven wool: a tiled weave normal map plus fibre noise. */
export function makeClothTextures(n = 256) {
  const fib = fbm(n, 32, 3, 5);
  const threads = 16;
  const h = new Float32Array(n * n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const u = (x / n) * threads * Math.PI * 2, v = (y / n) * threads * Math.PI * 2;
    const over = Math.sin(u / 2) * Math.sin(v / 2) > 0 ? 1 : -1;
    h[y * n + x] = 0.5 + 0.25 * (over > 0 ? Math.abs(Math.sin(v)) : Math.abs(Math.sin(u))) + fib[y * n + x] * 0.25;
  }
  const normal = normalFromHeight(h, n, 1.6);
  return { normal };
}
