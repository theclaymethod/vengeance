# One tire on wet clay

Preliminary CPU experiment. No promotion or frame-rate claim. Open Forest Trail with
`?clay=base&slip=.15&moisture=.8` to spin the tires 15% faster than rolling speed.
Use `clay=off` to remove wheel height edits, `fit` for the linear correction or
`840`, `1104`, `2088`, `3848`, `4920` for the INT8 budget caps. The plain URL
retains stock spin, shader behavior and bindings. The existing WebGPU device
check applies. No extra dispatch, texture or readback is needed. Only texels
crossing 20 cm behind a forward-moving wheel evaluate the correction.
The linear kernel uses 24 scalar coefficients and the INT8 kernel reads one
packed buffer. The phase uses wheel spin at the estimated contact center.

Run the CPU bake from the checkout root on macOS with clang++, Python and uv.

```sh
uv venv .scratch/tire-clay/env
uv pip install --python .scratch/tire-clay/env/bin/python numpy pillow
.scratch/tire-clay/env/bin/python examples/forest-trail/clay/bake.py
```

This regenerates the shader coefficients and INT8 files here. It writes
`metrics.json`, `comparison.png` and per-pass height fields in meters to
`.scratch/tire-clay/`. The solver is single-threaded. Each of 13 passes
has 720 fixed steps and a 15 second subprocess limit.

### What the numbers measure

A 0.25 m radius tire travels at 2 m/s for 0.6 s with 22 mm prescribed hub
penetration. Both models use the same tread phase, stagger, relief and width.
Slip means excess circumferential speed divided by forward speed. Moisture
is a unitless softening parameter. The 0.60 × 1.00 × 0.15 m bed starts flat.
The teacher uses 46,080 material points, 25 mm grid cells, 85% FLIP velocity
transfer, a fixed base and sliding walls. A pressure cap and pressure-dependent
deviatoric yield limit plastic flow. Each contact sample solves two axial
linear finite elements in series with the middle node eliminated. Normal
traction and friction act on the top particles. The wheel follows a prescribed
path. There is no carcass bending, suspension feedback, gravity, pore flow or
measured clay calibration. Project the advected surface onto the texel grid
after step 720. Surface interpolation and numerical damping can soften tracks.

The CPU baseline replays the displacement and freshness equations from
`../mud.wgsl` at 60 Hz with half-float storage, constant 0.5 clod, no water,
straight travel and one wheel. It excludes scene noise, four-wheel overlap,
turns and irregular frame intervals. It is a restricted CPU port. Live shader
parity is pending. A 24 × 18 cell interior crop excludes entry, exit and walls.

Fit nine whole passes at slip 0, .30, .60 crossed with moisture .35, .65, .95.
Use only final baseline height, tread phase, lateral position, slip and moisture.
Fit the residual with ridge regression (0.1) on analytic features or fixed
random ReLU units (seed 572) with quantized readout. Each unit stores 10
input weights, bias and output weight as signed bytes. A shared float scale
adds four bytes. Replay the decoded correction at wheel exit, including
subsequent slump and recovery. Hold out slip .15 and .45 crossed with moisture
.50 and .80. The table pools all 1,728 held-out samples against the teacher.

| Model | Encoded weights (B) | Height RMSE (mm) |
|---|---:|---:|
| Current heightfield | – | 9.579 |
| Flat control | – | 0.554 |
| Linear fit | 96 (float32 equivalent) | 0.133 |
| 840 | 832 | 0.145 |
| 1,104 | 1,096 | 0.091 |
| 2,088 | 2,080 | 0.088 |
| 3,848 | 3,844 | 0.074 |
| 4,920 | 4,912 | 0.068 |

Most of the baseline error is its 13.5 mm berm. The teacher predicts much
smaller shoulders. The fit can erase existing relief on uneven ground.
The live exit estimate uses instantaneous speed, so steering and overlapping
passes can miss or duplicate edits. Reverse retains stock deformation.
These results establish interpolation on a synthetic bed only.

### Live verification still required

The original scene and web dependencies were copied from revision
`9c85a83d49dc94090ed74559f3234c9310f311b1` into
`.scratch/tire-clay/ref_hi/` before editing the scene. Grove seed 171,
mist light, cruise, film camera, 90 warmup frames, 1/60 s and 1920 × 1080.
Run the following from this checkout only when a GPU slot is available.
It uses the existing local Forest Trail capture host. It checks stock parity
at frame 119 and records GPU timings separately from the saved stills.

```sh
node --input-type=module <<'JS'
import {open,base,server} from './.scratch/forest-v2/cap.mjs'
import {writeFile} from 'node:fs/promises'
const dir='.scratch/tire-clay/'
try {
  for(const timing of [false,true]){
    const {b,page,log}=await open({timing})
    try {
      for(const mode of ['ref_hi','stock','off','base','fit','840','1104','2088','3848','4920']){
        const root=mode==='ref_hi'?new URL('/.scratch/tire-clay/ref_hi/examples/forest-trail/',base):base
        const extra=['ref_hi','stock'].includes(mode)?'':'&clay='+mode+'&slip=.15&moisture=.8'
        await page.goto(root+'?film&light=mist'+extra)
        await page.waitForFunction(()=>typeof window.forestFrame==='function')
        const result=await page.evaluate(async timing=>{
          await dev.queue.onSubmittedWorkDone()
          if(timing)gpu.total=[]
          let png
          for(let i=0;i<120;i++){
            forestFrame(i/60)
            if(!timing&&i===119)png=document.querySelector('canvas').toDataURL().split(',')[1]
            await dev.queue.onSubmittedWorkDone()
          }
          if(timing)await new Promise(resolve=>requestAnimationFrame(resolve))
          const times=timing?gpu.total.slice(-120).sort((a,b)=>a-b):[]
          return {png,webgl:contexts.filter(k=>/webgl/i.test(k)).length,n:times.length,p50:times[60],p95:times[114]}
        },timing)
        const {png,...stats}=result
        console.log(mode,stats,log)
        if(stats.webgl||timing&&stats.n!==120||log.some(l=>/^(error|page):/.test(l)))throw Error(mode)
        if(png)await writeFile(dir+mode+'.png',Buffer.from(png,'base64'))
      }
    } finally {await b.close()}
  }
} finally {server.close()}
JS
cmp .scratch/tire-clay/{ref_hi,stock}.png
```

This is a smoke check. Full scene evaluation also requires depth and silhouette
parity, all held-out trajectories, separate frame PSNR and SSIM against
the original and an aligned offline render, live frame cadence, and a matched
top-bottom Pulse video. The local patch teacher has no full-scene renderer.
