"""Live Chrome WebGPU verifier, chromatic bounce scorer, and proof-sheet compositor.

Starts a local static server on a free port, launches Google Chrome with native Metal
WebGPU, asserts 0 WebGL contexts and 0 console errors, captures live WebGPU canvas
renders for all unseen presets, measures FPS, scores Direct / Concat / FiLM vs
Cycles Path-Traced GT, and writes:
  results.json
  .scratch/neural-material-gi-proof.png
"""

import base64
import functools
import http.server
import json
import os
import signal
import socket
import subprocess
import sys
import threading
import time
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont
from skimage.metrics import structural_similarity

import scene_def as sd

ROOT = Path(__file__).resolve().parent
WORK = ROOT / ".scratch"
CAP_DIR = WORK / "captures"
EVAL_DIR = WORK / "eval"
ASSETS = ROOT / "assets"
CAP_DIR.mkdir(parents=True, exist_ok=True)

CHROME_BIN = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"


def free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def start_server(port: int):
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(ROOT))

    class QuietHandler(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *a, **kw):
            super().__init__(*a, directory=str(ROOT), **kw)
        def log_message(self, format, *args):
            pass

    srv = http.server.ThreadingHTTPServer(("127.0.0.1", port), QuietHandler)
    th = threading.Thread(target=srv.serve_forever, daemon=True)
    th.start()
    return srv


def wait_cdp(port: int, timeout: float = 20.0):
    import urllib.request
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/json/version", timeout=1) as r:
                if r.status == 200:
                    return True
        except Exception:
            time.sleep(0.2)
    return False


