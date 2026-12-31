"""Shared architectural gallery studio definition, materials, and lighting constants.

Single source of truth imported by render_gt.py, train.py, evaluate.py, and proof.py.
Coordinate system: right-handed Z-up (matching Blender natively and WebGPU directly).
  X: left (-2.2) to right (+2.2, window wall)
  Y: front open side (-2.6) to back wall (+2.2)
  Z: floor (0.0) to ceiling (2.8)
"""

import math
import numpy as np

# Room interior bounds (meters)
ROOM_X_MIN, ROOM_X_MAX = -2.2, 2.2
ROOM_Y_MIN, ROOM_Y_MAX = -2.6, 2.2
ROOM_Z_MIN, ROOM_Z_MAX = 0.0, 2.8

# Tall architectural window opening on right wall (X = ROOM_X_MAX)
WIN_Y_MIN, WIN_Y_MAX = -1.05, 1.05
WIN_Z_MIN, WIN_Z_MAX = 0.20, 2.40
WALL_THICKNESS = 0.16

# Neutral architectural surface albedos (linear RGB)
CEILING_ALBEDO = (0.90, 0.89, 0.87)
CEILING_ROUGHNESS = 0.85

STATUE_ALBEDO = (0.91, 0.90, 0.88)
STATUE_ROUGHNESS = 0.72

NEUTRAL_WALL_ALBEDO = (0.87, 0.86, 0.84)
NEUTRAL_WALL_ROUGHNESS = 0.80

WALL_ROUGHNESS = 0.78

# Central statue placement (Brancusi-inspired sphere + tilted torus arch on stepped plinth)
STATUE_XY = (-0.18, 0.46)
PLINTH_BASE_R, PLINTH_BASE_H = 0.54, 0.14
PLINTH_TOP_R, PLINTH_TOP_H = 0.40, 0.50
STEM_R_BOT, STEM_R_TOP, STEM_H_TOP = 0.125, 0.088, 1.14
SPHERE_CENTER = (STATUE_XY[0], STATUE_XY[1], 1.38)
SPHERE_R = 0.33
TORUS_CENTER = (STATUE_XY[0], STATUE_XY[1], 1.40)
TORUS_MAJOR_R = 0.54
TORUS_MINOR_R = 0.105
TORUS_TILT_X_DEG = 26.0
TORUS_TILT_Z_DEG = -22.0

# Surface tags matching vertex buffer attribute and WebGPU fragment shader
TAG_FLOOR = 0.0
TAG_WALL = 1.0
TAG_CEILING = 2.0
TAG_STATUE = 3.0
TAG_NEUTRAL = 4.0

# Sun & sky lighting constants (linear HDR radiance/irradiance)
SUN_COLOR = (1.0, 0.93, 0.82)
SUN_ENERGY = 6.2  # Blender SUN irradiance W/m^2 (rich sunlit patch without clipping plinth)
SKY_COLOR = (0.48, 0.60, 0.82)
SKY_STRENGTH = 0.36  # Cool dim sky fill so floor color bleed pops dramatically

# Canonical sun angle for hero proof comparisons (comes from +X side, angled into room)
HERO_SUN_AZIMUTH_DEG = -6.0    # enters right window cleanly across center floor
HERO_SUN_ELEVATION_DEG = 36.0  # degrees above horizon

