import * as THREE from 'three';

/**
 * Reflections from the real room: a tiny, blurred copy of the camera frame is wrapped into an
 * equirectangular panorama over a soft "overhead light" gradient, then pre-filtered (PMREM) so
 * rough metal gets blurry reflections and polished metal sharper ones.
 * The camera can't see what's behind the phone, but the colours and brightness of the room are
 * what sells the metal as being in the same place as the wearer.
 */
export class VideoEnvironment {
  private small = document.createElement('canvas');
  private big = document.createElement('canvas');
  private sctx: CanvasRenderingContext2D;
  private bctx: CanvasRenderingContext2D;
  private tex: THREE.CanvasTexture;
  private pmrem: THREE.PMREMGenerator;
  private current: THREE.WebGLRenderTarget | null = null;

  constructor(renderer: THREE.WebGLRenderer, private video: HTMLVideoElement) {
    this.small.width = 24; this.small.height = 12;
    this.big.width = 256; this.big.height = 128;
    this.sctx = this.small.getContext('2d')!;
    this.bctx = this.big.getContext('2d')!;
    this.tex = new THREE.CanvasTexture(this.big);
    this.tex.mapping = THREE.EquirectangularReflectionMapping;
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.pmrem = new THREE.PMREMGenerator(renderer);
  }

  /** Rebuilds the environment from the current frame and returns the new map. */
  update(): THREE.Texture {
    const { sctx, bctx, big, small } = this;
    // Downscale first: upscaling a 24×12 image with smoothing is a free, Safari-safe blur.
    sctx.drawImage(this.video, 0, 0, small.width, small.height);
    const W = big.width, H = big.height;
    const g = bctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.35, '#c4c4c4');
    g.addColorStop(0.6, '#8a8a8a');
    g.addColorStop(1, '#383838');
    bctx.globalAlpha = 1;
    bctx.fillStyle = g;
    bctx.fillRect(0, 0, W, H);
    bctx.imageSmoothingEnabled = true;
    bctx.imageSmoothingQuality = 'high';
    bctx.globalAlpha = 0.45;
    // Two copies, the second mirrored, so the panorama wraps without a seam.
    bctx.drawImage(small, 0, 0, W / 2, H);
    bctx.save();
    bctx.translate(W, 0);
    bctx.scale(-1, 1);
    bctx.drawImage(small, 0, 0, W / 2, H);
    bctx.restore();
    // A couple of soft highlights so polished metal always has something bright to catch.
    bctx.globalAlpha = 0.5;
    const spot = (x: number, y: number, r: number) => {
      const rg = bctx.createRadialGradient(x, y, 0, x, y, r);
      rg.addColorStop(0, '#ffffff'); rg.addColorStop(1, 'rgba(255,255,255,0)');
      bctx.fillStyle = rg; bctx.fillRect(x - r, y - r, r * 2, r * 2);
    };
    spot(W * 0.3, H * 0.18, 26);
    spot(W * 0.62, H * 0.12, 20);
    // Straight ahead of the face (+Z maps to u = 0.75) is the phone itself: a soft glowing screen.
    bctx.globalAlpha = 0.55;
    spot(W * 0.75, H * 0.45, 36);
    this.tex.needsUpdate = true;

    const next = this.pmrem.fromEquirectangular(this.tex);
    this.current?.dispose();
    this.current = next;
    return next.texture;
  }
}
