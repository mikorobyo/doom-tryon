"""
Doom try-on: export the "Costume" collection to the app (Blender 4.x).

Run from Blender's Scripting tab. Writes public/costumes/doom/mask.glb in this repo,
which the app loads instead of its built-in placeholder. Then run, from the repo root:
    npm run check:glb public/costumes/doom/mask.glb
"""
import os
import bpy


def here():
    try:
        t = bpy.context.space_data.text
        if t and t.filepath:
            return os.path.dirname(bpy.path.abspath(t.filepath))
    except Exception:
        pass
    return os.path.dirname(os.path.abspath(__file__))


out = os.path.normpath(os.path.join(here(), "..", "..", "public", "costumes", "doom", "mask.glb"))
os.makedirs(os.path.dirname(out), exist_ok=True)

col = bpy.data.collections["Costume"]
for o in list(bpy.context.view_layer.objects):
    o.select_set(False)
for o in list(col.all_objects):  # snapshot: iterating live while selecting can crash Blender
    o.hide_select = False
    o.select_set(True)

bpy.ops.export_scene.gltf(
    filepath=out,
    export_format="GLB",
    use_selection=True,
    export_yup=True,          # glTF is Y-up; the app's canonical face space is too
    export_apply=True,        # apply modifiers (subdivision, bevels, mirror)
    export_image_format="AUTO",
)
print("Exported", out)