# Held-out material test presets (ALL completely excluded from training!)
# Proof sheet showcases 4 floor swaps (Oak | Crimson | Emerald | Gold) with neutral warm-white walls
# so chromatic bounce on white ceiling & statue underside is pure and unmistakable.
# Extra eval preset "cobalt" tests an unseen bold cobalt matte wall + neutral/cool floor swap!
UNSEEN_PRESETS = [
    {
        "id": "oak",
        "label": "Oak",
        "desc": "Warm Oak Floor",
        "floor_rgb": [0.56, 0.30, 0.11],
        "wall_rgb": [0.80, 0.78, 0.74],
        "floor_roughness": 0.55,
        "sun_azimuth_deg": HERO_SUN_AZIMUTH_DEG,
        "sun_elevation_deg": HERO_SUN_ELEVATION_DEG,
        "proof_hero": True,
    },
    {
        "id": "crimson",
        "label": "Crimson",
        "desc": "Crimson Velvet Floor",
        "floor_rgb": [0.74, 0.045, 0.075],
        "wall_rgb": [0.80, 0.78, 0.74],
        "floor_roughness": 0.88,
        "sun_azimuth_deg": HERO_SUN_AZIMUTH_DEG,
        "sun_elevation_deg": HERO_SUN_ELEVATION_DEG,
        "proof_hero": True,
    },
    {
        "id": "emerald",
        "label": "Emerald",
        "desc": "Emerald Jade Floor",
        "floor_rgb": [0.045, 0.62, 0.24],
        "wall_rgb": [0.80, 0.78, 0.74],
        "floor_roughness": 0.18,
        "sun_azimuth_deg": HERO_SUN_AZIMUTH_DEG,
        "sun_elevation_deg": HERO_SUN_ELEVATION_DEG,
        "proof_hero": True,
    },
    {
        "id": "gold",
        "label": "Gold",
        "desc": "Brushed Gold Floor",
        "floor_rgb": [0.92, 0.68, 0.12],
        "wall_rgb": [0.80, 0.78, 0.74],
        "floor_roughness": 0.22,
        "sun_azimuth_deg": HERO_SUN_AZIMUTH_DEG,
        "sun_elevation_deg": HERO_SUN_ELEVATION_DEG,
        "proof_hero": True,
    },
    {
        "id": "cobalt",
        "label": "Cobalt",
        "desc": "Cobalt Matte Wall + Pale Floor",
        "floor_rgb": [0.76, 0.74, 0.70],
        "wall_rgb": [0.09, 0.24, 0.78],
        "floor_roughness": 0.82,
        "sun_azimuth_deg": HERO_SUN_AZIMUTH_DEG,
        "sun_elevation_deg": HERO_SUN_ELEVATION_DEG,
        "proof_hero": False,
    },
    {
        "id": "crimson_cobalt",
        "label": "Crimson+Cobalt",
        "desc": "Crimson Floor + Cobalt Wall (cross-bounce)",
        "floor_rgb": [0.74, 0.045, 0.075],
        "wall_rgb": [0.09, 0.24, 0.78],
        "floor_roughness": 0.88,
        "sun_azimuth_deg": -20.0,
        "sun_elevation_deg": 28.0,
        "proof_hero": False,
    },
    {
        "id": "emerald_sun",
        "label": "Emerald Low-Sun",
        "desc": "Emerald Jade Floor + Low Sun",
        "floor_rgb": [0.045, 0.62, 0.24],
        "wall_rgb": [0.80, 0.78, 0.74],
        "floor_roughness": 0.18,
        "sun_azimuth_deg": 18.0,
        "sun_elevation_deg": 24.0,
        "proof_hero": False,
    },
]

# Held-out exclusion zones in material RGB space so training NEVER sees anything close
# to Oak, Crimson, Emerald, Gold, or Cobalt!
EXCLUDED_FLOOR_RGBS = [
    np.array([0.56, 0.30, 0.11]),  # Oak
    np.array([0.74, 0.045, 0.075]),  # Crimson
    np.array([0.045, 0.62, 0.24]),  # Emerald
    np.array([0.92, 0.68, 0.12]),  # Gold
]
EXCLUDED_WALL_RGBS = [
    np.array([0.09, 0.24, 0.78]),  # Cobalt
]
FLOOR_EXCLUSION_RADIUS = 0.20
WALL_EXCLUSION_RADIUS = 0.20

# Camera presets (perspective, inside/front of studio room)
HERO_CAMERA = {
    "eye": [-0.28, -2.55, 1.04],
    "target": [0.06, 0.42, 1.24],
    "fov_y_deg": 59.0,
}

# Secondary camera used strictly during training sample generation so underside & ceiling
# get dense uniform coverage in every room config!
UNDERSIDE_CAMERA = {
    "eye": [0.42, -1.78, 0.42],
    "target": [-0.14, 0.45, 1.56],
    "fov_y_deg": 68.0,
}

# Alternate orbit cameras for multi-view robustness check
EVAL_CAMERAS = [
    HERO_CAMERA,
    {
        "eye": [-1.25, -2.12, 1.38],
        "target": [0.02, 0.45, 1.18],
        "fov_y_deg": 58.0,
    },
    {
        "eye": [0.78, -2.14, 0.88],
        "target": [-0.22, 0.45, 1.28],
        "fov_y_deg": 58.0,
    },
]

# Sun angle range for randomized training
SUN_AZ_MIN, SUN_AZ_MAX = -28.0, 28.0
SUN_EL_MIN, SUN_EL_MAX = 20.0, 48.0


def sun_direction_to_light(az_deg: float, el_deg: float) -> np.ndarray:
    """Unit vector pointing FROM the room TOWARD the sun (entering through +X window)."""
    az = math.radians(az_deg)
    el = math.radians(el_deg)
    return np.array([
        math.cos(el) * math.cos(az),
        math.cos(el) * math.sin(az),
        math.sin(el),
    ], dtype=np.float32)


