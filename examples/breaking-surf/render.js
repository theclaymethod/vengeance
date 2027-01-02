import { stormSeed } from './spectrum.js';
import { buildHeadland } from './cliff.js';

export const MAX_CAPSULES = 44;
const CLOUD_DIVISOR = 4;
const HDR = 'rgba16float';
const PANO = [384, 96];
const MAX_PIXELS = 1920 * 1080;

async function load(path, kind) {
  const response = await fetch(new URL(path, import.meta.url), { cache: 'no-store' });
  if (!response.ok) throw Error('Failed to load ' + path);
  return response[kind]();
}

export async function loadAssets() {
  const [surfPack, cloudPack, wasm, ...text] = await Promise.all([
    load('./surf.int8.bin', 'arrayBuffer'), load('./cloud-weights.int8.bin', 'arrayBuffer'), load('./warrior/warrior.wasm', 'arrayBuffer'),
    ...['common', 'bake', 'surf', 'scatter', 'ocean', 'cloud-light', 'clouds', 'water', 'cliff', 'warrior', 'spray', 'post'].map((n) => load(`./${n}.wgsl`, 'text')),
  ]);
  for (const pack of [surfPack, cloudPack]) if (pack.byteLength !== 4920) throw Error('Invalid Relic INT8 pack');
  const [common, bake, surf, scatter, ocean, light, clouds, water, cliff, warrior, spray, post] = text;
  return { surfPack, cloudPack, wasm, code: { common, bake, surf, scatter, ocean, light, clouds, water, cliff, warrior, spray, post } };
}

