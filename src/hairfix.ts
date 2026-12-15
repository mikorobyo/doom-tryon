import * as THREE from 'three';
import type { Segmenters } from './tracker';

/**
 * Hides hair that pokes out past the hood.
 *  1. Two small segmenters (hair, person) run on a shrunken frame a few times a second.
 *  2. "Fill" pass: background-only colour (video × background weight) into a small mipmapped
 *     target. Its mip levels are blurred averages, so colour / weight at a coarse level is the
 *     surrounding background with the person removed (normalised convolution).
 *  3. The camera background shader swaps hair pixels for that fill, above the shoulders only.
 * Hair under the hood or mask is covered anyway, so all hair can be treated the same.
 */
// Video frames arrive sRGB-encoded; three.js decodes them only inside its own materials.
const TO_LINEAR = 'vec3 toLin(vec3 c){ return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }';

// Hair moves with the head. The hair mask is a few frames old, so each pixel looks it up where
// the head *was*: a 2D similarity (move, turn, scale) from the head's position now to its
// position when the mask was made. z_then = A·(z_now − P_now) + P_then, as complex numbers in pixels.
const HAIR_AT = `uniform vec2 uA, uPNow, uPThen, uRes;
  float hairAt(sampler2D m, vec2 uv) {
    vec2 z = uv * uRes - uPNow;
    vec2 w = (vec2(uA.x * z.x - uA.y * z.y, uA.x * z.y + uA.y * z.x) + uPThen) / uRes;
    return texture2D(m, vec2(w.x, 1. - w.y)).r;
  }
  // Grown by ~2 mask pixels so the fine, low-confidence strands at the edge go too.
  uniform vec2 uTexel;
  float hairGrown(sampler2D m, vec2 uv) {
    float h = hairAt(m, uv);
    h = max(h, hairAt(m, uv + vec2(uTexel.x, 0.)));
    h = max(h, hairAt(m, uv - vec2(uTexel.x, 0.)));
    h = max(h, hairAt(m, uv + vec2(0., uTexel.y)));
    return max(h, hairAt(m, uv - vec2(0., uTexel.y)));
  }`;

export class HairFix {
  readonly bgMaterial: THREE.ShaderMaterial;
  segMs = 0;
  ready = false;
  private seg: Segmenters | null = null;
  private input = document.createElement('canvas');
  private ictx: CanvasRenderingContext2D;
  private maskData: Uint8Array = new Uint8Array(4);
  private maskTex: THREE.DataTexture;
  private fill: THREE.WebGLRenderTarget;
  private prepScene = new THREE.Scene();
  private prepCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private turn = 0;
  private lastTs = 0;
  // Head anchor points (video pixels, y up): now, and when the hair mask was made.
  private now0 = new THREE.Vector2(); private now1 = new THREE.Vector2(1, 0);
  private then0 = new THREE.Vector2(); private then1 = new THREE.Vector2(1, 0);
  private warp = {
    uA: { value: new THREE.Vector2(1, 0) }, uPNow: { value: new THREE.Vector2() },
    uPThen: { value: new THREE.Vector2() }, uRes: { value: new THREE.Vector2(1, 1) },
    uTexel: { value: new THREE.Vector2(0.01, 0.01) },
  };
  // The wearer's face (ellipse in video pixels): never painted over, even if the mask lags.
  private face = { uFC: { value: new THREE.Vector2(-1e4, -1e4) }, uFInv: { value: new THREE.Vector4(1, 0, 0, 1) } };

