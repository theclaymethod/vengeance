"""Train and export the shared lighting loop and five FiLM adapters on Apple Silicon."""

import base64
import json
import os
import sys
from pathlib import Path

import mlx.core as mx
import mlx.optimizers as optim
import numpy as np
from mlx import nn
from playwright.sync_api import sync_playwright

origin = os.environ.get("SDF_ORIGIN", "http://127.0.0.1:8947")
root = Path(".scratch/extreme")
root.mkdir(parents=True, exist_ok=True)
mx.random.seed(27)
rng = np.random.default_rng(27)


def sample(page):
    page.route("**/favicon.ico", lambda r: r.fulfill(status=204))
    page.goto(origin + "/track.js")
    page.evaluate("""async () => {
      const {camera, viewFloats}=await import('/track.js')
      const adapter=await navigator.gpu.requestAdapter()
      const device=await adapter.requestDevice()
      const code=(await Promise.all(['field','teacher'].map(f=>fetch('/'+f+'.wgsl').then(r=>r.text())))).join('\\n')
      const module=device.createShaderModule({code})
      const info=await module.getCompilationInfo()
      if(info.messages.length) throw Error(info.messages.map(m=>m.lineNum+' '+m.message).join('\\n'))
      const pipe=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'teach'}})
      const w=128,h=72,size=w*h*80
      const buffer=(size,usage)=>device.createBuffer({size,usage})
      const params=buffer(viewFloats*4,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST)
      const out=buffer(size,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC)
      const read=buffer(size,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST)
      const group=device.createBindGroup({layout:pipe.getBindGroupLayout(0),entries:[params,out].map((buffer,binding)=>({binding:binding*6,resource:{buffer}}))})
      window.bake=async ([travel,seed,time,spp])=>{
        const view=camera(w,h,{travel,time,seed,boost:0,gi:1,lean:0,lane:Math.sin(time)*2})
        view[27]=spp
        device.queue.writeBuffer(params,0,view)
        const enc=device.createCommandEncoder(),p=enc.beginComputePass()
        p.setPipeline(pipe);p.setBindGroup(0,group);p.dispatchWorkgroups(w/8,h/8);p.end()
        enc.copyBufferToBuffer(out,0,read,0,size);device.queue.submit([enc.finish()])
        await read.mapAsync(GPUMapMode.READ)
        const data=new Uint8Array(read.getMappedRange())
        let s='';for(let i=0;i<data.length;i+=16384)s+=String.fromCharCode(...data.subarray(i,i+16384))
        read.unmap();return btoa(s)
      }
    }""")
    for i in range(5):
        for mode, count, spp in [("train", 30, 48), ("hold", 3, 192)]:
            samples = []
            for j in range(count):
                args = [
                    i * 432 + rng.uniform(12, 384),
                    int(rng.integers(1, 999999)),
                    rng.uniform(0, 20),
                    spp,
                ]
                raw = base64.b64decode(page.evaluate("args=>bake(args)", args))
                rows = np.frombuffer(raw, "<f4").reshape(-1, 20)
                samples.append(rows)
            np.save(root / f"{mode}{i}", np.concatenate(samples))
            print(mode, i, flush=True)


def fit(model, x, y, steps, rate):
    x, y = mx.array(x), mx.array(y)
    grad = nn.value_and_grad(model, lambda m, a, b: mx.mean(mx.square(m(a) - b)))
    opt = optim.Adam(learning_rate=optim.cosine_decay(rate, steps, end=0.00015))
    opt.init(model.trainable_parameters())
    state = [model.state, opt.state, mx.random.state]

    def step():
        ids = mx.random.randint(0, len(x), (1536,))
        loss, g = grad(model, x[ids], y[ids])
        opt.update(model, g)
        return loss

    step = mx.compile(step, inputs=state, outputs=state)
    for _ in range(steps):
        loss = step()
        mx.eval(loss, state)
    print("MSE", loss.item(), flush=True)


class Loop(nn.Module):
    def __init__(self):
        super().__init__()
        self.stem = nn.Linear(16, 20)
        self.loop = nn.Linear(20, 20)
        self.head = nn.Linear(20, 4)
        self.film = mx.random.normal((5, 40)) * 0.08

    def __call__(self, x):
        a, b = mx.split(self.film[x[:, 16].astype(mx.int32)], 2, axis=-1)
        h = nn.relu(self.stem(x[:, :16]))
        for sign in [1, -1]:
            h = nn.relu(self.loop(h) * (1 + sign * a) + sign * b + h * 0.45)
        return self.head(h)


def train():
    def dataset(mode):
        samples = [np.load(root / f"{mode}{i}.npy") for i in range(5)]
        return (
            np.concatenate(
                [
                    np.column_stack([s[:, :16], np.full(len(s), i, "f")])
                    for i, s in enumerate(samples)
                ]
            ),
            np.concatenate([s[:, 16:] for s in samples]),
        )

    model = Loop()
    x, y = dataset("train")
    fit(model, x, y, 12000, 0.005)
    buf = bytearray()

    def quantize(w):
        a = np.array(w)
        scale = np.abs(a).max() / 127
        q = np.round(a / scale).clip(-127, 127).astype("i1")
        buf.extend(np.array([scale], "<f4").tobytes() + q.tobytes())
        return mx.array(q.astype("f") * scale)

    for layer in [model.stem, model.loop, model.head]:
        layer.weight = quantize(layer.weight)
        layer.bias = quantize(layer.bias)
    model.film = mx.stack([quantize(f) for f in model.film])
    Path("lighting.bin").write_bytes(buf)
    x, y = dataset("hold")
    pred = np.array(model(mx.array(x)))

    def display(v):
        return np.maximum(v[:, :3], 0)

    results = {}
    for name, z in [("Direct", np.zeros_like(y)), ("Neural", pred)]:
        mse = np.square(display(z) - display(y)).mean(axis=1)
        results[name] = [
            round(float(-10 * np.log10(mse[x[:, 16] == i].mean())), 3) for i in range(5)
        ]
    results["samples"] = len(y)
    print(results, len(buf))
    Path("quality.json").write_text(json.dumps(results, indent=2) + "\n")


