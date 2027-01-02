// WebGPU frame graph for the ravine: load-time bakes, then
// mirror pass -> 4x MSAA scene -> half-res fog + AO -> bloom -> grade.

const HDR = 'rgba16float';
const DEPTH = 'depth32float';
const SHADOW = 4096;
const NEAR = 0.01;
const FAR = 60;

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };

// Reversed-Z perspective, column-major. `flip` mirrors the world through y = 0.
function viewProj(eye, fwd, right, focal, aspect, flip) {
  const up = cross(fwd, right);
  const k = NEAR / (FAR - NEAR);
  const rows = [
    right.map((x) => (x * focal) / aspect),
    up.map((x) => x * focal),
    fwd.map((x) => -x * k),
    fwd.slice(),
  ];
  const w = [-dot(rows[0], eye), -dot(rows[1], eye), -dot(rows[2], eye) + k * FAR, -dot(fwd, eye)];
  const s = flip ? -1 : 1;
  const m = new Float32Array(16);
  for (let r = 0; r < 4; r++) {
    m[r] = rows[r][0];
    m[4 + r] = rows[r][1] * s;
    m[8 + r] = rows[r][2];
    m[12 + r] = w[r];
  }
  return m;
}

function sunViewProj(sun) {
  const x = norm(cross(sun, [0, 0, 1]));
  const y = cross(x, sun);
  const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
  for (let c = 0; c < 8; c++) {
    const p = [c & 1 ? 7.6 : -6.6, c & 2 ? 13 : -0.5, c & 4 ? 14 : -6.5];
    [x, y, sun].forEach((a, i) => { lo[i] = Math.min(lo[i], dot(a, p)); hi[i] = Math.max(hi[i], dot(a, p)); });
  }
  const m = new Float32Array(16);
  const row = (r, a, scale, bias) => { m[r] = a[0] * scale; m[4 + r] = a[1] * scale; m[8 + r] = a[2] * scale; m[12 + r] = bias; };
  row(0, x, 2 / (hi[0] - lo[0]), -(hi[0] + lo[0]) / (hi[0] - lo[0]));
  row(1, y, 2 / (hi[1] - lo[1]), -(hi[1] + lo[1]) / (hi[1] - lo[1]));
  row(2, sun, -1 / (hi[2] - lo[2]), hi[2] / (hi[2] - lo[2]));
  m[15] = 1;
  return m;
}

