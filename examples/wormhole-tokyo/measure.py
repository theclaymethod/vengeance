"""Export training cubemaps, record live screenshots, or measure the two GPU paths."""

import base64
import io
import json
import os
import sys
from pathlib import Path

import numpy as np
from PIL import Image
from playwright.sync_api import sync_playwright

out = Path(".scratch")
out.mkdir(exist_ok=True)
url = "http://127.0.0.1:" + os.getenv("PORT", "8974") + "/?mode="


def visit(b, mode, errors, mobile=False):
    p = b.new_page(
        viewport={"width": 390, "height": 844}
        if mobile
        else {"width": 1920, "height": 1080},
        has_touch=mobile,
        is_mobile=mobile,
        device_scale_factor=2 if mobile else 1,
    )
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    p.add_init_script("""window.contexts=[];
    for(let cls of [HTMLCanvasElement,OffscreenCanvas]){
      let get=cls.prototype.getContext
      cls.prototype.getContext=function(name,...args){
        contexts.push(name)
        return get.call(this,name,...args)
      }
    }""")
    p.goto(url + mode)
    p.wait_for_function(
        '!!window.gpu||document.querySelector("#error").getAttribute("role")==="alert"'
    )
    if errors or not p.evaluate("!!window.gpu"):
        raise RuntimeError(errors or p.locator("#error").inner_text())
    if p.evaluate("contexts.some(name=>name.startsWith('webgl'))"):
        raise RuntimeError("Unexpected WebGL context")
    return p


def bake(b, errors):
    p = visit(b, "bake", errors)
    for i in range(4):
        data = p.evaluate("i=>bake(i)", i)
        (out / f"cube{i}.rgba").write_bytes(base64.b64decode(data))
    p.close()


def touch(p, capture):
    # Touch input through Chrome's compositor, including a second finger
    # steering independently while Fly retains its pointer capture.
    def button(name):
        return p.get_by_role("button", name=name, exact=True)

    overflow = p.evaluate("""() => Math.max(document.documentElement.scrollWidth-innerWidth,
      ...[...document.querySelectorAll('button')].map(b=>{
        const r=b.getBoundingClientRect(); return Math.max(-r.left,r.right-innerWidth)
      }))""")
    assert overflow == 0 and p.evaluate("[innerWidth,innerHeight]") == [390, 844]
    if capture:
        p.screenshot(path=out / "mobile.png")
    button("Fly").tap()
    p.wait_for_timeout(360)
    tapped = p.evaluate("journey.state.eye[2]")
    assert -3.1 < tapped < -2.45
    pos = button("Fly").bounding_box()
    fly = {"x": pos["x"] + pos["width"] / 2, "y": pos["y"] + pos["height"] / 2, "id": 1}
    session = p.context.new_cdp_session(p)

    def send(kind, points):
        session.send(
            "Input.dispatchTouchEvent", {"type": "touch" + kind, "touchPoints": points}
        )

    send("Start", [fly])
    send("Start", [fly, {"x": 150, "y": 400, "id": 2}])
    send("Move", [fly, {"x": 221, "y": 375, "id": 2}])
    p.wait_for_timeout(450)
    send("End", [])
    state = p.evaluate("journey.state")
    assert state["yaw"] > 0.25 and state["eye"][2] > tapped + 1.3
    p.wait_for_timeout(150)
    assert p.evaluate("journey.state.eye") == state["eye"]
    button("Auto-tour").tap()
    p.wait_for_function("journey.state.trip==='auto'")
    button("Stop").tap()
    assert p.evaluate("!journey.state.trip")
    return {
        "overflow": overflow,
        "tap_z": tapped,
        "hold_z": state["eye"][2],
        "drag_yaw": state["yaw"],
    }


def tour(b, errors, capture=False, mobile=False):
    p = visit(b, "game", errors, mobile)
    p.wait_for_function("journey.intervals.length>70")
    checks = touch(p, capture) if mobile else {}
    if mobile:
        p.get_by_role("button", name="Lantern").tap()
    else:
        if capture:
            p.screenshot(path=out / "controls.png")
        p.keyboard.press("l")
    p.wait_for_function("journey.state.brightness>.98")
    if capture and not mobile:
        p.screenshot(path=out / "lantern.png")
    if mobile:
        p.get_by_text("Auto-tour").tap()
    else:
        p.get_by_text("Auto-Fly").click()
    if capture and not mobile:
        p.keyboard.press("h")
        for i in range(4):
            p.wait_for_function("w=>journey.state.world===w", arg=i)
            if i:
                p.wait_for_timeout(650)
            p.screenshot(path=out / f"world{i}.png")
            if i == 0:
                p.wait_for_function("journey.state.eye[2]>2.52")
                p.screenshot(path=out / "horizon.png")
    p.wait_for_function("journey.state.done", timeout=65000)
    if capture and not mobile:
        p.keyboard.press("h")
        p.wait_for_timeout(600)
        p.screenshot(path=out / "won.png")
    result = p.evaluate("""()=>{
        const windows=journey.crossings.map(({index})=>journey.intervals.slice(index-6,index+6))
        return {swaps:gpu.swaps.slice(1),events:journey.crossings,windows,
           frames:journey.intervals.slice(journey.startIndex),state:journey.state,contexts,
           viewport:[innerWidth,innerHeight],renderSize:[document.querySelector('canvas').width,
             document.querySelector('canvas').height],destinationDraws:gpu.destinationDraws}
    }""")
    result.update(checks)
    result["fps"] = 1000 / np.mean(result["frames"])
    result["crossing_gaps_over_25ms"] = sum(
        dt > 25 for w in result["windows"] for dt in w
    )
    if [e["world"] for e in result["events"]] != [1, 2, 3] or not all(
        map(all, result["state"]["history"])
    ):
        raise RuntimeError("Incomplete tour")
    if result["destinationDraws"] or any(
        c.startswith("webgl") for c in result["contexts"]
    ):
        raise RuntimeError("Unexpected graphics path")
    print(
        result["viewport"], result["fps"], result["crossing_gaps_over_25ms"], flush=True
    )
    p.close()
    return result


