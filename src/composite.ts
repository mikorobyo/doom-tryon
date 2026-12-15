import * as THREE from 'three';

/**
 * Renders the 3D costume into its own (multisampled, linear HDR) layer, then lays it over the
 * camera picture with "camera matching", so it stops looking pasted on:
 *  - softness: blurred to the sharpness of the (usually upscaled, soft) front-camera video
 *  - colour: nudged toward the room's colour cast, blacks lifted to the camera's black level
 *  - grain: animated noise, stronger in dim light like a phone sensor at high gain
 * The layer is premultiplied (transparent shadows darken, glows add light), so compositing is
 * out = layer + screen × (1 − alpha), with tone mapping and sRGB encoding applied here.
 */
export interface Match { blur: number; tint: THREE.Color; lift: number; grain: number; on: boolean }

const WHITE = new THREE.Color(1, 1, 1);

export class Compositor {
  readonly match: Match = { blur: 0.6, tint: new THREE.Color(1, 1, 1), lift: 0, grain: 0.02, on: true };
  private rt: THREE.WebGLRenderTarget;
  private quadScene = new THREE.Scene();
  private quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private mat: THREE.ShaderMaterial;
  private clear = new THREE.Color(0, 0, 0);

  constructor() {
    this.rt = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, samples: 4, depthBuffer: true });
    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        tScene: { value: this.rt.texture }, uTexel: { value: new THREE.Vector2(1, 1) },
        uBlur: { value: 0 }, uTint: { value: new THREE.Color(1, 1, 1) }, uLift: { value: 0 },
        uGrain: { value: 0 }, uTime: { value: 0 },
      },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
      fragmentShader: `uniform sampler2D tScene; uniform vec2 uTexel; uniform float uBlur, uLift, uGrain, uTime; uniform vec3 uTint;
        varying vec2 vUv;
        float hash(vec2 p) { p = fract(p * vec2(443.897, 441.423)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }
        void main() {
          vec2 o = uTexel * uBlur;
          vec4 s = texture2D(tScene, vUv) * 0.36
                 + (texture2D(tScene, vUv + vec2(o.x, 0.)) + texture2D(tScene, vUv - vec2(o.x, 0.))
                 +  texture2D(tScene, vUv + vec2(0., o.y)) + texture2D(tScene, vUv - vec2(0., o.y))) * 0.16;
          vec3 c = s.rgb * uTint;
          float a = clamp(s.a, 0., 1.);
          c += uLift * a;                            // camera black level (premultiplied)
          gl_FragColor = vec4(c, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          // Grain in display space, only where the costume is (premultiplied by its coverage).
          float n = hash(gl_FragCoord.xy + fract(uTime) * 97.) + hash(gl_FragCoord.yx * 1.37 + fract(uTime * 1.3) * 61.) - 1.;
          gl_FragColor.rgb += n * uGrain * a;
        }`,
      transparent: true, depthTest: false, depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
      premultipliedAlpha: false,
    });
    this.quadScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat));
  }

  /** Multisampling for the costume layer (0 = off). */
  setSamples(n: number) {
    if (this.rt.samples === n) return;
    this.rt.samples = n;
    this.rt.dispose(); // re-created with the new sample count on next use
  }

  setSize(w: number, h: number) {
    this.rt.setSize(w, h);
    this.mat.uniforms.uTexel.value.set(1 / w, 1 / h);
  }

  /** Renders the scene to the costume layer and composites it over whatever is on screen. */
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, time: number) {
    const u = this.mat.uniforms, m = this.match;
    u.uBlur.value = m.on ? m.blur : 0;
    u.uTint.value.copy(m.on ? m.tint : WHITE);
    u.uLift.value = m.on ? m.lift : 0;
    u.uGrain.value = m.on ? m.grain : 0;
    u.uTime.value = time;

    const prevAlpha = renderer.getClearAlpha();
    renderer.getClearColor(this.clear);
    renderer.setRenderTarget(this.rt);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    renderer.setClearColor(this.clear, prevAlpha);
    renderer.render(this.quadScene, this.quadCam);
  }
}
