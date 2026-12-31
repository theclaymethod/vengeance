"""Build the shared gallery studio mesh in Blender 5.3 Cycles (Metal),
export WebGPU geometry, and path-trace ground-truth training + unseen eval renders.

Usage:
  BLENDER=/Applications/Blender.app/Contents/MacOS/Blender
  "$BLENDER" -b --factory-startup --python-exit-code 1 -P render_gt.py -- preview
  "$BLENDER" -b --factory-startup --python-exit-code 1 -P render_gt.py -- dataset 96
  "$BLENDER" -b --factory-startup --python-exit-code 1 -P render_gt.py -- eval
"""

import json
import math
import sys
import time
from math import cos, pi, radians, sin
from pathlib import Path

import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
import scene_def as sd

ROOT = Path(__file__).resolve().parent
ASSETS = ROOT / "assets"
WORK = ROOT / ".scratch"
TRAIN_DIR = WORK / "train"
EVAL_DIR = WORK / "eval"
for d in (ASSETS, WORK, TRAIN_DIR, EVAL_DIR):
    d.mkdir(parents=True, exist_ok=True)


def make_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    s = bpy.context.scene
    s.render.engine = "CYCLES"
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "METAL"
    prefs.refresh_devices()
    for d in prefs.devices:
        d.use = d.type == "METAL"
    s.cycles.device = "GPU"
    s.cycles.max_bounces = 6
    s.cycles.diffuse_bounces = 4
    s.cycles.glossy_bounces = 3
    s.cycles.transmission_bounces = 0
    s.cycles.transparent_max_bounces = 0
    s.cycles.sample_clamp_indirect = 8.0
    s.cycles.use_adaptive_sampling = False
    s.cycles.use_denoising = True
    try:
        s.cycles.denoiser = "OPENIMAGEDENOISE"
        s.cycles.denoising_input_passes = "RGB_ALBEDO_NORMAL"
    except Exception:
        pass
    s.render.use_persistent_data = True
    s.render.resolution_percentage = 100
    s.render.filter_size = 1.0
    s.view_settings.view_transform = "Standard"
    s.view_settings.look = "None"
    s.view_settings.exposure = 0.0
    s.view_settings.gamma = 1.0

    # World cool sky fill (matches SKY_COLOR * SKY_STRENGTH in WebGPU)
    world = bpy.data.worlds.new("StudioWorld")
    s.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes["Background"]
    bg.inputs[0].default_value = (*sd.SKY_COLOR, 1.0)
    bg.inputs[1].default_value = sd.SKY_STRENGTH

    # View layer passes
    vl = s.view_layers[0]
    vl.use_pass_combined = True
    vl.use_pass_position = True
    vl.use_pass_normal = True
    vl.use_pass_diffuse_direct = True
    vl.use_pass_diffuse_indirect = True
    vl.use_pass_diffuse_color = True
    vl.use_pass_glossy_direct = True
    vl.use_pass_glossy_indirect = True
    vl.use_pass_material_index = True
    vl.use_pass_z = True
    vl.update_render_passes()

    return s


def make_material(name, rgb, roughness, pass_index):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    mat.pass_index = int(pass_index)
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (*rgb, 1.0)
    bsdf.inputs["Roughness"].default_value = float(roughness)
    bsdf.inputs["Metallic"].default_value = 0.0
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = 0.5
    return mat, bsdf