export async function createRenderer({ device, format, neuralWgsl, weightBuffer, sources, world, sunDir, timestamps, isMobile = false }) {
  const B = GPUBufferUsage, T = GPUTextureUsage, S = GPUShaderStage;
  const msaa = isMobile ? 1 : 4;
  const shadowSize = isMobile ? 2048 : SHADOW;

  const compile = async (label, code) => {
    const module = device.createShaderModule({ label, code });
    const info = await module.getCompilationInfo();
    const bad = info.messages.filter((m) => m.type === 'error');
    if (bad.length) throw new Error(`${label}: ${bad.map((m) => `L${m.lineNum}:${m.linePos} ${m.message}`).join('; ')}`);
    return module;
  };
  const postSource = msaa === 1 ? sources.post.replace('texture_depth_multisampled_2d', 'texture_depth_2d') : sources.post;
  const [bake, scene, post] = await Promise.all([
    compile('bake', `${neuralWgsl}\n\n${sources.bake}`),
    compile('scene', sources.scene),
    compile('post', postSource),
  ]);

  const upload = (data, usage) => {
    const b = device.createBuffer({ size: (data.byteLength + 3) & ~3, usage: usage | B.COPY_DST });
    device.queue.writeBuffer(b, 0, data);
    return b;
  };
  const geo = (g) => ({ v: upload(g.verts, B.VERTEX), i: upload(g.idx, B.INDEX), n: g.idx.length });
  const terrain = geo(world.terrain);
  const tubes = geo(world.tubes);
  const falls = geo(world.falls);
  const thinInstances = (p) => {
    if (!isMobile) return p;
    const step = p.name === 'moss' ? 6
      : (p.name === 'shrubA' || p.name === 'shrubB' || p.name === 'shrubFar' || p.name === 'canopyFar' || p.name === 'heart') ? 5
      : (p.name === 'fernA' || p.name === 'fernB' || p.name === 'fernFar' || p.name === 'canopyA' || p.name === 'canopyB' || p.name === 'nest') ? 4
      : (p.name === 'bamboo' || p.name === 'fallen') ? 2 : 1;
    if (step <= 1 || p.count <= step) return p;
    const kept = [];
    let casters = 0;
    for (let i = 0; i < p.count; i += step) {
      for (let k = 0; k < 12; k++) kept.push(p.inst[i * 12 + k]);
      if (i < p.casters) casters++;
    }
    return { ...p, inst: new Float32Array(kept), count: kept.length / 12, casters };
  };
  const reflKeep = new Set(['canopyA', 'canopyB', 'canopyFar', 'palm', 'bamboo', 'stone0', 'stone1', 'stone2', 'stone3']);
  const plants = world.plants.map(thinInstances).map((p) => ({
    ...geo(p.mesh), inst: upload(p.inst, B.VERTEX), count: p.count, casters: p.casters,
    reflect: isMobile ? (p.reflect && reflKeep.has(p.name)) : p.reflect,
  }));

  const linRepeat = device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat', addressModeW: 'repeat', maxAnisotropy: 8 });
  const linClamp = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
  const shadowCmp = device.createSampler({ compare: 'less-equal', magFilter: 'linear', minFilter: 'linear' });

  const tex3 = (size, fmt) => device.createTexture({ size, dimension: '3d', format: fmt, usage: T.STORAGE_BINDING | T.TEXTURE_BINDING | T.COPY_DST });
  const noise = tex3([64, 64, 64], 'rgba8unorm');
  const lut = [0, 1, 2].map(() => tex3([32, 32, 32], HDR));
  const sky = tex3(world.volume.dims, HDR);
  const bounce = tex3(world.volume.dims, HDR);
  const density = device.createTexture({ size: world.volume.dims, dimension: '3d', format: 'r8unorm', usage: T.TEXTURE_BINDING | T.COPY_DST });
  device.queue.writeTexture({ texture: density }, world.volume.packed, { bytesPerRow: world.volume.dims[0], rowsPerImage: world.volume.dims[1] }, world.volume.dims);
  const shadow = device.createTexture({ size: [shadowSize, shadowSize], format: DEPTH, usage: T.RENDER_ATTACHMENT | T.TEXTURE_BINDING });
  const MOSS = 1024, MIPS = 11;
  const moss = device.createTexture({ size: [MOSS, MOSS], mipLevelCount: MIPS, format: 'rgba8unorm', usage: T.RENDER_ATTACHMENT | T.TEXTURE_BINDING });

  // --- Pipelines
  const attr = (...list) => { let o = 0; return list.map(([loc, n]) => { const a = { shaderLocation: loc, offset: o, format: n === 1 ? 'float32' : `float32x${n}` }; o += n * 4; return a; }); };
  const rockBuf = [{ arrayStride: 32, attributes: attr([0, 3], [1, 3], [2, 2]) }];
  const woodBuf = [{ arrayStride: 40, attributes: attr([0, 3], [1, 3], [2, 2], [3, 2]) }];
  const plantBuf = [
    { arrayStride: 36, attributes: attr([0, 3], [1, 3], [2, 2], [3, 1]) },
    { arrayStride: 48, stepMode: 'instance', attributes: attr([4, 4], [5, 4], [6, 4]) },
  ];
  const fallBuf = [{ arrayStride: 28, attributes: attr([0, 3], [1, 2], [2, 2]) }];

  const VF = S.VERTEX | S.FRAGMENT;
  const t3 = { sampleType: 'float', viewDimension: '3d' };
  const sceneBGL = device.createBindGroupLayout({ entries: [
    { binding: 0, visibility: VF, buffer: {} },
    { binding: 1, visibility: VF, sampler: {} },
    { binding: 2, visibility: VF, sampler: {} },
    { binding: 3, visibility: VF, sampler: { type: 'comparison' } },
    { binding: 4, visibility: VF, texture: { sampleType: 'depth' } },
    { binding: 5, visibility: VF, texture: t3 },
    { binding: 6, visibility: VF, texture: {} },
    { binding: 7, visibility: VF, texture: t3 },
    { binding: 8, visibility: VF, texture: t3 },
    { binding: 9, visibility: VF, texture: t3 },
    { binding: 10, visibility: VF, texture: t3 },
  ] });
  const reflBGL = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: S.FRAGMENT, texture: {} }] });
  const shadowBGL = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: S.VERTEX, buffer: {} }] });
  const sceneLayout = device.createPipelineLayout({ bindGroupLayouts: [sceneBGL] });
  const waterLayout = device.createPipelineLayout({ bindGroupLayouts: [sceneBGL, reflBGL] });
  const shadowLayout = device.createPipelineLayout({ bindGroupLayouts: [shadowBGL] });
  const over = { color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } };

  const draw = (name, buffers, count, { layout = sceneLayout, blend, write = true, mirror = 0 } = {}) => device.createRenderPipelineAsync({
    label: name, layout,
    vertex: { module: scene, entryPoint: `${name}VS`, buffers },
    fragment: { module: scene, entryPoint: `${name}FS`, constants: name === 'water' ? {} : { MIRROR: mirror }, targets: [{ format: HDR, blend }] },
    primitive: { topology: 'triangle-list' },
    multisample: { count },
    depthStencil: { format: DEPTH, depthCompare: 'greater', depthWriteEnabled: write },
  });
  const cast = (name, buffers) => device.createRenderPipelineAsync({
    label: name, layout: shadowLayout, vertex: { module: scene, entryPoint: name, buffers },
    primitive: { topology: 'triangle-list' },
    depthStencil: { format: DEPTH, depthCompare: 'less', depthWriteEnabled: true, depthBias: 2, depthBiasSlopeScale: 1.5 },
  });
  const full = (name, targets, constants = {}) => device.createRenderPipelineAsync({
    label: name, layout: 'auto', vertex: { module: post, entryPoint: 'quadVS' },
    fragment: { module: post, entryPoint: name, constants, targets: targets.map((f) => ({ format: f })) },
  });
  const comp = (entryPoint) => device.createComputePipelineAsync({ label: entryPoint, layout: 'auto', compute: { module: bake, entryPoint } });

  const passes = {};
  const set = async (key, p) => { passes[key] = await p; };
  await Promise.all([
    set('rockMain', draw('rock', rockBuf, msaa, { mirror: 0 })),
    set('woodMain', draw('wood', woodBuf, msaa, { mirror: 0 })),
    set('plantMain', draw('plant', plantBuf, msaa, { mirror: 0 })),
    set('fallMain', draw('fall', fallBuf, msaa, { blend: over, write: false, mirror: 0 })),
    set('rockRefl', draw('rock', rockBuf, 1, { mirror: 1 })),
    set('woodRefl', draw('wood', woodBuf, 1, { mirror: 1 })),
    set('plantRefl', draw('plant', plantBuf, 1, { mirror: 1 })),
    set('fallRefl', draw('fall', fallBuf, 1, { blend: over, write: false, mirror: 1 })),
    set('water', draw('water', [], msaa, { layout: waterLayout, blend: over })),
    set('rockShadow', cast('rockShadow', rockBuf)),
    set('woodShadow', cast('rockShadow', woodBuf.map((b) => ({ ...b, attributes: b.attributes.slice(0, 1) })))),
    set('plantShadow', cast('plantShadow', plantBuf)),
    set('half', full('halfFS', [HDR, 'rgba16float'], isMobile ? { FOG_STEPS: 10, AO_STEPS: 4 } : {})),
    set('down', full('downFS', [HDR])),
    set('blurX', full('blurX', [HDR], isMobile ? { BLUR_RAD: 3 } : {})),
    set('blurY', full('blurY', [HDR], isMobile ? { BLUR_RAD: 3 } : {})),
    set('final', full('finalFS', [format], isMobile ? { UP_LO: 0, UP_HI: 1 } : {})),
    set('bakeNeural', comp('bakeNeural')),
    set('bakeNoise', comp('bakeNoise')),
    set('bakeSky', comp('bakeSky')),
    set('bakeBounce', comp('bakeBounce')),
    set('moss', device.createRenderPipelineAsync({
      layout: 'auto', vertex: { module: bake, entryPoint: 'mossVS' },
      fragment: { module: bake, entryPoint: 'mossFS', targets: [{ format: 'rgba8unorm' }] },
      depthStencil: { format: DEPTH, depthCompare: 'less', depthWriteEnabled: true },
    })),
    set('mip', device.createRenderPipelineAsync({
      layout: 'auto', vertex: { module: bake, entryPoint: 'mipVS' },
      fragment: { module: bake, entryPoint: 'mipFS', targets: [{ format: 'rgba8unorm' }] },
    })),
  ]);

  // --- Uniforms
  const FRAME = 272;
  const mainU = device.createBuffer({ size: FRAME, usage: B.UNIFORM | B.COPY_DST });
  const reflU = device.createBuffer({ size: FRAME, usage: B.UNIFORM | B.COPY_DST });
  const sunVP = sunViewProj(sunDir);
  const { dims, origin, cell } = world.volume;
  const volSize = dims.map((d) => d * cell);

  const group = (pipe, entries, index = 0) => device.createBindGroup({
    layout: pipe.getBindGroupLayout ? pipe.getBindGroupLayout(index) : pipe,
    entries: Object.entries(entries).map(([binding, resource]) => ({ binding: Number(binding), resource })),
  });
  const buf = (buffer) => ({ buffer });

  // --- Load-time bakes
  const neuralU = device.createBuffer({ size: 16, usage: B.UNIFORM | B.COPY_DST });
  const neuralBG = group(passes.bakeNeural, { 0: buf(weightBuffer), 1: buf(neuralU), 2: lut[0].createView(), 3: lut[1].createView(), 4: lut[2].createView() });
  const bakeNeural = (on) => {
    device.queue.writeBuffer(neuralU, 0, new Float32Array([on ? 1 : 0, 0, 0, 0]));
    const enc = device.createCommandEncoder();
    const c = enc.beginComputePass();
    c.setPipeline(passes.bakeNeural); c.setBindGroup(0, neuralBG); c.dispatchWorkgroups(8, 8, 8); c.end();
    device.queue.submit([enc.finish()]);
  };

  const frameData = new Float32Array(FRAME / 4);
  const writeFrame = (buffer, { vp, eye, focal, w, h, time, sun, fwd, mist, right, flow, params, refl, under }) => {
    frameData.set(vp, 0);
    frameData.set(sunVP, 16);
    frameData.set([...eye, focal, w, h, time, w / h, ...sunDir, sun, ...fwd, mist, ...right, flow, ...params, refl, under, NEAR, FAR, ...origin, 0, ...volSize, 0], 32);
    device.queue.writeBuffer(buffer, 0, frameData);
  };

  {
    writeFrame(mainU, { vp: sunVP, eye: [0, 0, 0], focal: 1, w: 1, h: 1, time: 0, sun: 1, fwd: [0, 0, 1], mist: 1, right: [1, 0, 0], flow: 1, params: [1, 1, 1, 1], refl: 0, under: 0 });
    const enc = device.createCommandEncoder();
    const mossDepth = device.createTexture({ size: [MOSS, MOSS], format: DEPTH, usage: T.RENDER_ATTACHMENT });
    let p = enc.beginRenderPass({
      colorAttachments: [{ view: moss.createView({ mipLevelCount: 1 }), loadOp: 'clear', storeOp: 'store', clearValue: [0.5, 0.5, 0, 0.3] }],
      depthStencilAttachment: { view: mossDepth.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'discard' },
    });
    p.setPipeline(passes.moss); p.draw(6, 5200 * 9); p.end();
    for (let m = 1; m < MIPS; m++) {
      p = enc.beginRenderPass({ colorAttachments: [{ view: moss.createView({ baseMipLevel: m, mipLevelCount: 1 }), loadOp: 'clear', storeOp: 'store' }] });
      p.setPipeline(passes.mip);
      p.setBindGroup(0, group(passes.mip, { 0: moss.createView({ baseMipLevel: m - 1, mipLevelCount: 1 }) }));
      p.draw(3); p.end();
    }
    p = enc.beginRenderPass({ colorAttachments: [], depthStencilAttachment: { view: shadow.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' } });
    const bg = group(shadowBGL, { 0: buf(mainU) });
    p.setPipeline(passes.rockShadow); p.setBindGroup(0, bg);
    p.setVertexBuffer(0, terrain.v); p.setIndexBuffer(terrain.i, 'uint32'); p.drawIndexed(terrain.n);
    p.setPipeline(passes.woodShadow);
    p.setVertexBuffer(0, tubes.v); p.setIndexBuffer(tubes.i, 'uint32'); p.drawIndexed(tubes.n);
    p.setPipeline(passes.plantShadow);
    for (const q of plants) if (q.casters) {
      p.setVertexBuffer(0, q.v); p.setVertexBuffer(1, q.inst); p.setIndexBuffer(q.i, 'uint32'); p.drawIndexed(q.n, q.casters);
    }
    p.end();
    const volU = upload(new Float32Array([...origin, 0, ...volSize, 0, ...sunDir, 6, ...sunVP]), B.UNIFORM);
    const c = enc.beginComputePass();
    c.setPipeline(passes.bakeNoise); c.setBindGroup(0, group(passes.bakeNoise, { 0: noise.createView() })); c.dispatchWorkgroups(16, 16, 16);
    c.setPipeline(passes.bakeSky);
    c.setBindGroup(0, group(passes.bakeSky, { 0: buf(volU), 1: density.createView(), 2: linClamp, 3: sky.createView() }));
    c.dispatchWorkgroups(...dims.map((d) => Math.ceil(d / 4)));
    c.setPipeline(passes.bakeBounce);
    c.setBindGroup(0, group(passes.bakeBounce, { 0: buf(volU), 1: density.createView(), 2: linClamp, 3: bounce.createView(), 4: sky.createView(), 5: shadow.createView(), 6: shadowCmp }));
    c.dispatchWorkgroups(...dims.map((d) => Math.ceil(d / 4)));
    c.end();
    device.queue.submit([enc.finish()]);
  }

  const sceneBG = [mainU, reflU].map((u) => group(sceneBGL, {
    0: buf(u), 1: linRepeat, 2: linClamp, 3: shadowCmp, 4: shadow.createView(), 5: noise.createView(), 6: moss.createView(),
    7: sky.createView(), 8: bounce.createView(), 9: lut[0].createView(), 10: lut[2].createView(),
  }));

  // --- Size-dependent targets
  let R = null;
  const resize = (w, h) => {
    if (R && R.w === w && R.h === h) return;
    R?.all.forEach((t) => t.destroy());
    const all = [];
    const target = (tw, th, fmt, sampleCount = 1, usage = T.RENDER_ATTACHMENT | T.TEXTURE_BINDING) => {
      const t = device.createTexture({ size: [Math.max(1, tw), Math.max(1, th)], format: fmt, sampleCount, usage });
      all.push(t);
      return t.createView();
    };
    const hw = Math.ceil(w / 2), hh = Math.ceil(h / 2), qw = Math.ceil(w / 4), qh = Math.ceil(h / 4);
    const rw = isMobile ? Math.ceil(w / 3) : hw, rh = isMobile ? Math.ceil(h / 3) : hh;
    R = { w, h, rw, rh, all };
    R.msaa = msaa > 1 ? target(w, h, HDR, msaa, T.RENDER_ATTACHMENT) : null;
    R.depth = target(w, h, DEPTH, msaa);
    R.hdr = target(w, h, HDR);
    R.refl = target(rw, rh, HDR);
    R.reflDepth = target(rw, rh, DEPTH, 1, T.RENDER_ATTACHMENT);
    R.fog = target(hw, hh, HDR);
    R.ao = target(hw, hh, 'rgba16float');
    R.b0 = target(qw, qh, HDR);
    R.b1 = target(qw, qh, HDR);
    R.reflBG = group(reflBGL, { 0: R.refl });
    R.halfBG = group(passes.half, {
      0: buf(mainU), 1: linClamp, 2: linRepeat, 3: R.depth, 4: shadow.createView(), 5: shadowCmp,
      6: sky.createView(), 7: noise.createView(), 8: lut[1].createView(), 9: lut[2].createView(),
    });
    R.downBG = group(passes.down, { 1: linClamp, 10: R.hdr });
    R.blurXBG = group(passes.blurX, { 1: linClamp, 10: R.b0 });
    R.blurYBG = group(passes.blurY, { 1: linClamp, 10: R.b1 });
    R.finalBG = group(passes.final, { 0: buf(mainU), 1: linClamp, 3: R.depth, 10: R.hdr, 11: R.fog, 12: R.ao, 13: R.b0 });
  };

  // --- Optional GPU timing
  let gpuMs = null;
  const q = timestamps ? {
    set: device.createQuerySet({ type: 'timestamp', count: 2 }),
    resolve: device.createBuffer({ size: 16, usage: B.QUERY_RESOLVE | B.COPY_SRC }),
    read: device.createBuffer({ size: 16, usage: B.MAP_READ | B.COPY_DST }),
    busy: false,
  } : null;

  const drawScene = (pass, kind, bg, refl) => {
    pass.setBindGroup(0, bg);
    pass.setPipeline(passes[`plant${kind}`]);
    for (const g of plants) if (!refl || g.reflect) {
      pass.setVertexBuffer(0, g.v); pass.setVertexBuffer(1, g.inst); pass.setIndexBuffer(g.i, 'uint32'); pass.drawIndexed(g.n, g.count);
    }
    pass.setPipeline(passes[`wood${kind}`]);
    pass.setVertexBuffer(0, tubes.v); pass.setIndexBuffer(tubes.i, 'uint32'); pass.drawIndexed(tubes.n);
    pass.setPipeline(passes[`rock${kind}`]);
    pass.setVertexBuffer(0, terrain.v); pass.setIndexBuffer(terrain.i, 'uint32'); pass.drawIndexed(terrain.n);
  };
  const drawFalls = (pass, kind) => {
    pass.setPipeline(passes[`fall${kind}`]);
    pass.setVertexBuffer(0, falls.v); pass.setIndexBuffer(falls.i, 'uint32'); pass.drawIndexed(falls.n);
  };

  let frameIdx = 0;
  return {
    setNeural: bakeNeural,
    get gpuMs() { return gpuMs; },
    render(view, w, h, f) {
      const resized = !R || R.w !== w || R.h !== h;
      resize(w, h);
      const under = f.eye[1] < 0 ? 1 : 0;
      const common = { ...f, w, h, under };
      writeFrame(mainU, { ...common, vp: viewProj(f.eye, f.fwd, f.right, f.focal, w / h, false), refl: 0 });
      const doRefl = !isMobile || resized || (frameIdx % 4 === 0);
      frameIdx++;
      if (doRefl) {
        // Above water: mirrored world. Below: the real world above the surface, seen through Snell's window.
        writeFrame(reflU, { ...common, w: R.rw, h: R.rh, vp: viewProj(f.eye, f.fwd, f.right, f.focal, w / h, !under), refl: 1 });
      }

      const enc = device.createCommandEncoder();
      const haze = [0.30, 0.38, 0.25, 1];
      const time = q && !q.busy;
      let p;
      if (doRefl) {
        p = enc.beginRenderPass({
          colorAttachments: [{ view: R.refl, loadOp: 'clear', storeOp: 'store', clearValue: haze }],
          depthStencilAttachment: { view: R.reflDepth, depthClearValue: 0, depthLoadOp: 'clear', depthStoreOp: 'discard' },
          ...(time ? { timestampWrites: { querySet: q.set, beginningOfPassWriteIndex: 0 } } : {}),
        });
        drawScene(p, 'Refl', sceneBG[1], true);
        drawFalls(p, 'Refl');
        p.end();
      }

      p = enc.beginRenderPass({
        colorAttachments: [msaa > 1
          ? { view: R.msaa, resolveTarget: R.hdr, loadOp: 'clear', storeOp: 'discard', clearValue: haze }
          : { view: R.hdr, loadOp: 'clear', storeOp: 'store', clearValue: haze }],
        depthStencilAttachment: { view: R.depth, depthClearValue: 0, depthLoadOp: 'clear', depthStoreOp: 'store' },
        ...(!doRefl && time ? { timestampWrites: { querySet: q.set, beginningOfPassWriteIndex: 0 } } : {}),
      });
      drawScene(p, 'Main', sceneBG[0], false);
      p.setPipeline(passes.water); p.setBindGroup(1, R.reflBG); p.draw(6);
      drawFalls(p, 'Main');
      p.end();

      const quad = (pipe, bg, views, extra = {}) => {
        const c = enc.beginRenderPass({ colorAttachments: views.map((v) => ({ view: v, loadOp: 'clear', storeOp: 'store' })), ...extra });
        c.setPipeline(pipe); c.setBindGroup(0, bg); c.draw(3); c.end();
      };
      quad(passes.half, R.halfBG, [R.fog, R.ao]);
      quad(passes.down, R.downBG, [R.b0]);
      quad(passes.blurX, R.blurXBG, [R.b1]);
      quad(passes.blurY, R.blurYBG, [R.b0]);
      quad(passes.final, R.finalBG, [view], time ? { timestampWrites: { querySet: q.set, endOfPassWriteIndex: 1 } } : {});
      if (time) {
        enc.resolveQuerySet(q.set, 0, 2, q.resolve, 0);
        enc.copyBufferToBuffer(q.resolve, 0, q.read, 0, 16);
      }
      device.queue.submit([enc.finish()]);
      if (time) {
        q.busy = true;
        q.read.mapAsync(GPUMapMode.READ).then(() => {
          const [a, b] = new BigUint64Array(q.read.getMappedRange());
          const ms = Number(b - a) / 1e6;
          q.read.unmap();
          if (ms > 0 && ms < 1000) gpuMs = gpuMs == null ? ms : gpuMs * 0.9 + ms * 0.1;
          q.busy = false;
        }, () => {});
      }
    },
  };
}