export async function createRenderer(device, context, format, assets, hero, yaw) {
  const B = GPUBufferUsage, T = GPUTextureUsage, S = GPUShaderStage, ALL = S.VERTEX | S.FRAGMENT | S.COMPUTE;
  const compile = async (label, code) => {
    const module = device.createShaderModule({ label, code });
    const bad = (await module.getCompilationInfo()).messages.find((m) => m.type === 'error');
    if (bad) throw Error(`${label}.wgsl ${bad.lineNum}:${bad.linePos} ${bad.message}\n${code.split('\n')[bad.lineNum - 1]}`);
    return module;
  };
  const c = assets.code;
  const [bakeM, surfM, scatterM, oceanM, cloudM, waterM, cliffM, heroM, sprayM, postM] = await Promise.all([
    compile('bake', c.bake), compile('surf', c.surf), compile('scatter', c.scatter), compile('ocean', c.ocean),
    compile('clouds', c.common + c.light + c.clouds), compile('water', c.common + c.water), compile('cliff', c.common + c.cliff),
    compile('warrior', c.common + c.warrior), compile('spray', c.common + c.spray), compile('post', c.common + c.post),
  ]);

  const buffer = (data, usage) => {
    const b = device.createBuffer({ size: data.byteLength, usage: usage | B.COPY_DST });
    device.queue.writeBuffer(b, 0, data);
    return b;
  };
  const texture = (size, fmt, usage, extra = {}) => device.createTexture({ size, format: fmt, usage: usage | T.TEXTURE_BINDING, ...extra });
  const levels = (w, h = w) => Math.floor(Math.log2(Math.min(w, h))) + 1;
  const group = (layout, resources) => device.createBindGroup({ layout, entries: Object.entries(resources).map(([binding, resource]) => ({ binding: +binding, resource })) });
  const level = (tex, i, dimension = '2d') => tex.createView({ dimension, baseMipLevel: i, mipLevelCount: 1 });

  const frame = device.createBuffer({ size: 14 * 16, usage: B.UNIFORM | B.COPY_DST });
  const capsules = device.createBuffer({ size: MAX_CAPSULES * 48, usage: B.UNIFORM | B.COPY_DST });

  // ---- One-time bakes
  const vapour = texture([128, 128, 128], 'rgba8unorm', T.STORAGE_BINDING, { dimension: '3d' });
  const cloudLut = texture([32, 16, 64], HDR, T.STORAGE_BINDING, { dimension: '3d' });
  const surfLut = texture([32, 16, 64], HDR, T.STORAGE_BINDING, { dimension: '3d' });
  const rock = texture([1024, 1024], 'rgba8unorm', T.STORAGE_BINDING, { mipLevelCount: levels(1024) });
  const foam = texture([1024, 1024], 'rgba8unorm', T.STORAGE_BINDING, { mipLevelCount: levels(1024) });
  const white = new Uint8Array(128 ** 3);
  for (let i = 0, seed = 187; i < white.length; i++) { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; white[i] = seed >>> 24; }
  const whiteBuffer = buffer(white, B.STORAGE);
  const unpack = (pack) => buffer(Float32Array.from(new Uint8Array(pack), (x) => (x - 128) / 160), B.UNIFORM);
  const compute = (module, entryPoint, layout = 'auto') => device.createComputePipelineAsync({ layout, compute: { module, entryPoint } });
  {
    const [surfBake, cloudBake, volume, rockBake, foamBake, halve] = await Promise.all([
      compute(surfM, 'bakeSurfLut'), compute(scatterM, 'bakeCloudLut'), compute(bakeM, 'vapourBake'), compute(bakeM, 'rockBake'), compute(bakeM, 'foamBake'), compute(bakeM, 'halve'),
    ]);
    const enc = device.createCommandEncoder(), pass = enc.beginComputePass();
    const run = (pipeline, resources, ...count) => { pass.setPipeline(pipeline); pass.setBindGroup(0, group(pipeline.getBindGroupLayout(0), resources)); pass.dispatchWorkgroups(...count); };
    run(surfBake, { 0: { buffer: unpack(assets.surfPack) }, 1: surfLut.createView() }, 8, 4, 16);
    run(cloudBake, { 0: { buffer: unpack(assets.cloudPack) }, 1: cloudLut.createView() }, 8, 4, 16);
    run(volume, { 0: vapour.createView(), 4: { buffer: whiteBuffer } }, 32, 32, 32);
    for (const [pipeline, tex] of [[rockBake, rock], [foamBake, foam]]) {
      run(pipeline, { 1: level(tex, 0) }, 128, 128);
      for (let i = 1; i < tex.mipLevelCount; i++) run(halve, { 2: level(tex, i - 1), 3: level(tex, i) }, Math.ceil((1024 >> i) / 8), Math.ceil((1024 >> i) / 8));
    }
    pass.end();
    device.queue.submit([enc.finish()]);
  }

  // ---- Shared bindings
  const linear = { magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear' };
  const repeat = { addressModeU: 'repeat', addressModeV: 'repeat', addressModeW: 'repeat' };
  const samplers = {
    wrap: device.createSampler({ ...linear, ...repeat, maxAnisotropy: 8 }), edge: device.createSampler(linear),
    shadow: device.createSampler({ ...linear, mipmapFilter: 'nearest', compare: 'less-equal' }), pano: device.createSampler({ ...linear, addressModeU: 'repeat' }),
    tile: device.createSampler({ ...linear, ...repeat }),
  };
  const tex = (viewDimension = '2d', sampleType = 'float') => ({ texture: { viewDimension, sampleType } });
  const layoutOf = (...entries) => device.createBindGroupLayout({ entries: entries.map((e, binding) => ({ binding, visibility: ALL, ...e })) });
  const fixedLayout = layoutOf({ buffer: {} }, { buffer: {} }, { sampler: {} }, { sampler: {} }, tex('3d'), tex('3d'), tex('3d'), tex(), tex(), { sampler: { type: 'comparison' } }, { sampler: {} }, { sampler: {} });
  const liveLayout = layoutOf(tex('2d-array'), tex('2d-array'), tex(), tex(), tex('2d', 'depth'), tex());
  const fixed = group(fixedLayout, {
    0: { buffer: frame }, 1: { buffer: capsules }, 2: samplers.wrap, 3: samplers.edge, 4: vapour.createView(), 5: cloudLut.createView(), 6: surfLut.createView(),
    7: rock.createView(), 8: foam.createView(), 9: samplers.shadow, 10: samplers.pano, 11: samplers.tile,
  });

  const disp = texture([256, 256, 3], HDR, T.STORAGE_BINDING, { mipLevelCount: 9 });
  const slope = texture([256, 256, 3], HDR, T.STORAGE_BINDING, { mipLevelCount: 9 });
  const shade = texture([192, 192], HDR, T.STORAGE_BINDING);
  const pano = texture([PANO[0], PANO[1]], HDR, T.STORAGE_BINDING, { mipLevelCount: 7 });
  const caustic = texture([512, 512], HDR, T.RENDER_ATTACHMENT | T.STORAGE_BINDING, { mipLevelCount: 8 });
  const sunDepth = texture([2048, 2048], 'depth32float', T.RENDER_ATTACHMENT);
  const blank = texture([1, 1], HDR, 0), blankArray = texture([1, 1, 2], HDR, 0), blankDepth = texture([1, 1], 'depth32float', T.RENDER_ATTACHMENT);
  const live = (o = {}) => group(liveLayout, {
    0: disp.createView({ dimension: '2d-array' }), 1: slope.createView({ dimension: '2d-array' }), 2: shade.createView(), 3: pano.createView(), 4: sunDepth.createView(), 5: caustic.createView(), ...o,
  });
  const idle = group(liveLayout, { 0: blankArray.createView({ dimension: '2d-array' }), 1: blankArray.createView({ dimension: '2d-array' }), 2: blank.createView(), 3: blank.createView(), 4: blankDepth.createView(), 5: blank.createView() });
  const wet = live(), dry = live({ 5: blank.createView() });

  const pipelineLayout = (...groups) => device.createPipelineLayout({ bindGroupLayouts: [fixedLayout, liveLayout, ...groups] });
  const shared = pipelineLayout();
  const reversed = { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'greater' };
  const draw = (module, vertex, fragment, { layout = shared, target = HDR, depth, blend, buffers, topology = 'triangle-list' } = {}) => device.createRenderPipelineAsync({
    label: fragment || vertex, layout, vertex: { module, entryPoint: vertex, buffers },
    ...(fragment && { fragment: { module, entryPoint: fragment, targets: [{ format: target, blend }] } }),
    primitive: { topology }, ...(depth && { depthStencil: depth }),
  });
  const postLayout = layoutOf(tex(), tex('2d', 'depth'), tex(), tex());
  const sprayLayout = layoutOf(tex('2d', 'depth'));
  const post = pipelineLayout(postLayout);
  const stone = [{ arrayStride: 40, attributes: [[0, 'float32x3', 0], [1, 'float32x3', 12], [2, 'float32x2', 24], [3, 'float32x2', 32]].map(([shaderLocation, fmt, offset]) => ({ shaderLocation, format: fmt, offset })) }];
  const over = { color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'zero', dstFactor: 'one' } };
  const fade = { color: { srcFactor: 'constant', dstFactor: 'one-minus-constant' }, alpha: { srcFactor: 'one', dstFactor: 'zero' } };
  const sum = { color: { srcFactor: 'one', dstFactor: 'one' }, alpha: { srcFactor: 'one', dstFactor: 'one' } };
  const panoOutLayout = layoutOf({ visibility: S.COMPUTE, storageTexture: { format: HDR } }, { visibility: S.COMPUTE, storageTexture: { format: HDR } });
  const panoMipLayout = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: S.COMPUTE, storageTexture: { format: HDR } }, { binding: 2, visibility: S.COMPUTE, texture: {} }] });

  const P = Object.fromEntries(await Promise.all(Object.entries({
    evolve: compute(oceanM, 'evolve'), rows: compute(oceanM, 'rows'), columns: compute(oceanM, 'columns'), assemble: compute(oceanM, 'assemble'), halve: compute(oceanM, 'halve'),
    panorama: compute(cloudM, 'panorama', pipelineLayout(panoOutLayout)), groundShade: compute(cloudM, 'groundShade', pipelineLayout(panoOutLayout)), panoHalve: compute(cloudM, 'panoHalve', pipelineLayout(panoMipLayout)),
    bank: draw(cloudM, 'screen', 'bankMarch'),
    photons: draw(waterM, 'photonVertex', 'photonFragment', { blend: sum }),
    sea: draw(waterM, 'seaVertex', 'seaFragment', { depth: reversed }), barrel: draw(waterM, 'barrelVertex', 'barrelFragment', { depth: reversed }),
    wall: draw(waterM, 'wallVertex', 'wallFragment', { depth: reversed }), bed: draw(waterM, 'bedVertex', 'bedFragment', { depth: reversed }),
    rock: draw(cliffM, 'rockVertex', 'rockFragment', { depth: reversed, buffers: stone }),
    rockShadow: draw(cliffM, 'rockShadow', null, { layout: device.createPipelineLayout({ bindGroupLayouts: [fixedLayout] }), depth: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less', depthBias: 2, depthBiasSlopeScale: 2 }, buffers: [{ arrayStride: 40, attributes: [{ shaderLocation: 0, format: 'float32x3', offset: 0 }] }] }),
    hero: draw(heroM, 'heroVertex', 'heroFragment', { depth: reversed, topology: 'triangle-strip' }), cloak: draw(heroM, 'cloakVertex', 'cloakFragment', { depth: reversed }),
    spray: draw(sprayM, 'sprayVertex', 'sprayFragment', { layout: pipelineLayout(sprayLayout), blend: over, topology: 'triangle-strip' }),
    compose: draw(postM, 'screen', 'compose', { layout: post }), shrink: draw(postM, 'screen', 'shrink', { layout: post }), spread: draw(postM, 'screen', 'spread', { layout: post, blend: fade }),
    develop: draw(postM, 'screen', 'develop', { layout: post, target: 'rgba8unorm' }), finish: draw(postM, 'screen', 'finish', { layout: post, target: format }),
  }).map(async ([name, pipeline]) => [name, await pipeline])));

  // ---- Ocean resources
  const tide = device.createBuffer({ size: 16, usage: B.UNIFORM | B.COPY_DST });
  const field = device.createBuffer({ size: 3 * 65536 * 32, usage: B.STORAGE });
  const seeds = buffer(stormSeed(), B.STORAGE);
  const array = (t, i) => level(t, i, '2d-array');
  const fft = {
    evolve: group(P.evolve.getBindGroupLayout(0), { 0: { buffer: tide }, 1: { buffer: seeds }, 2: { buffer: field } }),
    rows: group(P.rows.getBindGroupLayout(0), { 2: { buffer: field } }), columns: group(P.columns.getBindGroupLayout(0), { 2: { buffer: field } }),
    assemble: group(P.assemble.getBindGroupLayout(0), { 0: { buffer: tide }, 2: { buffer: field }, 3: array(disp, 0), 4: array(slope, 0) }),
    mips: [disp, slope].flatMap((t) => Array.from({ length: 8 }, (_, i) => [group(P.halve.getBindGroupLayout(0), { 5: array(t, i), 6: array(t, i + 1) }), Math.max(1, 256 >> (i + 4))])),
  };
  const skyOut = group(panoOutLayout, { 0: level(pano, 0), 1: shade.createView() });
  const panoMips = Array.from({ length: 6 }, (_, i) => [group(panoMipLayout, { 0: level(pano, i + 1), 2: level(pano, i) }), Math.ceil((PANO[0] >> (i + 1)) / 8), Math.ceil((PANO[1] >> (i + 1)) / 8)]);
  const causticMips = Array.from({ length: 7 }, (_, i) => [group(panoMipLayout, { 0: level(caustic, i + 1), 2: level(caustic, i) }), Math.ceil((512 >> (i + 1)) / 8)]);
  const causticTarget = level(caustic, 0);

  // Shared-vertex grids; the shaders turn vertex_index back into (column, row).
  const grid = (across, along) => {
    const index = new Uint32Array(across * along * 6);
    for (let y = 0, k = 0; y < along; y++) for (let x = 0; x < across; x++) {
      const a = y * (across + 1) + x, b = a + across + 1;
      index.set([a, a + 1, b, b, a + 1, b + 1], k); k += 6;
    }
    return buffer(index, B.INDEX);
  };
  const grids = { sea: grid(560, 620), bed: grid(560, 420), barrel: grid(220, 300), wall: grid(110, 520), cloak: grid(72, 56), photons: grid(300, 300) };

  const columns = buffer(buildHeadland(hero, yaw), B.VERTEX);
  const columnCount = columns.size / 40;
  let shadowReady = false;

  let size = [0, 0], t;
  function resize(w, h) {
    if (size[0] === w && size[1] === h) return;
    size = [w, h];
    for (const old of t?.owned || []) old.destroy();
    const owned = [];
    const make = (tw, th, fmt = HDR) => { const x = texture([Math.max(1, tw), Math.max(1, th)], fmt, T.RENDER_ATTACHMENT); owned.push(x); return x.createView(); };
    t = { owned, scene: make(w, h), depth: make(w, h, 'depth32float'), graded: make(w, h), print: make(w, h, 'rgba8unorm'), cloud: make(Math.ceil(w / CLOUD_DIVISOR), Math.ceil(h / CLOUD_DIVISOR)) };
    t.bloom = Array.from({ length: 6 }, (_, i) => make(w >> (i + 1), h >> (i + 1)));
    const spare = blank.createView();
    const bind = (a, depth = blankDepth.createView(), clouds = spare, bloom = spare) => group(postLayout, { 0: a, 1: depth, 2: clouds, 3: bloom });
    t.composeIn = bind(t.scene, t.depth, t.cloud);
    t.shrinkIn = [t.graded, ...t.bloom].map((v) => bind(v));
    t.developIn = bind(t.graded, t.depth, spare, t.bloom[0]);
    t.finishIn = bind(t.print);
    t.sprayIn = group(sprayLayout, { 0: t.depth });
  }

  function pass(enc, view, fn, { load = 'clear', depth, label } = {}) {
    const p = enc.beginRenderPass({ label, colorAttachments: view ? [{ view, loadOp: load, storeOp: 'store', clearValue: [0, 0, 0, 1] }] : [], ...(depth && { depthStencilAttachment: depth }) });
    fn(p);
    p.end();
  }
  const quad = (p, pipeline, ...groups) => { p.setPipeline(pipeline); groups.forEach((g, i) => p.setBindGroup(i, g)); p.draw(3); };

  function render(data, capsuleData, view) {
    device.queue.writeBuffer(frame, 0, data);
    device.queue.writeBuffer(capsules, 0, capsuleData);
    device.queue.writeBuffer(tide, 0, new Float32Array([view.time, 1.15, 0, 0]));
    const enc = device.createCommandEncoder();

    const sim = enc.beginComputePass({ label: 'simulate' });
    const run = (pipeline, groups, ...count) => { sim.setPipeline(pipeline); groups.forEach((g, i) => sim.setBindGroup(i, g)); sim.dispatchWorkgroups(...count); };
    run(P.evolve, [fft.evolve], 32, 32, 3);
    run(P.rows, [fft.rows], 1, 256, 3);
    run(P.columns, [fft.columns], 1, 256, 3);
    run(P.assemble, [fft.assemble], 32, 32, 3);
    for (const [g, n] of fft.mips) run(P.halve, [g], n, n, 3);
    run(P.panorama, [fixed, idle, skyOut], PANO[0] / 8, PANO[1] / 8);
    run(P.groundShade, [fixed, idle, skyOut], 24, 24);
    for (const [g, x, y] of panoMips) run(P.panoHalve, [fixed, idle, g], x, y);
    sim.end();

    if (!shadowReady) {
      shadowReady = true;
      pass(enc, null, (p) => { p.setPipeline(P.rockShadow); p.setBindGroup(0, fixed); p.setVertexBuffer(0, columns); p.draw(columnCount); },
        { depth: { view: sunDepth.createView(), depthLoadOp: 'clear', depthStoreOp: 'store', depthClearValue: 1 } });
    }
    if (view.submerged) {
      pass(enc, causticTarget, (p) => { p.setPipeline(P.photons); p.setBindGroup(0, fixed); p.setBindGroup(1, dry); p.setIndexBuffer(grids.photons, 'uint32'); p.drawIndexed(grids.photons.size / 4, 3); });
      const mip = enc.beginComputePass();
      mip.setPipeline(P.panoHalve); mip.setBindGroup(0, fixed); mip.setBindGroup(1, idle);
      for (const [g, n] of causticMips) { mip.setBindGroup(2, g); mip.dispatchWorkgroups(n, n); }
      mip.end();
    }

    pass(enc, t.scene, (p) => {
      p.setBindGroup(0, fixed); p.setBindGroup(1, wet);
      const mesh = (name, instances = 1) => { p.setPipeline(P[name]); p.setIndexBuffer(grids[name], 'uint32'); p.drawIndexed(grids[name].size / 4, instances); };
      if (!view.submerged) {
        if (view.hero) { p.setPipeline(P.hero); p.draw(4); mesh('cloak'); }
        p.setPipeline(P.rock); p.setVertexBuffer(0, columns); p.draw(columnCount);
      }
      if (view.parted) mesh('wall', 2);
      if (view.barrel) mesh('barrel');
      mesh('sea');
      if (view.parted || view.submerged) mesh('bed');
    }, { label: 'scene', depth: { view: t.depth, depthLoadOp: 'clear', depthStoreOp: 'store', depthClearValue: 0 } });

    if (!view.submerged) pass(enc, t.cloud, (p) => quad(p, P.bank, fixed, idle), { label: 'clouds' });
    pass(enc, t.graded, (p) => {
      quad(p, P.compose, fixed, wet, t.composeIn);
      if (!view.submerged) { p.setPipeline(P.spray); p.setBindGroup(2, t.sprayIn); p.draw(4, view.spray); }
    }, { label: 'compose' });
    for (let i = 0; i < 6; i++) pass(enc, t.bloom[i], (p) => quad(p, P.shrink, fixed, idle, t.shrinkIn[i]));
    for (let i = 4; i >= 0; i--) pass(enc, t.bloom[i], (p) => { p.setBlendConstant([0.58, 0.58, 0.58, 1]); quad(p, P.spread, fixed, idle, t.shrinkIn[i + 2]); }, { load: 'load' });
    pass(enc, t.print, (p) => quad(p, P.develop, fixed, idle, t.developIn));
    pass(enc, context.getCurrentTexture().createView(), (p) => quad(p, P.finish, fixed, idle, t.finishIn));
    device.queue.submit([enc.finish()]);
  }
  return { render, resize, cloudDivisor: CLOUD_DIVISOR };
}

// Retina windows would quadruple the march for no visible gain, so the buffer tops out at 1080p's pixel count.
export function bufferSize(width, height, ratio) {
  const w = width * ratio, h = height * ratio, k = Math.min(1, Math.sqrt(MAX_PIXELS / Math.max(1, w * h)));
  return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
}
