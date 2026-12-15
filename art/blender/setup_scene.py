"""
Doom try-on: Blender starter scene (Blender 4.x).

Open Blender → Scripting tab → Open this file → Run Script.
It builds a scene where 1 Blender unit = 1 cm of the tracker's canonical face (unit system off), with:
  - REF_canonical_face: the face the tracker fits to every frame (do not move it)
  - REF_head_volume:    the app's invisible head stand-in (keep the hood outside it)
  - Costume/...:        the current placeholder mask, ready to refine or replace
Everything in the "Costume" collection is what export_mask.py writes out.
"""
import os
import bpy

COSTUME = "Costume"
REFERENCE = "Reference"


def here():
    try:
        t = bpy.context.space_data.text
        if t and t.filepath:
            return os.path.dirname(bpy.path.abspath(t.filepath))
    except Exception:
        pass
    return os.path.dirname(os.path.abspath(__file__))


def collection(name):
    col = bpy.data.collections.get(name) or bpy.data.collections.new(name)
    if col.name not in bpy.context.scene.collection.children:
        bpy.context.scene.collection.children.link(col)
    return col


def move_to(objs, col):
    for o in objs:
        for c in list(o.users_collection):
            c.objects.unlink(o)
        col.objects.link(o)


def main():
    starter = os.path.normpath(os.path.join(here(), "..", "starter"))
    scene = bpy.context.scene

    # Clean slate (default cube, light, camera).
    for o in list(scene.objects):
        bpy.data.objects.remove(o, do_unlink=True)

    # 1 unit = 1 cm by convention. Unit system stays off on purpose: a metric scale here makes
    # the glTF importer/exporter rescale everything ×100 and the mask would no longer fit.
    scene.unit_settings.system = "NONE"
    scene.unit_settings.scale_length = 1.0

    ref = collection(REFERENCE)
    costume = collection(COSTUME)

    # Y-up / -Z-forward import matches glTF, so the round trip to the app is exact.
    bpy.ops.wm.obj_import(filepath=os.path.join(starter, "canonical_face_model.obj"),
                          forward_axis="NEGATIVE_Z", up_axis="Y")
    face = bpy.context.selected_objects[0]
    face.name = "REF_canonical_face"
    face.display_type = "WIRE"
    face.hide_select = True
    move_to([face], ref)

    # Matches buildHeadOccluders() in src/hood.ts (converted to Blender's Z-up axes).
    bpy.ops.mesh.primitive_uv_sphere_add(segments=32, ring_count=16)
    head = bpy.context.active_object
    head.name = "REF_head_volume"
    head.scale = (7.4, 9.0, 10.4)          # x, depth, height
    head.location = (0.0, 6.0, 1.6)        # glTF (x, y, z) = (0, 1.6, -6) → Blender (x, -z, y)
    head.display_type = "WIRE"
    head.hide_select = True
    move_to([head], ref)

    bpy.ops.import_scene.gltf(filepath=os.path.join(starter, "doom_mask_starter.glb"))
    move_to(list(bpy.context.selected_objects), costume)

    # Frame the face in the viewport.
    for area in bpy.context.screen.areas:
        if area.type == "VIEW_3D":
            area.spaces.active.clip_start = 0.1
            area.spaces.active.clip_end = 5000
    print("Doom try-on scene ready. Edit objects in the 'Costume' collection, then run export_mask.py.")


main()