  constructor(private video: HTMLVideoElement, videoTex: THREE.Texture) {
    this.ictx = this.input.getContext('2d', { willReadFrequently: false })!;
    this.maskTex = new THREE.DataTexture(this.maskData, 1, 1, THREE.RGFormat, THREE.UnsignedByteType);
    this.maskTex.magFilter = this.maskTex.minFilter = THREE.LinearFilter;
    this.fill = new THREE.WebGLRenderTarget(128, 128, {
      type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
    });
    this.prepScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      uniforms: { uVideo: { value: videoTex }, uMask: { value: this.maskTex }, ...this.warp },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
      fragmentShader: `uniform sampler2D uVideo, uMask; varying vec2 vUv; ${TO_LINEAR} ${HAIR_AT}
        void main(){
          vec3 c = toLin(texture2D(uVideo, vUv).rgb);
          float person = texture2D(uMask, vec2(vUv.x, 1. - vUv.y)).g;
          float w = clamp(1. - max(hairAt(uMask, vUv), person) * 1.2, 0., 1.);
          gl_FragColor = vec4(c * w, w);
        }`,
      depthTest: false, depthWrite: false,
    })));
    this.bgMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uVideo: { value: videoTex }, uMask: { value: this.maskTex }, uFill: { value: this.fill.texture },
        uCrop: { value: new THREE.Vector4(0, 0, 1, 1) }, uOn: { value: 0 }, uCutV: { value: 0 }, uDebug: { value: 0 },
        ...this.warp, ...this.face,
      },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
      fragmentShader: `uniform sampler2D uVideo, uMask, uFill; uniform vec4 uCrop; uniform float uOn, uCutV, uDebug; uniform vec2 uFC; uniform vec4 uFInv; varying vec2 vUv; ${TO_LINEAR} ${HAIR_AT}
        void main(){
          vec2 uv = uCrop.xy + vUv * uCrop.zw;
          vec4 c = vec4(toLin(texture2D(uVideo, uv).rgb), 1.);
          float hair = hairGrown(uMask, uv);
          vec2 fd = uv * uRes - uFC;
          float fr = length(vec2(dot(uFInv.xy, fd), dot(uFInv.zw, fd)));
          float k = smoothstep(0.12, 0.45, hair) * uOn * smoothstep(uCutV - 0.03, uCutV + 0.03, uv.y) * smoothstep(1.0, 1.12, fr);
          if (k > 0.002) {
            vec3 f = c.rgb;
            for (int l = 1; l <= 7; l++) {
              vec4 s = textureLod(uFill, uv, float(l));
              if (s.a > 0.25) { f = s.rgb / s.a; break; }
            }
            c.rgb = mix(c.rgb, f, k);
          }
          if (uDebug > 0.5) c.rgb = mix(c.rgb * 0.4, vec3(hair, texture2D(uMask, vec2(uv.x, 1. - uv.y)).g, 0.), 0.7);
          gl_FragColor = vec4(c.rgb, 1.);
          #include <colorspace_fragment>
        }`,
      depthTest: false, depthWrite: false, toneMapped: false,
    });
  }

  attach(seg: Segmenters) { this.seg = seg; }

  /** Face ellipse from three projected points (video UV, y up): centre, side edge, top edge. */
  setFace(c: THREE.Vector2, side: THREE.Vector2, top: THREE.Vector2) {
    const vw = this.video.videoWidth, vh = this.video.videoHeight;
    const ax = new THREE.Vector2((side.x - c.x) * vw, (side.y - c.y) * vh), ay = new THREE.Vector2((top.x - c.x) * vw, (top.y - c.y) * vh);
    const det = ax.x * ay.y - ay.x * ax.y || 1;
    // Inverse of the 2×2 matrix with columns ax, ay: maps a pixel offset to ellipse coordinates.
    this.face.uFInv.value.set(ay.y / det, -ay.x / det, -ax.y / det, ax.x / det);
    this.face.uFC.value.set(c.x * vw, c.y * vh);
  }

  /** Two points that move with the head (video UV, y up), from the latest raw tracking. */
  setHead(a: THREE.Vector2, b: THREE.Vector2) {
    const vw = this.video.videoWidth, vh = this.video.videoHeight;
    this.now0.set(a.x * vw, a.y * vh); this.now1.set(b.x * vw, b.y * vh);
    // A = (then1 − then0) / (now1 − now0), complex division.
    const nx = this.now1.x - this.now0.x, ny = this.now1.y - this.now0.y;
    const tx = this.then1.x - this.then0.x, ty = this.then1.y - this.then0.y;
    const d = nx * nx + ny * ny || 1;
    this.warp.uA.value.set((tx * nx + ty * ny) / d, (ty * nx - tx * ny) / d);
    this.warp.uPNow.value.copy(this.now0);
    this.warp.uPThen.value.copy(this.then0);
    this.warp.uRes.value.set(vw, vh);
  }

  /** Visible part of the frame (object-fit: cover), as offset.xy + size.zw in video UV. */
  setCrop(x: number, y: number, w: number, h: number) { this.bgMaterial.uniforms.uCrop.value.set(x, y, w, h); }
  /** 0..1 strength (eased by the caller) and the shoulder line in video V (0 = bottom). */
  setActive(on: number, cutV: number) { this.bgMaterial.uniforms.uOn.value = on; this.bgMaterial.uniforms.uCutV.value = cutV; }

  /** Runs one of the two segmenters (they alternate), then rebuilds the fill. Call on new frames. */
  update(renderer: THREE.WebGLRenderer, now: number) {
    if (!this.seg) return;
    const vw = this.video.videoWidth, vh = this.video.videoHeight;
    if (!vw) return;
    const s = 320 / Math.max(vw, vh);
    const w = Math.round(vw * s), h = Math.round(vh * s);
    if (this.input.width !== w || this.input.height !== h) {
      this.input.width = w; this.input.height = h;
      this.maskData = new Uint8Array(w * h * 2);
      this.maskTex.image = { data: this.maskData, width: w, height: h } as unknown as ImageData;
      this.fill.setSize(128, Math.max(16, Math.round(128 * h / w)));
      this.warp.uTexel.value.set(2 / w, 2 / h);
    }
    this.ictx.drawImage(this.video, 0, 0, w, h);
    const t0 = performance.now();
    const ts = (this.lastTs = Math.max(this.lastTs + 1, Math.round(now)));
    const which = (this.turn++ % 2) as 0 | 1; // 0 = hair, 1 = person
    if (which === 0) { this.then0.copy(this.now0); this.then1.copy(this.now1); } // pose this hair mask belongs to
    const task = which === 0 ? this.seg.hair : this.seg.person;
    const res = task.segmentForVideo(this.input, ts);
    const masks = res.confidenceMasks;
    if (masks?.length) {
      const m = masks[masks.length - 1].getAsFloat32Array(); // last mask = hair / person
      const d = this.maskData;
      for (let i = 0, n = Math.min(m.length, w * h); i < n; i++) d[i * 2 + which] = m[i] * 255;
      this.maskTex.needsUpdate = true;
      if (which === 1) this.ready = true;
    }
    res.close();
    this.segMs += (performance.now() - t0 - this.segMs) * 0.2;

    renderer.setRenderTarget(this.fill);
    renderer.render(this.prepScene, this.prepCam);
    renderer.setRenderTarget(null);
  }
}