def floor_sun_spot_center(sun_dir: np.ndarray) -> np.ndarray:
    """Analytical centroid of where the window sun beam hits the floor (Z=0)."""
    win_center = np.array([ROOM_X_MAX, 0.5 * (WIN_Y_MIN + WIN_Y_MAX), 0.5 * (WIN_Z_MIN + WIN_Z_MAX)], dtype=np.float32)
    t = win_center[2] / max(float(sun_dir[2]), 0.1)
    hit = win_center - sun_dir * t
    return np.array([hit[0], hit[1], 0.0], dtype=np.float32)


def is_excluded_material(floor_rgb, wall_rgb):
    f = np.asarray(floor_rgb, dtype=np.float32)
    w = np.asarray(wall_rgb, dtype=np.float32)
    for ef in EXCLUDED_FLOOR_RGBS:
        if float(np.linalg.norm(f - ef)) < FLOOR_EXCLUSION_RADIUS:
            return True
    for ew in EXCLUDED_WALL_RGBS:
        if float(np.linalg.norm(w - ew)) < WALL_EXCLUSION_RADIUS:
            return True
    return False


def linear_to_srgb(x):
    x = np.clip(x, 0.0, 1.0)
    return np.where(x <= 0.0031308, 12.92 * x, 1.055 * np.power(x, 1.0 / 2.4) - 0.055)


def srgb_to_linear(x):
    x = np.clip(x, 0.0, 1.0)
    return np.where(x <= 0.04045, x / 12.92, np.power((x + 0.055) / 1.055, 2.4))


def tonemap_aces(x):
    """Exact Narkowicz ACES filmic curve used identically in Python eval and WGSL."""
    x = np.maximum(x, 0.0) * 0.92
    a, b, c, d, e = 2.51, 0.03, 2.43, 0.59, 0.14
    return np.clip((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0)


def sample_training_configs(n_configs: int, seed: int = 2026) -> list[dict]:
    """Generate diverse randomized (floor_rgb, wall_rgb, floor_roughness, sun) configs.

    Excludes spherical balls around all unseen test presets so the held-out evaluation
    truly tests unseen materials and hues.
    """
    rng = np.random.default_rng(seed)
    configs = []

    def rand_albedo(allow_bold: bool) -> list[float]:
        # Sample in HSV-like space for rich saturation coverage (low, mid, high sat)
        # while avoiding pure black/white clipping.
        while True:
            h = float(rng.uniform(0.0, 6.0))
            if allow_bold:
                s = float(rng.choice([
                    rng.uniform(0.0, 0.25),
                    rng.uniform(0.25, 0.72),
                    rng.uniform(0.72, 0.96),
                ]))
                v = float(rng.uniform(0.22, 0.94))
            else:
                s = float(rng.uniform(0.0, 0.92))
                v = float(rng.uniform(0.25, 0.94))
            c = v * s
            x = c * (1.0 - abs((h % 2.0) - 1.0))
            m = v - c
            sector = int(h) % 6
            if sector == 0:
                rgb = (c + m, x + m, m)
            elif sector == 1:
                rgb = (x + m, c + m, m)
            elif sector == 2:
                rgb = (m, c + m, x + m)
            elif sector == 3:
                rgb = (m, x + m, c + m)
            elif sector == 4:
                rgb = (x + m, m, c + m)
            else:
                rgb = (c + m, m, x + m)
            return [round(float(ch), 4) for ch in rgb]

    while len(configs) < n_configs:
        # Mix bold & neutral floors and walls so the MLP learns linear/bilinear decoupling!
        if len(configs) % 3 == 0:
            floor_rgb = rand_albedo(allow_bold=True)
            wall_rgb = [round(float(v), 4) for v in np.clip(rng.uniform(0.65, 0.90) + rng.normal(0, 0.04, 3), 0.1, 0.94)]
        elif len(configs) % 3 == 1:
            floor_rgb = [round(float(v), 4) for v in np.clip(rng.uniform(0.55, 0.90) + rng.normal(0, 0.05, 3), 0.1, 0.94)]
            wall_rgb = rand_albedo(allow_bold=True)
        else:
            floor_rgb = rand_albedo(allow_bold=True)
            wall_rgb = rand_albedo(allow_bold=True)

        if is_excluded_material(floor_rgb, wall_rgb):
            continue

        # Also keep floor_roughness spread cleanly across glossy -> satin -> matte
        floor_roughness = round(float(rng.uniform(0.08, 0.96)), 4)
        sun_az = round(float(rng.uniform(SUN_AZ_MIN, SUN_AZ_MAX)), 3)
        sun_el = round(float(rng.uniform(SUN_EL_MIN, SUN_EL_MAX)), 3)
        configs.append({
            "id": f"train_{len(configs):03d}",
            "floor_rgb": floor_rgb,
            "wall_rgb": wall_rgb,
            "floor_roughness": floor_roughness,
            "sun_azimuth_deg": sun_az,
            "sun_elevation_deg": sun_el,
        })
    return configs