class MeshCollector:
    """Collects exact Blender triangle geometry for WebGPU export in lockstep."""

    def __init__(self, scene):
        self.scene = scene
        self.verts = []
        self.indices = []
        self.offset = 0

    def add_quad_flat(self, p0, p1, p2, p3, normal, mat, tag, uvs=None):
        """Add one flat-shaded quad (2 triangles) with explicit outward normal."""
        pts = [Vector(p0), Vector(p1), Vector(p2), Vector(p3)]
        n = Vector(normal).normalized()
        # Ensure triangle winding matches given normal
        tri_n = (pts[1] - pts[0]).cross(pts[2] - pts[0])
        if tri_n.dot(n) < 0:
            pts = [pts[0], pts[3], pts[2], pts[1]]
            if uvs is not None:
                uvs = [uvs[0], uvs[3], uvs[2], uvs[1]]
        if uvs is None:
            uvs = [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)]
        faces = [(0, 1, 2), (0, 2, 3)]
        self._push_blender_mesh(mat.name, mat, pts, faces, [n] * 4, tag, uvs, smooth=False)

    def add_box_flat(self, xmin, xmax, ymin, ymax, zmin, zmax, mat, tag):
        faces = [
            ((xmin, ymin, zmin), (xmax, ymin, zmin), (xmax, ymax, zmin), (xmin, ymax, zmin), (0, 0, -1)),
            ((xmin, ymin, zmax), (xmax, ymin, zmax), (xmax, ymax, zmax), (xmin, ymax, zmax), (0, 0, 1)),
            ((xmin, ymin, zmin), (xmax, ymin, zmin), (xmax, ymin, zmax), (xmin, ymin, zmax), (0, -1, 0)),
            ((xmin, ymax, zmin), (xmax, ymax, zmin), (xmax, ymax, zmax), (xmin, ymax, zmax), (0, 1, 0)),
            ((xmin, ymin, zmin), (xmin, ymax, zmin), (xmin, ymax, zmax), (xmin, ymin, zmax), (-1, 0, 0)),
            ((xmax, ymin, zmin), (xmax, ymax, zmin), (xmax, ymax, zmax), (xmax, ymin, zmax), (1, 0, 0)),
        ]
        for p0, p1, p2, p3, n in faces:
            self.add_quad_flat(p0, p1, p2, p3, n, mat, tag)

    def add_cylinder(self, cx, cy, z0, z1, r0, r1, segs, mat, tag, cap_top=True, cap_bot=False):
        # Smooth side wall
        coords, normals, uvs, faces = [], [], [], []
        slope = (r0 - r1) / max(z1 - z0, 1e-6)
        for i in range(segs):
            ang = 2.0 * pi * i / segs
            ca, sa = cos(ang), sin(ang)
            n = Vector((ca, sa, slope)).normalized()
            coords.append(Vector((cx + r0 * ca, cy + r0 * sa, z0)))
            normals.append(n)
            uvs.append((i / segs, 0.0))
            coords.append(Vector((cx + r1 * ca, cy + r1 * sa, z1)))
            normals.append(n)
            uvs.append((i / segs, 1.0))
        for i in range(segs):
            j = (i + 1) % segs
            a, b, c, d = 2 * i, 2 * j, 2 * j + 1, 2 * i + 1
            faces.extend([(a, b, c), (a, c, d)])
        self._push_blender_mesh(mat.name + "_cyl", mat, coords, faces, normals, tag, uvs, smooth=True)

        if cap_top:
            tc, tn, tu, tf = [Vector((cx, cy, z1))], [Vector((0, 0, 1))], [(0.5, 0.5)], []
            for i in range(segs):
                ang = 2.0 * pi * i / segs
                tc.append(Vector((cx + r1 * cos(ang), cy + r1 * sin(ang), z1)))
                tn.append(Vector((0, 0, 1)))
                tu.append((0.5 + 0.5 * cos(ang), 0.5 + 0.5 * sin(ang)))
            for i in range(segs):
                j = (i + 1) % segs
                tf.append((0, 1 + i, 1 + j))
            self._push_blender_mesh(mat.name + "_cap", mat, tc, tf, tn, tag, tu, smooth=False)

        if cap_bot:
            bc, bn, bu, bf = [Vector((cx, cy, z0))], [Vector((0, 0, -1))], [(0.5, 0.5)], []
            for i in range(segs):
                ang = 2.0 * pi * i / segs
                bc.append(Vector((cx + r0 * cos(ang), cy + r0 * sin(ang), z0)))
                bn.append(Vector((0, 0, -1)))
                bu.append((0.5 + 0.5 * cos(ang), 0.5 + 0.5 * sin(ang)))
            for i in range(segs):
                j = (i + 1) % segs
                bf.append((0, 1 + j, 1 + i))
            self._push_blender_mesh(mat.name + "_bot", mat, bc, bf, bn, tag, bu, smooth=False)

    def add_sphere(self, center, radius, nu, nv, mat, tag):
        cx, cy, cz = center
        coords, normals, uvs, faces = [], [], [], []
        for i in range(nu):
            theta = pi * (i + 0.0) / (nu - 1)
            # Clamp poles slightly off zero radius for clean normals
            st = max(sin(theta), 1e-4)
            ct = cos(theta)
            for j in range(nv):
                phi = 2.0 * pi * j / nv
                nx, ny, nz = st * cos(phi), st * sin(phi), ct
                n = Vector((nx, ny, nz)).normalized()
                coords.append(Vector((cx + radius * n.x, cy + radius * n.y, cz + radius * n.z)))
                normals.append(n)
                uvs.append((j / nv, i / (nu - 1)))
        for i in range(nu - 1):
            for j in range(nv):
                j2 = (j + 1) % nv
                a = i * nv + j
                b = (i + 1) * nv + j
                c = (i + 1) * nv + j2
                d = i * nv + j2
                faces.extend([(a, b, c), (a, c, d)])
        self._push_blender_mesh(mat.name + "_sphere", mat, coords, faces, normals, tag, uvs, smooth=True)

    def add_torus(self, center, major_r, minor_r, rot_euler_deg, nu, nv, mat, tag):
        rot = Euler(tuple(radians(a) for a in rot_euler_deg), "XYZ").to_matrix()
        ctr = Vector(center)
        coords, normals, uvs, faces = [], [], [], []
        for i in range(nu):
            u = 2.0 * pi * i / nu
            cu, su = cos(u), sin(u)
            for j in range(nv):
                v = 2.0 * pi * j / nv
                cv, sv = cos(v), sin(v)
                local_p = Vector(((major_r + minor_r * cv) * cu, (major_r + minor_r * cv) * su, minor_r * sv))
                local_n = Vector((cv * cu, cv * su, sv)).normalized()
                coords.append(ctr + rot @ local_p)
                normals.append((rot @ local_n).normalized())
                uvs.append((i / nu, j / nv))
        for i in range(nu):
            i2 = (i + 1) % nu
            for j in range(nv):
                j2 = (j + 1) % nv
                a = i * nv + j
                b = i2 * nv + j
                c = i2 * nv + j2
                d = i * nv + j2
                faces.extend([(a, b, c), (a, c, d)])
        self._push_blender_mesh(mat.name + "_torus", mat, coords, faces, normals, tag, uvs, smooth=True)

    def _push_blender_mesh(self, name, mat, coords, faces, normals, tag, uvs, smooth=True):
        data = bpy.data.meshes.new(name)
        data.from_pydata([tuple(c) for c in coords], [], faces)
        data.materials.append(mat)
        if smooth:
            data.polygons.foreach_set("use_smooth", np.ones(len(faces), dtype=bool))
        data.update()
        obj = bpy.data.objects.new(name, data)
        self.scene.collection.objects.link(obj)

        # Store identical vertex/index buffer for WebGPU
        v_arr = np.array([
            [c.x, c.y, c.z, n.x, n.y, n.z, float(tag), float(uv[0]), float(uv[1])]
            for c, n, uv in zip(coords, normals, uvs)
        ], dtype=np.float32)
        f_arr = np.array(faces, dtype=np.uint32) + self.offset
        self.verts.append(v_arr)
        self.indices.append(f_arr.ravel())
        self.offset += len(v_arr)

    def export(self, out_dir):
        v = np.concatenate(self.verts, axis=0).astype(np.float32)
        idx = np.concatenate(self.indices, axis=0).astype(np.uint32)
        v.tofile(out_dir / "room.vertices")
        idx.tofile(out_dir / "room.indices")
        meta = {"vertices": int(len(v)), "triangles": int(len(idx) // 3), "stride_floats": 9}
        (out_dir / "room.json").write_text(json.dumps(meta, indent=2))
        print(f"Exported studio mesh: {meta['vertices']} verts, {meta['triangles']} tris", flush=True)


def build_studio(scene, export_mesh=True):
    mat_floor, bsdf_floor = make_material("Floor", (0.6, 0.55, 0.5), 0.5, sd.TAG_FLOOR)
    mat_wall, bsdf_wall = make_material("Wall", (0.8, 0.78, 0.74), sd.WALL_ROUGHNESS, sd.TAG_WALL)
    mat_ceil, _ = make_material("Ceiling", sd.CEILING_ALBEDO, sd.CEILING_ROUGHNESS, sd.TAG_CEILING)
    mat_statue, _ = make_material("Statue", sd.STATUE_ALBEDO, sd.STATUE_ROUGHNESS, sd.TAG_STATUE)
    mat_neutral, _ = make_material("Neutral", sd.NEUTRAL_WALL_ALBEDO, sd.NEUTRAL_WALL_ROUGHNESS, sd.TAG_NEUTRAL)

    mc = MeshCollector(scene)
    x0, x1 = sd.ROOM_X_MIN, sd.ROOM_X_MAX
    y0, y1 = sd.ROOM_Y_MIN, sd.ROOM_Y_MAX
    z0, z1 = sd.ROOM_Z_MIN, sd.ROOM_Z_MAX

    # Floor (facing +Z)
    mc.add_quad_flat((x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0), (0, 0, 1), mat_floor, sd.TAG_FLOOR)
    # Ceiling (facing -Z)
    mc.add_quad_flat((x0, y0, z1), (x0, y1, z1), (x1, y1, z1), (x1, y0, z1), (0, 0, -1), mat_ceil, sd.TAG_CEILING)
    # Back wall Y = y1 (facing -Y)
    mc.add_quad_flat((x0, y1, z0), (x1, y1, z0), (x1, y1, z1), (x0, y1, z1), (0, -1, 0), mat_wall, sd.TAG_WALL)
    # Left wall X = x0 (facing +X)
    mc.add_quad_flat((x0, y0, z0), (x0, y1, z0), (x0, y1, z1), (x0, y0, z1), (1, 0, 0), mat_wall, sd.TAG_WALL)

    # Right wall with crisp recessed architectural window opening (X in [x1, x1 + WALL_THICKNESS])
    wy0, wy1 = sd.WIN_Y_MIN, sd.WIN_Y_MAX
    wz0, wz1 = sd.WIN_Z_MIN, sd.WIN_Z_MAX
    xt = x1 + sd.WALL_THICKNESS
    # Sill (below window)
    mc.add_box_flat(x1, xt, y0, y1, z0, wz0, mat_neutral, sd.TAG_NEUTRAL)
    # Header (above window)
    mc.add_box_flat(x1, xt, y0, y1, wz1, z1, mat_neutral, sd.TAG_NEUTRAL)
    # Front jamb (y0..wy0)
    mc.add_box_flat(x1, xt, y0, wy0, wz0, wz1, mat_neutral, sd.TAG_NEUTRAL)
    # Back jamb (wy1..y1)
    mc.add_box_flat(x1, xt, wy1, y1, wz0, wz1, mat_neutral, sd.TAG_NEUTRAL)

    # Central sculptural gallery totem on stepped plinth
    sx, sy = sd.STATUE_XY
    mc.add_cylinder(sx, sy, 0.0, sd.PLINTH_BASE_H, sd.PLINTH_BASE_R, sd.PLINTH_BASE_R, 48, mat_neutral, sd.TAG_NEUTRAL, cap_top=True)
    mc.add_cylinder(sx, sy, sd.PLINTH_BASE_H, sd.PLINTH_TOP_H, sd.PLINTH_TOP_R, sd.PLINTH_TOP_R, 48, mat_neutral, sd.TAG_NEUTRAL, cap_top=True)
    mc.add_cylinder(sx, sy, sd.PLINTH_TOP_H, sd.STEM_H_TOP, sd.STEM_R_BOT, sd.STEM_R_TOP, 32, mat_statue, sd.TAG_STATUE, cap_top=True)
    # Sculpted sphere (generous downward-facing underside!)
    mc.add_sphere(sd.SPHERE_CENTER, sd.SPHERE_R, 36, 48, mat_statue, sd.TAG_STATUE)
    # Tilted sculptural torus ring halo (strong curved underside!)
    mc.add_torus(
        sd.TORUS_CENTER,
        sd.TORUS_MAJOR_R,
        sd.TORUS_MINOR_R,
        (sd.TORUS_TILT_X_DEG, 0.0, sd.TORUS_TILT_Z_DEG),
        64,
        24,
        mat_statue,
        sd.TAG_STATUE,
    )

    if export_mesh:
        mc.export(ASSETS)

    # Directional Sun lamp (SUN light pointing from sun_dir toward origin)
    sun_data = bpy.data.lights.new("Sun", type="SUN")
    sun_data.color = sd.SUN_COLOR
    sun_data.energy = sd.SUN_ENERGY
    sun_data.angle = radians(1.2)  # crisp yet slightly soft sunlight shadow edge
    sun_obj = bpy.data.objects.new("Sun", sun_data)
    scene.collection.objects.link(sun_obj)

    # Perspective camera
    cam_data = bpy.data.cameras.new("Camera")
    cam_data.type = "PERSP"
    cam_data.sensor_fit = "VERTICAL"
    cam_obj = bpy.data.objects.new("Camera", cam_data)
    scene.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    return bsdf_floor, bsdf_wall, sun_obj, cam_obj


def set_camera(cam_obj, cam_cfg, width, height):
    eye = Vector(cam_cfg["eye"])
    target = Vector(cam_cfg["target"])
    cam_obj.location = eye
    direction = (target - eye).normalized()
    # Blender camera looks along -Z with +Y up
    cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    fov_y = radians(cam_cfg["fov_y_deg"])
    cam_obj.data.angle_y = fov_y
    cam_obj.data.sensor_width = 36.0 * (width / height)
    cam_obj.data.sensor_height = 36.0
    cam_obj.data.lens = 18.0 / math.tan(fov_y * 0.5)
    cam_obj.data.clip_start = 0.05
    cam_obj.data.clip_end = 50.0


def set_sun(sun_obj, az_deg, el_deg):
    sdir = sd.sun_direction_to_light(az_deg, el_deg)
    sun_obj.location = Vector(tuple(sdir * 8.0))
    # Blender light shines along its local -Z axis, so track -Z toward -sdir (i.e. +Z toward +sdir)
    sun_obj.rotation_euler = Vector(tuple(sdir)).to_track_quat("Z", "Y").to_euler()


def set_materials(bsdf_floor, bsdf_wall, cfg):
    f = cfg["floor_rgb"]
    w = cfg["wall_rgb"]
    r = cfg["floor_roughness"]
    bsdf_floor.inputs["Base Color"].default_value = (f[0], f[1], f[2], 1.0)
    bsdf_floor.inputs["Roughness"].default_value = float(r)
    bsdf_wall.inputs["Base Color"].default_value = (w[0], w[1], w[2], 1.0)


def setup_compositor_outputs(scene, out_dir):
    """Write exact linear float32 buffers for each pass using Blender 5.3 compositor."""
    tree = bpy.data.node_groups.new("StudioComp", "CompositorNodeTree")
    scene.compositing_node_group = tree

    rl = tree.nodes.new("CompositorNodeRLayers")
    rl.scene = scene
    rl.layer = scene.view_layers[0].name
    out_node = tree.nodes.new("CompositorNodeOutputFile")
    out_node.directory = str(out_dir)
    out_node.file_name = ""
    out_node.format.media_type = "IMAGE"
    out_node.format.file_format = "OPEN_EXR"
    out_node.format.color_depth = "32"
    out_node.format.color_mode = "RGBA"

    # Match Blender 5.3 pass socket names (Combined is "Image")
    slot_map = [
        ("Combined", "Image", "RGBA"),
        ("Position", "Position", "VECTOR"),
        ("Normal", "Normal", "VECTOR"),
        ("DiffDir", "Diffuse Direct", "RGBA"),
        ("DiffInd", "Diffuse Indirect", "RGBA"),
        ("DiffCol", "Diffuse Color", "RGBA"),
        ("GlossDir", "Glossy Direct", "RGBA"),
        ("GlossInd", "Glossy Indirect", "RGBA"),
        ("IndexMA", "Material Index", "FLOAT"),
    ]
    linked = []
    out_node.file_output_items.clear()
    for name, sock_name, sock_type in slot_map:
        actual = sock_name if sock_name in rl.outputs else (name if name in rl.outputs else None)
        if actual is None:
            continue
        out_node.file_output_items.new(sock_type, name)
        tree.links.new(rl.outputs[actual], out_node.inputs[name])
        linked.append(name)
    return linked


def load_exr_rgb(path, width, height):
    img = bpy.data.images.load(str(path), check_existing=False)
    arr = np.empty(width * height * 4, dtype=np.float32)
    img.pixels.foreach_get(arr)
    bpy.data.images.remove(img)
    # Flip vertically to top-down screen coordinates
    arr = arr.reshape(height, width, 4)[::-1, :, :].copy()
    return arr


def render_pass_bundle(scene, comp_dir, out_npz, width, height, samples, save_png=None, denoise=True):
    """Render one view and pack linear float32 passes into a compact .npz."""
    for p in comp_dir.glob("*.exr"):
        p.unlink()
    scene.render.resolution_x = width
    scene.render.resolution_y = height
    scene.cycles.samples = int(samples)
    scene.cycles.use_denoising = bool(denoise)
    scene.frame_set(1)
    # Discard dummy main render output into .scratch/tmp_render.exr
    scene.render.image_settings.file_format = "PNG" if save_png else "HDR"
    scene.render.image_settings.color_mode = "RGB"
    scene.render.filepath = str(save_png) if save_png else str(comp_dir / "dummy.hdr")
    bpy.ops.render.render(write_still=bool(save_png))

    # Load each single-layer EXR written by compositor
    def find_pass(name):
        matches = sorted(comp_dir.glob(f"*{name}*.exr"))
        return matches[0] if matches else None

    data = {}
    for key in ["Combined", "Position", "Normal", "DiffDir", "DiffInd", "DiffCol", "GlossDir", "GlossInd"]:
        fp = find_pass(key)
        if fp is not None:
            arr = load_exr_rgb(fp, width, height)
            data[key] = arr[:, :, :3].astype(np.float16 if key not in ("Position", "Normal") else np.float32)
    fp_idx = find_pass("IndexMA")
    if fp_idx is not None:
        arr = load_exr_rgb(fp_idx, width, height)
        data["IndexMA"] = np.rint(arr[:, :, 0]).astype(np.uint8)
    np.savez_compressed(out_npz, **data)


def render_preview_mode(scene, bsdf_floor, bsdf_wall, sun_obj, cam_obj, comp_dir):
    t0 = time.perf_counter()
    width, height = 512, 384
    set_camera(cam_obj, sd.HERO_CAMERA, width, height)
    for p in sd.UNSEEN_PRESETS:
        if not p["proof_hero"]:
            continue
        set_materials(bsdf_floor, bsdf_wall, p)
        set_sun(sun_obj, p["sun_azimuth_deg"], p["sun_elevation_deg"])
        ts = time.perf_counter()
        png_path = WORK / f"preview_{p['id']}.png"
        npz_path = WORK / f"preview_{p['id']}.npz"
        render_pass_bundle(scene, comp_dir, npz_path, width, height, samples=64, save_png=png_path, denoise=True)
        # Also report ceiling & statue underside DiffInd mean to verify dramatic bounce!
        d = np.load(npz_path)
        pos, nrm, ind, idx = d["Position"], d["Normal"], d["DiffInd"].astype(np.float32), d["IndexMA"]
        ceil_mask = idx == int(sd.TAG_CEILING)
        under_mask = (idx == int(sd.TAG_STATUE)) & (nrm[:, :, 2] < -0.25)
        print(
            f"preview {p['id']:8s}: {time.perf_counter()-ts:.2f}s | "
            f"ceil_ind={ind[ceil_mask].mean(axis=0).round(3)} | "
            f"statue_under_ind={ind[under_mask].mean(axis=0).round(3)} (n={under_mask.sum()})",
            flush=True,
        )
    print(f"Total preview: {time.perf_counter()-t0:.2f}s", flush=True)


def save_tonemapped_png(linear_rgb, path):
    disp = sd.linear_to_srgb(sd.tonemap_aces(linear_rgb))
    h, w, _ = disp.shape
    rgba = np.ones((h, w, 4), dtype=np.float32)
    rgba[:, :, :3] = disp[::-1, :, :]  # Blender image buffer is bottom-up
    img = bpy.data.images.new("_tm_out", w, h, alpha=False, float_buffer=False)
    img.pixels.foreach_set(rgba.ravel())
    img.filepath_raw = str(path)
    img.file_format = "PNG"
    img.save()
    bpy.data.images.remove(img)


def render_eval_mode(scene, bsdf_floor, bsdf_wall, sun_obj, cam_obj, comp_dir):
    t0 = time.perf_counter()
    width, height = 640, 480
    # Render high-SPP GT for ALL unseen presets (hero camera) + alternate views for crimson & emerald
    for p in sd.UNSEEN_PRESETS:
        set_materials(bsdf_floor, bsdf_wall, p)
        set_sun(sun_obj, p["sun_azimuth_deg"], p["sun_elevation_deg"])
        set_camera(cam_obj, sd.HERO_CAMERA, width, height)
        ts = time.perf_counter()
        png_path = EVAL_DIR / f"gt_{p['id']}.png"
        npz_path = EVAL_DIR / f"gt_{p['id']}.npz"
        render_pass_bundle(scene, comp_dir, npz_path, width, height, samples=192, save_png=None, denoise=True)
        d = np.load(npz_path)
        save_tonemapped_png(d["Combined"].astype(np.float32), png_path)
        if p["proof_hero"] or p["id"] == "cobalt":
            save_tonemapped_png(d["Combined"].astype(np.float32), ASSETS / f"gt_{p['id']}.png")
        print(f"eval {p['id']:15s}: {time.perf_counter()-ts:.2f}s -> {png_path.name}", flush=True)
    # Also save secondary orbit views for unseen crimson & emerald
    for pid in ("crimson", "emerald"):
        p = next(x for x in sd.UNSEEN_PRESETS if x["id"] == pid)
        set_materials(bsdf_floor, bsdf_wall, p)
        set_sun(sun_obj, p["sun_azimuth_deg"], p["sun_elevation_deg"])
        for vi in (1, 2):
            set_camera(cam_obj, sd.EVAL_CAMERAS[vi], width, height)
            ts = time.perf_counter()
            png_path = EVAL_DIR / f"gt_{pid}_v{vi}.png"
            npz_path = EVAL_DIR / f"gt_{pid}_v{vi}.npz"
            render_pass_bundle(scene, comp_dir, npz_path, width, height, samples=128, save_png=None, denoise=True)
            d = np.load(npz_path)
            save_tonemapped_png(d["Combined"].astype(np.float32), png_path)
            print(f"eval {pid}_v{vi:d}         : {time.perf_counter()-ts:.2f}s", flush=True)
    print(f"Total eval: {time.perf_counter()-t0:.2f}s", flush=True)


def render_dataset_mode(scene, bsdf_floor, bsdf_wall, sun_obj, cam_obj, comp_dir, n_configs):
    t0 = time.perf_counter()
    configs = sd.sample_training_configs(n_configs, seed=2026)
    (WORK / "train_configs.json").write_text(json.dumps(configs, indent=2))
    # Verify ZERO overlap with excluded presets!
    for c in configs:
        assert not sd.is_excluded_material(c["floor_rgb"], c["wall_rgb"]), f"Leak in {c}"

    width, height = 256, 192
    # Compact point cloud sampling directly inside Blender to keep disk super tiny!
    rng = np.random.default_rng(1337)
    samples_x_pos, samples_x_nrm, samples_x_tag = [], [], []
    samples_x_sun, samples_x_mat = [], []
    samples_y_ind = []

    for i, c in enumerate(configs):
        set_materials(bsdf_floor, bsdf_wall, c)
        set_sun(sun_obj, c["sun_azimuth_deg"], c["sun_elevation_deg"])
        sdir = sd.sun_direction_to_light(c["sun_azimuth_deg"], c["sun_elevation_deg"])
        mat_vec = np.array([*c["floor_rgb"], *c["wall_rgb"], c["floor_roughness"]], dtype=np.float32)

        pts_p, pts_n, pts_t, pts_y = [], [], [], []
        for cam_cfg, n_pick in ((sd.HERO_CAMERA, 6500), (sd.UNDERSIDE_CAMERA, 3500)):
            set_camera(cam_obj, cam_cfg, width, height)
            tmp_npz = WORK / "_tmp_frame.npz"
            # Denoise off? Wait: keep denoise ON so DiffInd is ultra-clean at 48 SPP!
            render_pass_bundle(scene, comp_dir, tmp_npz, width, height, samples=48, save_png=None, denoise=True)
            d = np.load(tmp_npz)
            pos = d["Position"].reshape(-1, 3)
            nrm = d["Normal"].reshape(-1, 3)
            ind = d["DiffInd"].astype(np.float32).reshape(-1, 3)
            idx = d["IndexMA"].reshape(-1)
            # Valid geometry pixels (non-zero normal, finite values)
            nlen = np.linalg.norm(nrm, axis=1)
            valid = (nlen > 0.5) & np.isfinite(ind).all(axis=1) & np.isfinite(pos).all(axis=1)
            valid &= (pos[:, 0] >= sd.ROOM_X_MIN - 0.25) & (pos[:, 0] <= sd.ROOM_X_MAX + 0.25)
            valid &= (pos[:, 1] >= sd.ROOM_Y_MIN - 0.25) & (pos[:, 1] <= sd.ROOM_Y_MAX + 0.25)
            valid &= (pos[:, 2] >= -0.05) & (pos[:, 2] <= sd.ROOM_Z_MAX + 0.05)
            ids = np.flatnonzero(valid)

            # Up-weight statue and ceiling pixels so small high-value bounce zones stay crisp!
            statue_ids = ids[idx[ids] == int(sd.TAG_STATUE)]
            ceil_ids = ids[idx[ids] == int(sd.TAG_CEILING)]
            other_ids = ids[(idx[ids] != int(sd.TAG_STATUE)) & (idx[ids] != int(sd.TAG_CEILING))]

            pick_s = rng.choice(statue_ids, min(len(statue_ids), int(n_pick * 0.30)), replace=False) if len(statue_ids) else np.array([], dtype=int)
            pick_c = rng.choice(ceil_ids, min(len(ceil_ids), int(n_pick * 0.25)), replace=False) if len(ceil_ids) else np.array([], dtype=int)
            rem = n_pick - len(pick_s) - len(pick_c)
            pick_o = rng.choice(other_ids, min(len(other_ids), rem), replace=False) if len(other_ids) and rem > 0 else np.array([], dtype=int)
            pick = np.concatenate([pick_s, pick_c, pick_o])

            pts_p.append(pos[pick])
            pts_n.append(nrm[pick] / nlen[pick, None])
            pts_t.append(idx[pick].astype(np.float32))
            pts_y.append(np.clip(ind[pick], 0.0, 12.0))

        p_all = np.concatenate(pts_p, axis=0)
        n_all = np.concatenate(pts_n, axis=0)
        t_all = np.concatenate(pts_t, axis=0)
        y_all = np.concatenate(pts_y, axis=0)
        samples_x_pos.append(p_all.astype(np.float16))
        samples_x_nrm.append(n_all.astype(np.float16))
        samples_x_tag.append(t_all.astype(np.uint8))
        samples_x_sun.append(np.broadcast_to(sdir, p_all.shape).copy().astype(np.float16))
        samples_x_mat.append(np.broadcast_to(mat_vec, (len(p_all), 7)).copy().astype(np.float16))
        samples_y_ind.append(y_all.astype(np.float16))

        if (i + 1) % 8 == 0 or i == 0 or (i + 1) == n_configs:
            el = time.perf_counter() - t0
            print(f"dataset {i+1:3d}/{n_configs}: {el:.1f}s ({el/(i+1):.2f}s/cfg)", flush=True)

    np.savez_compressed(
        TRAIN_DIR / "dataset.npz",
        pos=np.concatenate(samples_x_pos, axis=0),
        nrm=np.concatenate(samples_x_nrm, axis=0),
        tag=np.concatenate(samples_x_tag, axis=0),
        sun=np.concatenate(samples_x_sun, axis=0),
        mat=np.concatenate(samples_x_mat, axis=0),
        ind=np.concatenate(samples_y_ind, axis=0),
    )
    print(f"Saved dataset.npz with {sum(len(a) for a in samples_y_ind):,} samples in {time.perf_counter()-t0:.1f}s", flush=True)


def main():
    args = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else ["preview"]
    mode = args[0]
    scene = make_scene()
    bsdf_floor, bsdf_wall, sun_obj, cam_obj = build_studio(scene, export_mesh=True)
    comp_dir = WORK / "comp"
    comp_dir.mkdir(exist_ok=True)
    linked = setup_compositor_outputs(scene, comp_dir)
    print("Compositor passes:", linked, flush=True)

    if mode == "preview":
        render_preview_mode(scene, bsdf_floor, bsdf_wall, sun_obj, cam_obj, comp_dir)
    elif mode == "eval":
        render_eval_mode(scene, bsdf_floor, bsdf_wall, sun_obj, cam_obj, comp_dir)
    elif mode == "dataset":
        n_cfg = int(args[1]) if len(args) > 1 else 96
        render_dataset_mode(scene, bsdf_floor, bsdf_wall, sun_obj, cam_obj, comp_dir, n_cfg)
    else:
        raise ValueError(f"Unknown mode: {mode}")


if __name__ == "__main__":
    main()