def benchmark(b, mode, errors):
    p = visit(b, mode, errors)
    result = p.evaluate("""async()=>{
      if(!gpu.timed)throw Error("timestamp-query unavailable")
      const raf=()=>new Promise(requestAnimationFrame)
      const samples=[]
      for(let w=0;w<4;w++){
        for(let k=0;k<24;k++){await raf();pose(w,k/60)}
        await gpu.queue.onSubmittedWorkDone()
        const start=await raf()
        const draws=new Set(), total=new Set(), meshes=new Set()
        for(let k=0;k<90;k++){
          const x=.75*Math.sin(k/29)
          pose(w,1+k/60,x,-3.7+k*.023,-x*.088,true)
          draws.add(gpu.destinationDraws)
          total.add(gpu.draws)
          meshes.add(gpu.destinationMeshDraws)
          await raf()
        }
        await gpu.queue.onSubmittedWorkDone()
        samples.push({world:w,ms:performance.now()-start,frames:90,destination_draws:[...draws],
          draws:[...total],destination_mesh_draws:[...meshes],weights_kib:gpu.weightsKiB,gpu:await Promise.all(gpu.times.splice(0))})
      }
      const {vendor,architecture,isFallbackAdapter}=gpu.info
      return {samples,swaps:gpu.swaps,kib:gpu.kib,contexts,vendor,architecture,isFallbackAdapter}
    }""")
    for sample in result["samples"]:
        expected = {
            "neural": 0,
            "dual": 6 if sample["world"] == 3 else 5,
        }
        if sample["destination_draws"] != [expected[mode]]:
            raise RuntimeError(f"Unexpected destination draws in {mode}")
        if mode == "neural" and sample["destination_mesh_draws"] != [0]:
            raise RuntimeError("Unexpected destination mesh")
        sample["fps"] = sample["frames"] * 1000 / sample["ms"]
        sample["gpu_ms"] = np.mean(sample["gpu"])
    # Mask intersects the actual sphere, excluding the halo, HUD and background.
    y, x = np.mgrid[:1080, :1920]
    u = (x + 0.5 - 960) / (540 * 1.62)
    v = (539.5 - y) / (540 * 1.62)
    for i in range(4):
        for k, (sx, sz, angle, t) in enumerate(
            [
                (-1.45, -2.8, 0.14, 3.73),
                (0.85, -0.62, -0.095, 5.14),
                (-0.53, 2.12, 0.11, 7.07),
            ]
        ):
            data = p.evaluate(
                """a=>{pose(...a);return document.querySelector('canvas').toDataURL()}""",
                [i, t, sx, sz, angle],
            )
            rgb = np.array(
                Image.open(io.BytesIO(base64.b64decode(data.split(",")[1])))
            )[:, :, :3]
            if i == 0 and k == 2:
                Image.fromarray(rgb).save(out / f"{mode}-comparison.png")
            vx, vz = -sx, 7 - sz
            side = vx * np.cos(angle) - vz * np.sin(angle)
            fwd = vx * np.sin(angle) + vz * np.cos(angle)
            proj = (
                side * u
                + (0.23 * np.cos(0.028) - fwd * np.sin(0.028)) * v
                + (0.23 * np.sin(0.028) + fwd * np.cos(0.028))
            )
            mask = (
                sx * sx + 0.23**2 + vz * vz - proj * proj / (1 + u * u + v * v)
            ) < 2.13**2
            np.save(out / f"{mode}{i}-{k}", rgb[mask])
    p.close()
    return result


def run(b):
    errors = []
    if "bake" in sys.argv:
        bake(b, errors)
    elif "capture" in sys.argv:
        tour(b, errors, True)
        tour(b, errors, True, True)
    else:
        report = {"chrome": b.version, "errors": errors}
        for mode in ["dual", "neural"]:
            row = benchmark(b, mode, errors)
            report[mode] = row
            row["fps"] = 360000 / sum(s["ms"] for s in row["samples"])
            row["swap_ms"] = np.mean([s["ready"] for s in row["swaps"][1:]])
            row["gpu_ms"] = np.mean([s["gpu"] for s in row["samples"]])
            print(mode, row["fps"], row["gpu_ms"], row["kib"], flush=True)
        diffs = []
        for i in range(4):
            for k in range(3):
                a, b1 = [
                    np.load(out / f"{m}{i}-{k}.npy").astype(float)
                    for m in ["dual", "neural"]
                ]
                diffs.append(np.mean(((a - b1) / 255) ** 2))
        report["world_psnr_db"] = (
            -10 * np.log10(np.mean(np.reshape(diffs, (4, 3)), axis=1))
        ).tolist()
        report["psnr_db"] = -10 * np.log10(np.mean(diffs))
        report["views_db"] = (-10 * np.log10(diffs)).tolist()
        print(report["psnr_db"], flush=True)
        report["tour"] = tour(b, errors)
        report["mobile"] = tour(b, errors, mobile=True)
        if errors:
            raise RuntimeError(errors)
        Path("results.json").write_text(json.dumps(report, indent=2) + "\n")
    if errors:
        raise RuntimeError(errors)


if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            channel="chrome", headless=True, args=["--enable-gpu"]
        )
        try:
            run(browser)
        finally:
            browser.close()
