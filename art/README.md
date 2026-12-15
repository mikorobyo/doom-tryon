# Making the real Doom mask

The app already runs with a code-generated placeholder mask. This folder lets you replace it with a properly
modelled one. Drop the result in `public/costumes/doom/mask.glb` and the app uses it automatically: no code changes.

## The one rule that makes it fit

Build the mask **around `REF_canonical_face`**, and don't move or scale that reference. It's the exact face the
tracker fits to your real face every frame, so anything modelled on it lines up on every wearer.

| Convention | Value |
|---|---|
| Units | 1 Blender unit = 1 cm. Leave Blender's unit system **off**, as the setup script does. |
| Orientation | The face looks toward Blender's −Y (Front view). The scripts handle the glTF axis conversion. |
| Clearance | Keep the inside of the mask at least **0.3 cm** off the face, or skin pokes through when the wearer talks. |
| Eye holes | Cut them where the reference eyes are, a bit taller than the eye opening. The wearer's real eyes show through, and the app shades them. |
| Back edge | Stop around the ears. The hood covers the rest. |

## What makes it read as Doom

- One forged iron faceplate, gunmetal grey, polished on the high points and darker in the recesses
- A heavy, scowling brow shelf that shades the eyes
- Narrow, angular eye slots
- A long, straight nose ridge, not a fleshy nose
- A flat mouth plate with a stacked horizontal grille
- Plate seams down the cheeks, with a row of rivets beside each
- Wear: scratches and dulled edges, not mirror chrome

## Workflow

1. **Install** [Blender](https://www.blender.org/download/) 4.2 or newer (free).
2. **Set up:** Scripting tab → Open `art/blender/setup_scene.py` → Run Script. You get the reference face, the
   head volume, and the current placeholder mask in a `Costume` collection.
3. **Model.** Pick one route:
   - **AI-assisted (fastest):** generate a mask from concept art with an image-to-3D tool (Meshy, Tripo, Rodin).
     Import it, then scale and position it over `REF_canonical_face` until the eye holes line up. Then rebuild a
     clean, lighter mesh and fix the eye holes by hand.
   - **By hand:** start from the placeholder `MaskPlate`. Use sculpt mode to sharpen the brow, nose ridge and
     cheek planes. A Subdivision modifier plus a few support loops gives clean forged edges.
   - **Commission:** send an artist this folder and this README. The conventions table is the brief.
4. **Texture** with physically based materials: base colour, roughness, normal map; metallic = 1 for the iron.
   Blender, ArmorPaint or Substance Painter all export what's needed. Keep textures at 1024–2048 px.
5. **Export:** put everything for the mask in the `Costume` collection, then run `art/blender/export_mask.py`.
   It writes `public/costumes/doom/mask.glb`.
6. **Check the budget** from the repo root:
   ```bash
   npm run check:glb public/costumes/doom/mask.glb
   ```
   If it's over, shrink it:
   ```bash
   npx @gltf-transform/cli optimize mask.glb mask.glb --compress meshopt --texture-compress webp --texture-size 1024
   ```
7. **Try it:** `npm run dev`, open the app and tap **Stats**. It should say `mask glb`. Commit and push, and the
   live site updates.

## Budget (phones)

| Part | Triangles | File size | Textures |
|---|---|---|---|
| Mask | ≤ 35,000 | ≤ 3 MB | ≤ 2048 px, 1024 preferred |
| Hood (Phase 2) | ≤ 12,000 | ≤ 2 MB | ≤ 1024 px |
| Shoulders (Phase 3) | ≤ 18,000 | ≤ 3 MB | ≤ 2048 px |

## Files

| File | What it is |
|---|---|
| `starter/canonical_face_model.obj` | The tracker's reference face (from MediaPipe, Apache 2.0) |
| `starter/doom_mask_starter.glb` | The current code-generated mask: plate, inner edges, rivets, a baked normal map for the crisp edges, and cut-out openings (alpha clip) |
| `blender/setup_scene.py` | Builds the starter scene |
| `blender/export_mask.py` | Exports the `Costume` collection to the app |

Regenerate the starter after changing `src/doomMask.ts`: run `npm run dev`, open `/tools/export-mask.html` and download it.

The setup and export scripts were tested with Blender 4.2's Python module: the round trip reproduces the starter's
geometry exactly.