def capture_live(url: str):
    """Launch Chrome on dedicated profile, capture all unseen views and measure FPS."""
    from playwright.sync_api import sync_playwright

    cdp_port = free_port()
    user_dir = WORK / "chrome_profile"
    user_dir.mkdir(parents=True, exist_ok=True)
    proc = subprocess.Popen(
        [
            CHROME_BIN,
            f"--user-data-dir={user_dir}",
            f"--remote-debugging-port={cdp_port}",
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-background-timer-throttling",
            "--disable-renderer-backgrounding",
            "--window-size=1080,820",
            "about:blank",
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    pw = None
    browser = None
    try:
        if not wait_cdp(cdp_port, timeout=20.0):
            raise RuntimeError("Chrome CDP failed to start")
        pw = sync_playwright().start()
        browser = pw.chromium.connect_over_cdp(f"http://127.0.0.1:{cdp_port}")
        ctx = browser.contexts[0]
        page = ctx.pages[0] if ctx.pages else ctx.new_page()

        errors = []
        page.on("console", lambda m: errors.append(f"console.{m.type}: {m.text}") if m.type == "error" else None)
        page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
        page.add_init_script("""
          window.__contexts = [];
          window.__gpuSent = 0;
          for (const C of [HTMLCanvasElement, OffscreenCanvas]) {
            const orig = C.prototype.getContext;
            C.prototype.getContext = function(type, ...rest) {
              window.__contexts.push(String(type));
              return orig.call(this, type, ...rest);
            };
          }
          if (typeof GPUQueue !== 'undefined') {
            const origSubmit = GPUQueue.prototype.submit;
            GPUQueue.prototype.submit = function(...args) {
              window.__gpuQueue = this;
              window.__gpuSent++;
              return origSubmit.apply(this, args);
            };
          }
        """)

        page.goto(url, wait_until="domcontentloaded")
        try:
            page.wait_for_function("window.__ready === true && window.__gpuSent > 0", timeout=20000)
        except Exception:
            print("DIAG ready:", page.evaluate("window.__ready"), "sent:", page.evaluate("window.__gpuSent"), "ctx:", page.evaluate("window.__contexts"), "status:", page.evaluate("document.querySelector('#status')?.textContent"), "errors:", errors, flush=True)
            raise
        page.bring_to_front()

        # Match Cycles GT resolution exactly (640 x 480) for pixel-exact comparison & FPS timing
        page.evaluate("window.__lab.setCanvasSize(640, 480)")
        page.wait_for_timeout(150)

        contexts = page.evaluate("window.__contexts")
        chrome_ver = browser.version
        print(f"Chrome {chrome_ver} | contexts={contexts}", flush=True)
        assert "webgpu" in contexts, f"WebGPU context missing: {contexts}"
        assert not any("webgl" in c.lower() for c in contexts), f"FORBIDDEN WebGL context: {contexts}"

        def grab_png(out_path: Path):
            data_url = page.evaluate("""async () => {
              // Capture in the frame that renders the requested pose. The
              // interactive renderer deliberately stops submitting when idle.
              window.__lab.setState({});
              return new Promise(resolve => requestAnimationFrame(() => {
                resolve(document.querySelector('#canvas').toDataURL('image/png'));
              }));
            }""")
            out_path.write_bytes(base64.b64decode(data_url.split(",", 1)[1]))

        def measure_fps(mode_id: int, duration_ms: int = 2500):
            page.evaluate(f"window.__lab.setState({{preset: 'crimson', mode: {mode_id}, resetCamera: true}})")
            page.wait_for_timeout(300)
            res = page.evaluate(f"""async () => {{
              await window.__gpuQueue.onSubmittedWorkDone();
              const startCount = window.__gpuSent;
              const t0 = performance.now();
              while (performance.now() - t0 < {duration_ms}) {{
                window.__lab.setState({{az: -6 + 12 * Math.sin((performance.now()-t0)*.002)}});
                await new Promise(requestAnimationFrame);
              }}
              const endCount = window.__gpuSent;
              await window.__gpuQueue.onSubmittedWorkDone();
              const dt = performance.now() - t0;
              return {{ frames: endCount - startCount, ms: dt, fps: (endCount - startCount) * 1000 / dt }};
            }}""")
            return res

        # Warm up Metal GPU clocks briefly before steady-state FPS timing
        page.evaluate("window.__lab.setState({preset: 'crimson', mode: 2, resetCamera: true})")
        page.wait_for_timeout(1200)

        fps_direct = measure_fps(0, 2200)
        fps_concat = measure_fps(1, 2500)
        fps_film = measure_fps(2, 2500)
        print(f"FPS -> Direct: {fps_direct['fps']:.1f} | Concat: {fps_concat['fps']:.1f} | FiLM: {fps_film['fps']:.1f}", flush=True)

        # Capture every unseen preset across Direct(0), Concat(1), FiLM(2), Indirect-only(3=film,4=concat)
        for p in sd.UNSEEN_PRESETS:
            patch = {
                "floor": p["floor_rgb"],
                "wall": p["wall_rgb"],
                "rough": p["floor_roughness"],
                "az": p["sun_azimuth_deg"],
                "el": p["sun_elevation_deg"],
                "resetCamera": True,
            }
            for mode_id, mname in ((0, "direct"), (1, "concat"), (2, "film"), (3, "ind_film"), (4, "ind_concat")):
                page.evaluate("([patch, m]) => window.__lab.setState({...patch, mode: m})", [patch, mode_id])
                grab_png(CAP_DIR / f"{p['id']}_{mname}.png")

        # Also capture alternate orbit views for crimson & emerald
        for pid in ("crimson", "emerald"):
            p = next(x for x in sd.UNSEEN_PRESETS if x["id"] == pid)
            for vi in (1, 2):
                cam = sd.EVAL_CAMERAS[vi]
                patch = {
                    "floor": p["floor_rgb"],
                    "wall": p["wall_rgb"],
                    "rough": p["floor_roughness"],
                    "az": p["sun_azimuth_deg"],
                    "el": p["sun_elevation_deg"],
                    "eye": cam["eye"],
                    "target": cam["target"],
                    "fovDeg": cam["fov_y_deg"],
                }
                for mode_id, mname in ((1, "concat"), (2, "film")):
                    page.evaluate("([patch, m]) => window.__lab.setState({...patch, mode: m})", [patch, mode_id])
                    grab_png(CAP_DIR / f"{pid}_v{vi}_{mname}.png")

        # Also capture live UI full screenshot with Chrome native controls visible (960x720 lookdev shot)
        page.evaluate("window.__lab.setCanvasSize(960, 720)")
        page.evaluate("window.__lab.setState({preset: 'crimson', mode: 2, resetCamera: true})")
        page.wait_for_timeout(300)
        page.screenshot(path=str(WORK / "live_ui_crimson.png"))

        # Check zero errors
        assert len(errors) == 0, f"Console/page errors detected: {errors}"
        return {
            "chrome_version": chrome_ver,
            "contexts": contexts,
            "errors": errors,
            "fps": {"direct": fps_direct, "concat": fps_concat, "film": fps_film},
        }
    finally:
        try:
            if browser:
                browser.close()
        except Exception:
            pass
        try:
            if pw:
                pw.stop()
        except Exception:
            pass
        try:
            proc.terminate()
            proc.wait(timeout=4)
        except Exception:
            try:
                proc.kill()
            except Exception:
                pass


def load_rgb01(path: Path) -> np.ndarray:
    return np.asarray(Image.open(path).convert("RGB"), dtype=np.float32) / 255.0


def score_pair(pred_rgb: np.ndarray, gt_rgb: np.ndarray, mask: np.ndarray):
    err = (pred_rgb - gt_rgb)[mask]
    mse = float(np.mean(err ** 2))
    l1 = float(np.mean(np.abs(err)))
    psnr = float(-10.0 * np.log10(max(mse, 1e-8)))
    _, ssim_map = structural_similarity(gt_rgb, pred_rgb, channel_axis=2, data_range=1.0, full=True)
    ssim = float(ssim_map[mask].mean())
    return {"psnr_db": round(psnr, 3), "ssim": round(ssim, 4), "l1": round(l1, 5)}


def score_all(chrome_info: dict):
    model_meta = json.loads((ASSETS / "model_meta.json").read_text())

    # Full-frame composite scores & indirect-only scores per unseen preset
    results = {"direct": {}, "concat": {}, "film": {}, "indirect_concat": {}, "indirect_film": {}}
    region_rgb = {"gt": {}, "direct": {}, "concat": {}, "film": {}}

    for p in sd.UNSEEN_PRESETS:
        pid = p["id"]
        d = np.load(EVAL_DIR / f"gt_{pid}.npz")
        nrm = d["Normal"]
        idx = d["IndexMA"]
        geom_mask = np.linalg.norm(nrm, axis=2) > 0.5
        ceil_mask = (idx == int(sd.TAG_CEILING)) & geom_mask
        under_mask = (idx == int(sd.TAG_STATUE)) & (nrm[:, :, 2] < -0.25) & geom_mask

        gt_full = load_rgb01(EVAL_DIR / f"gt_{pid}.png")
        from scipy.ndimage import gaussian_filter
        raw_ind = np.clip(d["DiffInd"].astype(np.float32), 0.0, 12.0)
        # Cycles DiffInd is raw undenoised MC (high-freq std ~0.045), so score both raw and smooth reference
        gt_ind_tm = sd.linear_to_srgb(sd.tonemap_aces(raw_ind))
        gt_ind_smooth = sd.linear_to_srgb(sd.tonemap_aces(np.stack([gaussian_filter(raw_ind[:, :, c], 1.6) for c in range(3)], axis=2)))

        img_direct = load_rgb01(CAP_DIR / f"{pid}_direct.png")
        img_concat = load_rgb01(CAP_DIR / f"{pid}_concat.png")
        img_film = load_rgb01(CAP_DIR / f"{pid}_film.png")
        img_ind_concat = load_rgb01(CAP_DIR / f"{pid}_ind_concat.png")
        img_ind_film = load_rgb01(CAP_DIR / f"{pid}_ind_film.png")

        results["direct"][pid] = score_pair(img_direct, gt_full, geom_mask)
        results["concat"][pid] = score_pair(img_concat, gt_full, geom_mask)
        results["film"][pid] = score_pair(img_film, gt_full, geom_mask)
        ic = score_pair(img_ind_concat, gt_ind_tm, geom_mask)
        ic_s = score_pair(img_ind_concat, gt_ind_smooth, geom_mask)
        ic["ssim_smooth"] = ic_s["ssim"]
        results["indirect_concat"][pid] = ic
        ifl = score_pair(img_ind_film, gt_ind_tm, geom_mask)
        ifl_s = score_pair(img_ind_film, gt_ind_smooth, geom_mask)
        ifl["ssim_smooth"] = ifl_s["ssim"]
        results["indirect_film"][pid] = ifl

        for key, img in (("gt", gt_full), ("direct", img_direct), ("concat", img_concat), ("film", img_film)):
            region_rgb[key][pid] = {
                "ceiling": [round(float(x), 4) for x in img[ceil_mask].mean(axis=0)],
                "statue_underside": [round(float(x), 4) for x in img[under_mask].mean(axis=0)],
            }

    # Multi-view check (crimson & emerald v1, v2)
    multiview = {"concat": {}, "film": {}}
    for pid in ("crimson", "emerald"):
        for vi in (1, 2):
            key = f"{pid}_v{vi}"
            d = np.load(EVAL_DIR / f"gt_{key}.npz")
            geom_mask = np.linalg.norm(d["Normal"], axis=2) > 0.5
            gt_v = load_rgb01(EVAL_DIR / f"gt_{key}.png")
            multiview["concat"][key] = score_pair(load_rgb01(CAP_DIR / f"{key}_concat.png"), gt_v, geom_mask)
            multiview["film"][key] = score_pair(load_rgb01(CAP_DIR / f"{key}_film.png"), gt_v, geom_mask)

    # Chromatic bounce shift accuracy vs oak baseline (Oak -> Crimson / Emerald / Gold)
    bounce_shift = {}
    for variant in ("direct", "concat", "film"):
        bounce_shift[variant] = {}
        for target_id in ("crimson", "emerald", "gold"):
            bounce_shift[variant][target_id] = {}
            for reg in ("ceiling", "statue_underside"):
                gt_d = np.array(region_rgb["gt"][target_id][reg]) - np.array(region_rgb["gt"]["oak"][reg])
                pr_d = np.array(region_rgb[variant][target_id][reg]) - np.array(region_rgb[variant]["oak"][reg])
                l1_err = float(np.mean(np.abs(pr_d - gt_d)))
                gt_n = float(np.linalg.norm(gt_d))
                pr_n = float(np.linalg.norm(pr_d))
                cos_sim = float(np.dot(pr_d, gt_d) / (pr_n * gt_n)) if pr_n > 1e-5 and gt_n > 1e-5 else 0.0
                bounce_shift[variant][target_id][reg] = {
                    "gt_delta": [round(float(x), 3) for x in gt_d],
                    "pred_delta": [round(float(x), 3) for x in pr_d],
                    "delta_l1": round(l1_err, 4),
                    "cos_sim": round(cos_sim, 4),
                }

    def avg_metrics(d):
        keys = list(d.keys())
        return {
            "psnr_db": round(float(np.mean([d[k]["psnr_db"] for k in keys])), 3),
            "ssim": round(float(np.mean([d[k]["ssim"] for k in keys])), 4),
            "l1": round(float(np.mean([d[k]["l1"] for k in keys])), 5),
        }

    def avg_shift_err(variant):
        vals = [
            bounce_shift[variant][t][r]["delta_l1"]
            for t in ("crimson", "emerald", "gold")
            for r in ("ceiling", "statue_underside")
        ]
        cos_vals = [
            bounce_shift[variant][t][r]["cos_sim"]
            for t in ("crimson", "emerald", "gold")
            for r in ("ceiling", "statue_underside")
        ]
        return {"mean_delta_l1": round(float(np.mean(vals)), 4), "mean_cos_sim": round(float(np.mean(cos_vals)), 4)}

    agg = {
        "direct": avg_metrics(results["direct"]),
        "concat": avg_metrics(results["concat"]),
        "film": avg_metrics(results["film"]),
        "indirect_concat": avg_metrics(results["indirect_concat"]),
        "indirect_film": avg_metrics(results["indirect_film"]),
        "multiview_concat": avg_metrics(multiview["concat"]),
        "multiview_film": avg_metrics(multiview["film"]),
        "bounce_shift_direct": avg_shift_err("direct"),
        "bounce_shift_concat": avg_shift_err("concat"),
        "bounce_shift_film": avg_shift_err("film"),
    }

    winner = "film" if (agg["film"]["psnr_db"], agg["film"]["ssim"]) >= (agg["concat"]["psnr_db"], agg["concat"]["ssim"]) else "concat"

    report = {
        "chrome": chrome_info,
        "models": {
            "concat": {k: model_meta["concat"][k] for k in ("floats", "bytes", "kib", "train_s")},
            "film": {k: model_meta["film"][k] for k in ("floats", "bytes", "kib", "train_s")},
        },
        "winner": winner,
        "aggregate": agg,
        "per_preset": results,
        "multiview": multiview,
        "region_rgb": region_rgb,
        "bounce_shift": bounce_shift,
    }
    (ROOT / "results.json").write_text(json.dumps(report, indent=2))
    print("\n=== AGGREGATE UNSEEN RESULTS (7 presets) ===", flush=True)
    for k in ("direct", "concat", "film", "indirect_concat", "indirect_film"):
        m = agg[k]
        print(f"  {k:16s}: PSNR={m['psnr_db']:6.2f} dB | SSIM={m['ssim']:.4f} | L1={m['l1']:.5f}", flush=True)
    print(f"  bounce ΔL1 (Oak->C/E/G): Direct={agg['bounce_shift_direct']['mean_delta_l1']:.4f} | Concat={agg['bounce_shift_concat']['mean_delta_l1']:.4f} (cos={agg['bounce_shift_concat']['mean_cos_sim']:.4f}) | FiLM={agg['bounce_shift_film']['mean_delta_l1']:.4f} (cos={agg['bounce_shift_film']['mean_cos_sim']:.4f})", flush=True)
    print(f"  WINNER: {winner.upper()}", flush=True)
    return report


def load_font(size: int, bold: bool = False):
    candidates = [
        ("/System/Library/Fonts/Helvetica.ttc", 1 if bold else 0),
        ("/System/Library/Fonts/Supplemental/Arial Bold.ttf" if bold else "/System/Library/Fonts/Supplemental/Arial.ttf", 0),
    ]
    for path, idx in candidates:
        if Path(path).exists():
            try:
                return ImageFont.truetype(path, size, index=idx)
            except Exception:
                pass
    return ImageFont.load_default()


def build_proof_sheet(report: dict):
    """Compose crisp side-by-side proof sheet: Oak | Crimson | Emerald | Gold + benchmark table."""
    winner = report["winner"]
    winner_label = "FiLM" if winner == "film" else "Concat"
    winner_kib = report["models"][winner]["kib"]
    win_fps = report["chrome"]["fps"][winner]["fps"]

    pad_x = 32
    gap_x = 16
    tile_w, tile_h = 640, 480
    label_col = 180
    W = pad_x * 2 + label_col + 3 * tile_w + 2 * gap_x
    header_h = 164
    row_gap = 18
    table_h = 376
    H = header_h + 4 * (tile_h + row_gap) + table_h + 36

    sheet = Image.new("RGB", (W, H), (14, 15, 18))
    draw = ImageDraw.Draw(sheet)

    f_title = load_font(36, True)
    f_sub = load_font(20, False)
    f_col = load_font(24, True)
    f_row = load_font(24, True)
    f_row_s = load_font(17, False)
    f_tbl_h = load_font(19, True)
    f_tbl = load_font(18, False)

    # Title
    draw.text((pad_x, 26), "Material-Conditioned Neural Light Transport", font=f_title, fill="#f3f1eb")
    draw.text(
        (pad_x, 74),
        f"4 completely unseen material swaps  |  Winner: {winner_label} ({winner_kib:.2f} KiB FP32, {win_fps:.0f} fps, 0 rays, 0 WebGL)",
        font=f_sub,
        fill="#a8a9ae",
    )

    col_titles = [
        "Direct Only (no color bleed)",
        f"Neural Material GI - {winner_label} (0 rays)",
        "Path-Traced GT (Cycles MetalRT)",
    ]
    col_y = header_h - 30
    for j, t in enumerate(col_titles):
        cx = pad_x + label_col + j * (tile_w + gap_x) + tile_w // 2
        draw.text((cx, col_y), t, font=f_col, anchor="mm", fill="#eceae4")

    hero_rows = [
        ("oak", "Oak", "r = 0.55"),
        ("crimson", "Crimson", "velvet · r = 0.88"),
        ("emerald", "Emerald", "jade · r = 0.18"),
        ("gold", "Gold", "brushed · r = 0.22"),
    ]

    for i, (pid, title, sub) in enumerate(hero_rows):
        y = header_h + i * (tile_h + row_gap)
        # Material swatch + label on left
        p_cfg = next(x for x in sd.UNSEEN_PRESETS if x["id"] == pid)
        sw = tuple(int(np.clip(c, 0, 1) * 255) for c in sd.linear_to_srgb(np.array(p_cfg["floor_rgb"])))
        draw.rounded_rectangle((pad_x, y + 180, pad_x + 38, y + 218), radius=6, fill=sw, outline="#555")
        draw.text((pad_x, y + 236), title, font=f_row, fill="#f3f1eb")
        draw.text((pad_x, y + 266), sub, font=f_row_s, fill="#9a9ca1")
        m_win = report["per_preset"][winner][pid]
        draw.text((pad_x, y + 294), f"{m_win['psnr_db']:.2f} dB", font=f_row_s, fill="#c9cacf")
        draw.text((pad_x, y + 316), f"SSIM {m_win['ssim']:.3f}", font=f_row_s, fill="#9a9ca1")

        paths = [
            CAP_DIR / f"{pid}_direct.png",
            CAP_DIR / f"{pid}_{winner}.png",
            EVAL_DIR / f"gt_{pid}.png",
        ]
        for j, pth in enumerate(paths):
            x = pad_x + label_col + j * (tile_w + gap_x)
            tile = Image.open(pth).convert("RGB")
            if tile.size != (tile_w, tile_h):
                tile = tile.resize((tile_w, tile_h), Image.Resampling.LANCZOS)
            sheet.paste(tile, (x, y))
            draw.rectangle((x, y, x + tile_w - 1, y + tile_h - 1), outline=(44, 46, 52), width=1)

    # Bottom benchmark table: Option A (Concat) vs Option B (FiLM) vs Direct Only
    ty = header_h + 4 * (tile_h + row_gap) + 22
    draw.line((pad_x, ty, W - pad_x, ty), fill=(52, 54, 62), width=1)
    draw.text((pad_x, ty + 18), "Option A vs Option B Benchmark (7 Unseen Material Combinations, Hero + Orbit Views)", font=f_tbl_h, fill="#f3f1eb")

    cols = [
        (pad_x, "Conditioning"),
        (pad_x + 300, "Weights"),
        (pad_x + 445, "Full PSNR"),
        (pad_x + 600, "Full SSIM"),
        (pad_x + 740, "Full L1"),
        (pad_x + 875, "Indir PSNR"),
        (pad_x + 1040, "Indir SSIM*"),
        (pad_x + 1200, "Orbit PSNR"),
        (pad_x + 1370, "Bounce dL1"),
        (pad_x + 1530, "Bounce Cos"),
        (pad_x + 1705, "Live FPS"),
    ]
    hy = ty + 62
    for cx, label in cols:
        draw.text((cx, hy), label, font=f_tbl_h, fill="#9a9ca1")
    draw.line((pad_x, hy + 28, W - pad_x, hy + 28), fill=(40, 42, 48), width=1)

    agg = report["aggregate"]
    ic_ss = float(np.mean([v["ssim_smooth"] for v in report["per_preset"]["indirect_concat"].values()]))
    if_ss = float(np.mean([v["ssim_smooth"] for v in report["per_preset"]["indirect_film"].values()]))
    rows_tbl = [
        (
            "Direct Only (no GI)",
            "0.00 KiB",
            f"{agg['direct']['psnr_db']:.2f} dB",
            f"{agg['direct']['ssim']:.4f}",
            f"{agg['direct']['l1']:.4f}",
            "--",
            "--",
            "--",
            f"{agg['bounce_shift_direct']['mean_delta_l1']:.4f}",
            f"{agg['bounce_shift_direct']['mean_cos_sim']:.4f}",
            f"{report['chrome']['fps']['direct']['fps']:.1f}",
            False,
        ),
        (
            "Option A: Concat MLP",
            f"{report['models']['concat']['kib']:.2f} KiB",
            f"{agg['concat']['psnr_db']:.2f} dB",
            f"{agg['concat']['ssim']:.4f}",
            f"{agg['concat']['l1']:.4f}",
            f"{agg['indirect_concat']['psnr_db']:.2f} dB",
            f"{ic_ss:.4f}",
            f"{agg['multiview_concat']['psnr_db']:.2f} dB",
            f"{agg['bounce_shift_concat']['mean_delta_l1']:.4f}",
            f"{agg['bounce_shift_concat']['mean_cos_sim']:.4f}",
            f"{report['chrome']['fps']['concat']['fps']:.1f}",
            winner == "concat",
        ),
        (
            "Option B: FiLM Modulation",
            f"{report['models']['film']['kib']:.2f} KiB",
            f"{agg['film']['psnr_db']:.2f} dB",
            f"{agg['film']['ssim']:.4f}",
            f"{agg['film']['l1']:.4f}",
            f"{agg['indirect_film']['psnr_db']:.2f} dB",
            f"{if_ss:.4f}",
            f"{agg['multiview_film']['psnr_db']:.2f} dB",
            f"{agg['bounce_shift_film']['mean_delta_l1']:.4f}",
            f"{agg['bounce_shift_film']['mean_cos_sim']:.4f}",
            f"{report['chrome']['fps']['film']['fps']:.1f}",
            winner == "film",
        ),
    ]
    for r_idx, r_vals in enumerate(rows_tbl):
        ry = hy + 44 + r_idx * 40
        is_win = r_vals[-1]
        if is_win:
            draw.rounded_rectangle((pad_x - 10, ry - 7, W - pad_x + 10, ry + 27), radius=6, fill=(32, 38, 36))
        color = "#eef8f0" if is_win else "#d4d4d8"
        for (cx, _), val in zip(cols, r_vals[:-1]):
            draw.text((cx, ry), val, font=f_tbl_h if is_win else f_tbl, fill=color)

    # Chromatic RGB shift line (Oak -> Crimson / Emerald / Gold on Ceiling & Statue Underside)
    sy = hy + 178
    draw.text((pad_x, sy), "Chromatic Bounce Shift (Oak -> Unseen Floor, RGB delta vs Cycles GT):", font=f_tbl_h, fill="#eceae4")
    parts = []
    for target_id in ("crimson", "emerald", "gold"):
        c_gt = report["bounce_shift"][winner][target_id]["ceiling"]["gt_delta"]
        c_pr = report["bounce_shift"][winner][target_id]["ceiling"]["pred_delta"]
        u_gt = report["bounce_shift"][winner][target_id]["statue_underside"]["gt_delta"]
        u_pr = report["bounce_shift"][winner][target_id]["statue_underside"]["pred_delta"]
        parts.append(
            f"{target_id.title()}: Ceil GT({c_gt[0]:+.2f},{c_gt[1]:+.2f},{c_gt[2]:+.2f}) "
            f"Pred({c_pr[0]:+.2f},{c_pr[1]:+.2f},{c_pr[2]:+.2f})  |  "
            f"Statue GT({u_gt[0]:+.2f},{u_gt[1]:+.2f},{u_gt[2]:+.2f}) "
            f"Pred({u_pr[0]:+.2f},{u_pr[1]:+.2f},{u_pr[2]:+.2f})"
        )
    for k, line in enumerate(parts):
        draw.text((pad_x, sy + 28 + k * 24), line, font=f_tbl, fill="#b4b6bc")
    draw.text((pad_x, sy + 106), "*Indir SSIM vs sigma=1.6 denoised Cycles DiffInd pass (Cycles DiffInd is raw MC, high-freq std ~0.045; raw SSIM in results.json).", font=f_row_s, fill="#7d7f85")

    out_path = WORK / "neural-material-gi-proof.png"
    sheet.save(out_path)
    print(f"Saved proof sheet: {out_path} ({W}x{H})", flush=True)


def main():
    port = free_port()
    srv = start_server(port)
    url = f"http://127.0.0.1:{port}/index.html"
    try:
        chrome_info = capture_live(url)
        report = score_all(chrome_info)
        build_proof_sheet(report)
    finally:
        srv.shutdown()
        srv.server_close()


if __name__ == "__main__":
    main()
