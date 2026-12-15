# Doom try-on

A phone web app: the front camera puts Doctor Doom's iron mask and green hood on you, live, and they follow your head.
Everything runs on the device (MediaPipe face tracking + three.js). No video leaves the phone.

Personal fan project. Doctor Doom is a Marvel character; this repo contains no Marvel artwork. All geometry
and textures are generated in code.

## Run

```bash
npm install
npm run dev        # http://localhost:5173 (camera works on localhost)
npm run build      # static site in dist/
```

Phones need HTTPS for the camera. Pushing to `main` deploys to GitHub Pages via `.github/workflows/pages.yml`
(repo Settings → Pages → Source: GitHub Actions).

## Testing on a phone

1. Open the site and tap **Put on the mask**. The first visit downloads about 13 MB with progress shown; later visits start from the phone's cache.
2. Tap **Stats**, use it for a minute, then tap **Copy report** and paste the report into the chat. It has the phone, browser, GPU, frame rates, tracking times and any errors. No images or audio.
3. Quality adjusts itself. To pin it for a test, add `?q=0` (high) to `?q=3` (lowest) to the address.

Add it to the home screen (Share → Add to Home Screen on iPhone, the install prompt on Android) for a full-screen app.

## How it works

| File | Role |
|---|---|
| `src/tracker.ts` | MediaPipe FaceLandmarker (GPU, CPU fallback) with the face transformation matrix enabled, plus the hair (0.8 MB) and person (0.25 MB) segmenters |
| `src/torso.ts` | Shoulder tracking: MediaPipe pose (lite, loaded in the background) gives the two shoulder points, lifted to 3D at the neck's depth from the face tracker, with the front/back turn from the pose model's 3D. Smoothed, and blended to a neck-hung estimate whenever the shoulders aren't reliably visible |
| `src/armor.ts` | The shoulder costume in that torso frame: capelet, thick cowl around the neck, segmented domed pauldrons, embossed medallions (star, emblem) joined by a chain, chainmail at the neck, and depth-only torso and arm stand-ins |
| `src/composite.ts` | Renders the costume into its own multisampled HDR layer and composites it over the camera with camera matching: softness from the video's resolution, the room's colour cast, the camera's black level, and grain that grows in dim light |
| `src/capture.ts` | Photo (full-resolution JPEG) and video (MediaRecorder; H.264 MP4 where available) of exactly what's on screen, mirrored like the live view; share sheet on phones, download elsewhere |
| `src/voice.ts`, `src/voice.worklet.js` | Doom voice for recordings: pitch shifted down (audio worklet, ratio 0.76), chest boost, nasal cut, soft drive, a metallic mask-cavity comb and a small dark reverb. Not played live (it would feed back through the phone speaker) |
| `src/quality.ts` | Automatic quality: four tiers (pixel ratio, MSAA, reflection, hair and pose rates). Steps down within seconds when the frame rate drops below 24 (e.g. a hot phone), back up after 8 s above 50, with hold-offs so it doesn't see-saw. `?q=0..3` pins a tier |
| `src/loader.ts` | Downloads the engine and face model with byte progress for the start screen |
| `src/diagnostics.ts` | Error capture and the device report (Stats → Copy report) |
| `public/sw.js`, `public/manifest.webmanifest` | Offline cache for the engine, models and app files; installable app with icons rendered from the mask |
| `src/hairfix.ts` | Hides hair poking out of the hood: segmentation on a shrunken frame, a mipmapped background-only fill (normalised convolution), and a camera shader that swaps hair for it above the shoulders. The hair mask is motion-compensated with the head pose, and the face itself is never painted over |
| `src/main.ts` | Camera, cover-cropped video background, 3D camera matched to the tracker (63° vertical FOV + view offset), tracking loop, light estimation, UI |
| `src/filter.ts` | One Euro filters for position, rotation and scale: smooth at rest, low lag in motion |
| `src/doomMask.ts` | The Doom mask: a hard-surface design (planes and creases) in the tracker's canonical face space, so it aligns with no fitting. Brow band, forehead V, tilted eye slots, faceted nose, muzzle, grille, frown creases, squared chin, riveted plates. It never comes within 3.5 mm of the wearer's face. Crisp edges come from a normal map baked from the exact design (`src/bake.worker.ts`) |
| `src/mask.ts` | Face helpers: eye landmark rings and the depth-only face stand-in |
| `src/hood.ts` | Hood with folds, rolled hem and dark interior. The drape blends toward a neck-pinned "body" transform, and `ClothSway` (8 damped springs around the drape) adds lag, swing and settle. Depth-only head and neck stand-ins |
| `src/textures.ts` | Procedural hammered-iron and wool-weave textures |
| `src/envmap.ts` | Reflections from the camera image: a blurred panorama of the frame plus the phone screen's glow, prefiltered (PMREM) and refreshed a few times a second |
| `src/skin.ts` | Effects on the wearer's skin: eye-socket shading under the brow, a contact shadow under the jaw, optional green eye glow |
| `src/costume.ts` | Loads artist-made parts from `public/costumes/<pack>/<part>.glb` (meshopt supported), falling back to the placeholders |
| `art/` | Starter kit for the real mask: Blender setup and export scripts, the starter GLB, authoring guide ([art/README.md](art/README.md)) |
| `scripts/check-glb.mjs` | `npm run check:glb <file>`: checks a model against the phone budget |
| `public/` | Tracker model and WASM, bundled so no CDN is needed |

Dev tools: `/tools/mask-view.html` renders the mask from three angles (add `?face=0` to hide the face, `?armor=1` for the whole costume), `/tools/export-mask.html` exports it as a GLB, and `npm run check:clearance` maps where the design had to be pushed off the face.

Tap **Stats** for fps, tracking time and an alignment self-check (pixel error between the mask pose and detected landmarks).

## Roadmap

- [x] Phase 0: camera, tracking, smoothing, placeholder Doom mask and hood
- [x] Phase 1 (code): room reflections, skin shading, eye glow, GLB loading, art starter kit
- [ ] Phase 1 (art): the real mask model, following [art/README.md](art/README.md)
- [x] Phase 2: hood cloth motion (spring-driven drape), hair hiding (hair + person segmentation)
- [x] Phase 3: shoulders (pose tracking): capelet, cowl, pauldrons, medallions and chain, neck mail
- [x] Phase 4: camera matching (softness, colour, black level, grain), photo and video capture, Doom voice
- [x] Phase 5 (code): automatic quality, device report, download progress, offline cache and install, recovery from camera loss, backgrounding and graphics resets, small-screen layout
- [ ] Phase 5 (devices): tune with reports from real phones