def ssim(a, b):
    """Mean local luminance SSIM over non-overlapping 8×8 windows."""

    def blocks(rgb):
        y = rgb @ np.array([0.2126, 0.7152, 0.0722], dtype="f")
        h, w = y.shape
        return y.reshape(h // 8, 8, w // 8, 8).transpose(0, 2, 1, 3).reshape(-1, 64)

    x, y = blocks(a), blocks(b)
    u, v = x.mean(1), y.mean(1)
    x, y = x - u[:, None], y - v[:, None]
    luminance = (2 * u * v + 0.01**2) / (u * u + v * v + 0.01**2)
    structure = (2 * (x * y).mean(1) + 0.03**2) / ((x * x + y * y).mean(1) + 0.03**2)
    return float((luminance * structure).mean())


def score():
    """Time matched full-resolution frames and compare their displayed pixels."""
    import io

    from PIL import Image

    size = {"width": 1920, "height": 1080}
    paths = int(os.environ.get("SDF_PATHS", "48"))
    rng = np.random.default_rng(3291)
    rows = []
    errors = []
    with sync_playwright() as api:
        browser = api.chromium.launch(channel="chrome", args=["--enable-gpu"])
        try:
            p = browser.new_page(viewport=size)
            p.on("console", lambda m: print(m.text, flush=True))
            p.route("**/favicon.ico", lambda r: r.fulfill(status=204))
            p.goto(origin + "/track.js")
            p.evaluate(
                """async paths=>{
              const {benchmark}=await import('/benchmark.js')
              const canvas=document.createElement('canvas')
              document.body.replaceChildren(canvas)
              document.body.style.margin='0'
              window.display=await benchmark(canvas,paths)
            }""",
                paths,
            )
            for i in range(5):
                for j in range(3):
                    state = {
                        "seed": int(rng.integers(1, 999999)),
                        "travel": i * 432 + rng.uniform(25, 317),
                        "time": rng.uniform(0, 20),
                        "lane": rng.uniform(-2, 2),
                        "lean": 0.15,
                        "boost": 0.7,
                    }
                    frames = []
                    for gi in range(3):
                        args = dict(state, gi=gi)
                        if not i and not j:
                            p.evaluate("s=>display(s,1)", args)
                        timing = p.evaluate("s=>display(s,s.gi===2?2:12)", args)
                        rows.append(dict(state=args, **timing))
                        print(i, j, gi, np.mean(timing["samples"], axis=0), flush=True)
                        raw = p.screenshot(path=root / f"score-{i}-{j}-{gi}.png")
                        frames.append(
                            np.asarray(
                                Image.open(io.BytesIO(raw)).convert("RGB"), dtype="f"
                            )
                            / 255
                        )
                    errors.append(
                        [
                            [np.square(f - frames[2]).mean(), ssim(f, frames[2])]
                            for f in frames[:2]
                        ]
                    )
        finally:
            browser.close()
    (root / "timing.json").write_text(json.dumps(rows))
    scores = np.reshape(errors, (5, 3, 2, 2))
    mse = scores[:, :, :, 0]
    report = json.loads(Path("quality.json").read_text())
    report["imageSize"] = list(size.values())
    report["paths"] = paths
    report["imagePSNR"] = np.round(-10 * np.log10(mse.mean(axis=1)), 3).tolist()
    report["pooledPSNR"] = np.round(-10 * np.log10(mse.mean(axis=(0, 1))), 3).tolist()
    report["imageSSIM"] = scores[:, :, :, 1].mean(axis=1).round(5).tolist()
    report["meanSSIM"] = scores[:, :, :, 1].mean(axis=(0, 1)).round(5).tolist()
    report["benchmark"] = {}
    for gi, name in enumerate(["Direct", "Neural", "Reference"]):
        data = rows[gi::3]
        gpu = [s[0] for row in data for s in row["samples"]]
        report["benchmark"][name] = {
            "frames": len(gpu),
            "meanGpuMs": round(float(np.mean(gpu)), 3),
            "completedFPS": round(
                1000 * len(gpu) / sum(row["elapsed"] for row in data), 3
            ),
        }
    print(report, flush=True)
    Path("quality.json").write_text(json.dumps(report, indent=2) + "\n")


if __name__ == "__main__":
    if "sample" in sys.argv:
        with sync_playwright() as api:
            browser = api.chromium.launch(channel="chrome", args=["--enable-gpu"])
            try:
                sample(browser.new_page())
            finally:
                browser.close()
    if "train" in sys.argv:
        train()
    if "score" in sys.argv:
        score()
