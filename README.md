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

## How it works

| File | Role |
|---|---|
| `src/tracker.ts` | MediaPipe FaceLandmarker (GPU, CPU fallback) with the face transformation matrix enabled |
| `src/main.ts` | Camera, cover-cropped video background, 3D camera matched to the tracker (63° vertical FOV + view offset), tracking loop, light estimation, UI |
| `src/filter.ts` | One Euro filters for position, rotation and scale: smooth at rest, low lag in motion |
| `src/mask.ts` | Procedural iron mask built from MediaPipe's canonical face mesh, so it aligns with no fitting: eye slots, brow ridge, narrowed nose, flat mouth plate and grille, seams, rivets, thickness |
| `src/hood.ts` | Placeholder hood with folds, rolled hem and dark interior. The drape blends toward a neck-pinned "body" transform so it doesn't swing rigidly with the head. Depth-only head and neck stand-ins |
| `src/textures.ts` | Procedural hammered-iron and wool-weave textures |
| `public/` | Tracker model and WASM, bundled so no CDN is needed |

Tap **Stats** for fps, tracking time and an alignment self-check (pixel error between the mask pose and detected landmarks).

## Roadmap

- [x] Phase 0: camera, tracking, smoothing, placeholder Doom mask and hood
- [ ] Phase 1: artist-quality mask GLB authored on the canonical face, eye glow, contact shadows on skin
- [ ] Phase 2: hood cloth motion (spring bones), hair hiding with selfie segmentation
- [ ] Phase 3: shoulders (pose tracking at ~15 fps): pauldrons, gorget, cloak collar
- [ ] Phase 4: realism pass (grain matching, video-based reflections), photo and video capture, voice
- [ ] Phase 5: device testing and adaptive quality
