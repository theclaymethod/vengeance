import { stormSeed } from './spectrum.js';
import { buildHeadland } from './cliff.js';

export const MAX_CAPSULES = 44; // 44 * 3 = 132 vec4f rig/cloak uniform slots
const CLOUD_DIVISOR = 4;
const HDR = 'rgba16float';
const PANO = [384, 96];
const MAX_PIXELS = 1920 * 1080;
const BATCH = 240, SLOT = 256;

const DESKTOP = {
  basin: 320, sheet: 768, drops: 24000, step: 1 / 120, driftSteps: 216, sea: [560, 620], bed: [560, 420], barrel: [220, 300], photons: 300,
  oceanEvery: 1, skyEvery: 1, causticEvery: 1,
};
// A 390 px screen resolves none of the desktop's grid density. The basin keeps its 640 m extent on 4 m cells.
const PHONE = {
  basin: 160, sheet: 384, drops: 6000, step: 1 / 60, driftSteps: 108, sea: [224, 260], bed: [168, 160], barrel: [110, 150], photons: 150,
  oceanEvery: 2, skyEvery: 4, causticEvery: 2,
};

function phoneShaders(code) {
  const edit = (name, ...pairs) => pairs.reduce((text, [from, to]) => {
    if (!text.includes(from)) throw Error(`${name}.wgsl has no "${from}" to scale for phones`);
    return text.replaceAll(from, to);
  }, code[name]);
  return {
    ...code,
    common: edit('common', ['BASIN / 768.', `BASIN / ${PHONE.sheet}.`]),
    sim: edit('sim', ['const N = 320;', `const N = ${PHONE.basin};`], ['const DX = 2.;', `const DX = ${640 / PHONE.basin}.;`]),
    surface: edit('surface', ['320.', `${PHONE.basin}.`], ['768.', `${PHONE.sheet}.`], ['vec2i(767)', `vec2i(${PHONE.sheet - 1})`]),
    clouds: edit('clouds', ['jitter, 112, 1.)', 'jitter, 40, 2.8)'], ['.5, 44, 2.5)', '.5, 28, 4.)']),
    cliff: edit('cliff', ['mix(20., 8., smoothstep', 'mix(8., 4., smoothstep'], ['k < 8; k++', 'k < 3; k++'], ['/ 8.) * 1.9', '/ 3.) * 1.9'], ['return s / 8.;', 'return s / 3.;']),
    mist: edit('mist', ['const STEPS = 36;', 'const STEPS = 18;']),
    post: edit('post', ['let n = 14; let j = ign(px); var beam', 'let n = 8; let j = ign(px); var beam']),
    water: edit('water',
      ['const RINGS = 620u;', `const RINGS = ${PHONE.sea[1]}u;`], ['const SPOKES = 560u;', `const SPOKES = ${PHONE.sea[0]}u;`],
      ['const ALONG = 300u;', `const ALONG = ${PHONE.barrel[1]}u;`], ['const ACROSS = 220u;', `const ACROSS = ${PHONE.barrel[0]}u;`],
      ['const BED_RINGS = 420u;', `const BED_RINGS = ${PHONE.bed[1]}u;`], ['SPOKES + 1u); let spoke = id % (SPOKES + 1u);\n  let u = f32(ring) / f32(BED_RINGS)', `${PHONE.bed[0] + 1}u); let spoke = id % ${PHONE.bed[0] + 1}u;\n  let u = f32(ring) / f32(BED_RINGS)`],
      ['f32(spoke) / f32(SPOKES) * 2. - 1.) * F.grid.y;\n  return vec3f(F.eye.xz + vec2f(sin(a), cos(a)) * r, r);\n}\n@vertex fn bedVertex', `f32(spoke) / ${PHONE.bed[0]}. * 2. - 1.) * F.grid.y;\n  return vec3f(F.eye.xz + vec2f(sin(a), cos(a)) * r, r);\n}\n@vertex fn bedVertex`],
      ['i < 9; i++', 'i < 5; i++'], ['dt = t * .44;', 'dt = t * .9;'], ['f32(i) * .45) - q.y', 'f32(i) * .9) - q.y'], ['t *= 1.72;', 't *= 2.6;'],
      ['i < 5; i++) {\n    let q = p + r * t;', 'i < 3; i++) {\n    let q = p + r * t;'], ['t *= 2.3;', 't *= 4.6;'],
      ['id % 301u, id / 301u)) / 300.', `id % ${PHONE.photons + 1}u, id / ${PHONE.photons + 1}u)) / ${PHONE.photons}.`]),
  };
}

async function load(path, kind) {
  const response = await fetch(new URL(path, import.meta.url), { cache: 'no-store' });
  if (!response.ok) throw Error('Failed to load ' + path);
  return response[kind]();
}

export async function loadAssets() {
  const [surfPack, cloudPack, wasm, warriorMesh, ...text] = await Promise.all([
    load('./surf.int8.bin', 'arrayBuffer'), load('./cloud-weights.int8.bin', 'arrayBuffer'),
    load('./warrior/warrior.wasm', 'arrayBuffer'), load('./warrior-mesh.bin', 'arrayBuffer'),
    ...['common', 'bake', 'surf', 'scatter', 'ocean', 'cloud-light', 'clouds', 'water', 'cliff', 'warrior', 'spray', 'post', 'sim', 'surface', 'mist'].map((n) => load(`./${n}.wgsl`, 'text')),
  ]);
  for (const pack of [surfPack, cloudPack]) if (pack.byteLength !== 4920) throw Error('Invalid Relic INT8 pack');
  const [common, bake, surf, scatter, ocean, light, clouds, water, cliff, warrior, spray, post, sim, surface, mist] = text;
  return { surfPack, cloudPack, wasm, warriorMesh, code: { common, bake, surf, scatter, ocean, light, clouds, water, cliff, warrior, spray, post, sim, surface, mist } };
}

export async function createRenderer(device, context, format, assets, hero, yaw, phone) {
  const B = GPUBufferUsage, T = GPUTextureUsage, S = GPUShaderStage, ALL = S.VERTEX | S.FRAGMENT | S.COMPUTE;
  const compile = async (label, code) => {
    const module = device.createShaderModule({ label, code });
    const bad = (await module.getCompilationInfo()).messages.find((m) => m.type === 'error');
    if (bad) throw Error(`${label}.wgsl ${bad.lineNum}:${bad.linePos} ${bad.message}\n${code.split('\n')[bad.lineNum - 1]}`);
    return module;
  };
  const Q = phone ? PHONE : DESKTOP;
  const { basin: BASIN, sheet: SHEET, drops: DROPS, step: BASIN_STEP, driftSteps: DRIFT_STEPS } = Q;
  const c = phone ? phoneShaders(assets.code) : assets.code;
  const [bakeM, surfM, scatterM, oceanM, cloudM, waterM, cliffM, heroM, sprayM, postM, simM, surfaceM, mistM] = await Promise.all([
    compile('bake', c.bake), compile('surf', c.surf), compile('scatter', c.scatter), compile('ocean', c.ocean),
    compile('clouds', c.common + c.light + c.clouds), compile('water', c.common + c.water), compile('cliff', c.common + c.cliff),
    compile('warrior', c.common + c.warrior), compile('spray', c.common + c.spray), compile('post', c.common + c.post),
    compile('sim', c.sim), compile('surface', c.common + c.surface), compile('mist', c.common + c.mist),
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

  const frame = device.createBuffer({ size: 17 * 16, usage: B.UNIFORM | B.COPY_DST });
  const capsules = device.createBuffer({ size: MAX_CAPSULES * 48, usage: B.UNIFORM | B.COPY_DST });

  // Parse sculpted Blender 5.3.0 martial-arts skinned mesh (WRM1 binary)
  const mh = new DataView(assets.warriorMesh, 0, 16);
  const vertCount = mh.getUint32(4, true), indexCount = mh.getUint32(8, true);
  const vertBytes = vertCount * 36;
  const heroVerts = buffer(new Uint8Array(assets.warriorMesh, 16, vertBytes), B.VERTEX);
  const heroIndices = buffer(new Uint8Array(assets.warriorMesh, 16 + vertBytes, indexCount * 2), B.INDEX);
  const heroLayout = [{
    arrayStride: 36,
    attributes: [
      { shaderLocation: 0, format: 'float32x3', offset: 0 },
      { shaderLocation: 1, format: 'float32x3', offset: 12 },
      { shaderLocation: 2, format: 'uint8x4', offset: 24 },
      { shaderLocation: 3, format: 'unorm8x4', offset: 28 },
      { shaderLocation: 4, format: 'unorm8x4', offset: 32 },
    ],
  }];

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
  const postLayout = layoutOf(tex(), tex('2d', 'depth'), tex(), tex(), tex());
  const sprayLayout = layoutOf(tex('2d', 'depth'), { visibility: S.VERTEX, buffer: { type: 'read-only-storage' } });
  const basinLayout = layoutOf(tex(), tex(), tex(), tex());
  const mistLayout = layoutOf(tex('2d', 'depth'));
  const sheetLayout = layoutOf(tex(), tex(), tex(), { visibility: S.COMPUTE, storageTexture: { format: HDR } }, tex(), tex());
  const store = { visibility: S.COMPUTE, storageTexture: { format: HDR } };
  const stepLayout = layoutOf({ buffer: { hasDynamicOffset: true } }, tex(), tex(), tex(), tex(), store, store, store, { sampler: {} });
  const surveyLayout = device.createBindGroupLayout({ entries: [{ binding: 9, ...store }] });
  const dropLayout = device.createBindGroupLayout({ entries: [
    { binding: 0, visibility: S.COMPUTE, buffer: { hasDynamicOffset: true } }, ...[2, 3].map((binding) => ({ binding, visibility: S.COMPUTE, texture: {} })),
    { binding: 8, visibility: S.COMPUTE, sampler: {} }, { binding: 10, visibility: S.COMPUTE, buffer: { type: 'storage' } }] });
  const alone = (layout) => device.createPipelineLayout({ bindGroupLayouts: [layout] });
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
    sea: draw(waterM, 'seaVertex', 'seaFragment', { layout: pipelineLayout(basinLayout), depth: reversed }), barrel: draw(waterM, 'barrelVertex', 'barrelFragment', { layout: pipelineLayout(basinLayout), depth: reversed }),
    bed: draw(waterM, 'bedVertex', 'bedFragment', { depth: reversed }),
    rock: draw(cliffM, 'rockVertex', 'rockFragment', { depth: reversed, buffers: stone }),
    rockShadow: draw(cliffM, 'rockShadow', null, { layout: device.createPipelineLayout({ bindGroupLayouts: [fixedLayout] }), depth: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less', depthBias: 2, depthBiasSlopeScale: 2 }, buffers: [{ arrayStride: 40, attributes: [{ shaderLocation: 0, format: 'float32x3', offset: 0 }] }] }),
    hero: draw(heroM, 'heroVertex', 'heroFragment', { depth: reversed, buffers: heroLayout }), cloak: draw(heroM, 'cloakVertex', 'cloakFragment', { depth: reversed }),
    spray: draw(sprayM, 'sprayVertex', 'sprayFragment', { layout: pipelineLayout(sprayLayout), blend: over, topology: 'triangle-strip' }),
    drops: draw(sprayM, 'dropVertex', 'sprayFragment', { layout: pipelineLayout(sprayLayout), blend: over, topology: 'triangle-strip' }),
    mist: draw(mistM, 'screen', 'spindrift', { layout: pipelineLayout(basinLayout, mistLayout) }),
    survey: compute(simM, 'survey', alone(surveyLayout)), flood: compute(simM, 'flood', alone(stepLayout)), advance: compute(simM, 'advance', alone(stepLayout)), scatter: compute(simM, 'scatter', alone(dropLayout)),
    sculpt: compute(surfaceM, 'sculpt', pipelineLayout(sheetLayout)), relief: compute(surfaceM, 'relief', pipelineLayout(sheetLayout)),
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

  // ---- Live basin: two copies of the solver state, stepped in turn
  const pair = () => [0, 1].map(() => texture([BASIN, BASIN], HDR, T.STORAGE_BINDING));
  const ground = texture([BASIN, BASIN], HDR, T.STORAGE_BINDING);
  const [waters, airs, drifts] = [pair(), pair(), pair()];
  const shape = texture([SHEET, SHEET], HDR, T.STORAGE_BINDING, { mipLevelCount: 7 }), skin = texture([SHEET, SHEET], HDR, T.STORAGE_BINDING, { mipLevelCount: 7 });
  const stepData = new Float32Array((BATCH * SLOT) / 4);
  const stepBuffer = device.createBuffer({ size: stepData.byteLength, usage: B.UNIFORM | B.COPY_DST });
  const dropBuffer = device.createBuffer({ size: DROPS * 32, usage: B.STORAGE | B.COPY_DST });
  const stepUniform = { buffer: stepBuffer, size: 144 };
  const basin = [0, 1].map((now) => ({
    step: group(stepLayout, { 0: stepUniform, 1: ground.createView(), 2: waters[now].createView(), 3: airs[now].createView(), 4: drifts[now].createView(), 5: waters[1 - now].createView(), 6: airs[1 - now].createView(), 7: drifts[1 - now].createView(), 8: samplers.edge }),
    drop: group(dropLayout, { 0: stepUniform, 2: waters[now].createView(), 3: airs[now].createView(), 8: samplers.edge, 10: { buffer: dropBuffer } }),
    sculpt: group(sheetLayout, { 0: waters[now].createView(), 1: ground.createView(), 2: blank.createView(), 3: level(shape, 0), 4: airs[now].createView(), 5: drifts[now].createView() }),
    relief: group(sheetLayout, { 0: waters[now].createView(), 1: ground.createView(), 2: level(shape, 0), 3: level(skin, 0), 4: airs[now].createView(), 5: drifts[now].createView() }),
    shown: group(basinLayout, { 0: shape.createView(), 1: skin.createView(), 2: airs[now].createView(), 3: drifts[now].createView() }),
  }));
  const sheetMips = [shape, skin].flatMap((x) => Array.from({ length: 6 }, (_, i) => [group(panoMipLayout, { 0: level(x, i + 1), 2: level(x, i) }), Math.ceil((SHEET >> (i + 1)) / 8)]));
  {
    const enc = device.createCommandEncoder(), p = enc.beginComputePass();
    p.setPipeline(P.survey); p.setBindGroup(0, group(surveyLayout, { 9: ground.createView() })); p.dispatchWorkgroups(BASIN / 8, BASIN / 8); p.end();
    device.queue.submit([enc.finish()]);
  }
  let now = 0, ticks = 0;
  function restartBasin() {
    ticks = 0;
    const enc = device.createCommandEncoder();
    enc.clearBuffer(dropBuffer);
    const p = enc.beginComputePass();
    p.setPipeline(P.flood); p.setBindGroup(0, basin[now].step, [0]); p.dispatchWorkgroups(BASIN / 8, BASIN / 8); p.end();
    device.queue.submit([enc.finish()]);
    now = 1 - now;
  }
  // `steps` lists, for each fixed step, up to 3 overlapping strike impulses with their current ages.
  function advanceBasin(steps) {
    for (let from = 0; from < steps.length; from += BATCH) {
      const batch = steps.slice(from, from + BATCH);
      batch.forEach((st, i) => {
        ticks++;
        const imps = st.impulses || [];
        const base = (i * SLOT) / 4;
        const primaryAge = imps.length ? imps[0].age : -1;
        const primaryRoar = imps.some((im) => im.modeFlag > 0.5) ? 1 : 0;
        stepData.set([
          ticks * BASIN_STEP, primaryAge, primaryRoar, BASIN_STEP,
          hero[0], hero[2], yaw, ticks % 4096,
          +(ticks % DRIFT_STEPS === 0), +(ticks % DRIFT_STEPS === DRIFT_STEPS / 2), DROPS, 0,
        ], base);
        for (let k = 0; k < 3; k++) {
          const im = imps[k];
          if (im) {
            stepData.set([
              im.dirX, im.dirZ, im.coneHalf, im.strength,
              im.age, im.duration, im.frontSpeed, im.modeFlag,
            ], base + 12 + k * 8);
          } else {
            stepData.fill(0, base + 12 + k * 8, base + 20 + k * 8);
          }
        }
      });
      device.queue.writeBuffer(stepBuffer, 0, stepData, 0, (batch.length * SLOT) / 4);
      const enc = device.createCommandEncoder(), p = enc.beginComputePass({ label: 'basin' });
      batch.forEach((_, i) => {
        p.setPipeline(P.advance); p.setBindGroup(0, basin[now].step, [i * SLOT]); p.dispatchWorkgroups(BASIN / 8, BASIN / 8);
        now = 1 - now;
        p.setPipeline(P.scatter); p.setBindGroup(0, basin[now].drop, [i * SLOT]); p.dispatchWorkgroups(Math.ceil(DROPS / 64));
      });
      p.end();
      device.queue.submit([enc.finish()]);
    }
  }
  const driftBlend = () => Math.abs(2 * ((ticks % DRIFT_STEPS) / DRIFT_STEPS) - 1);

  // Shared-vertex grids; the shaders turn vertex_index back into (column, row).
  const grid = (across, along) => {
    const index = new Uint32Array(across * along * 6);
    for (let y = 0, k = 0; y < along; y++) for (let x = 0; x < across; x++) {
      const a = y * (across + 1) + x, b = a + across + 1;
      index.set([a, a + 1, b, b, a + 1, b + 1], k); k += 6;
    }
    return buffer(index, B.INDEX);
  };
  const grids = { sea: grid(...Q.sea), bed: grid(...Q.bed), barrel: grid(...Q.barrel), cloak: grid(72, 56), photons: grid(Q.photons, Q.photons) };

  const columns = buffer(buildHeadland(hero, yaw), B.VERTEX);
  const columnCount = columns.size / 40;
  let shadowReady = false;
  let frames = 0, causticAge = 0;

  let size = [0, 0], t;
  function resize(w, h) {
    if (size[0] === w && size[1] === h) return;
    size = [w, h];
    for (const old of t?.owned || []) old.destroy();
    const owned = [];
    const make = (tw, th, fmt = HDR) => { const x = texture([Math.max(1, tw), Math.max(1, th)], fmt, T.RENDER_ATTACHMENT); owned.push(x); return x.createView(); };
    t = { owned, scene: make(w, h), depth: make(w, h, 'depth32float'), graded: make(w, h), print: make(w, h, 'rgba8unorm'), cloud: make(Math.ceil(w / CLOUD_DIVISOR), Math.ceil(h / CLOUD_DIVISOR)), mist: make(Math.ceil(w / 2), Math.ceil(h / 2)) };
    t.bloom = Array.from({ length: 6 }, (_, i) => make(w >> (i + 1), h >> (i + 1)));
    const spare = blank.createView();
    const bind = (a, depth = blankDepth.createView(), clouds = spare, bloom = spare, mist = spare) => group(postLayout, { 0: a, 1: depth, 2: clouds, 3: bloom, 4: mist });
    t.composeIn = bind(t.scene, t.depth, t.cloud, spare, t.mist);
    t.shrinkIn = [t.graded, ...t.bloom].map((v) => bind(v));
    t.developIn = bind(t.graded, t.depth, spare, t.bloom[0]);
    t.finishIn = bind(t.print);
    t.sprayIn = group(sprayLayout, { 0: t.depth, 1: { buffer: dropBuffer } });
    t.mistIn = group(mistLayout, { 0: t.depth });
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
    const turn = frames++;
    if (turn % Q.oceanEvery === 0) {
      run(P.evolve, [fft.evolve], 32, 32, 3);
      run(P.rows, [fft.rows], 1, 256, 3);
      run(P.columns, [fft.columns], 1, 256, 3);
      run(P.assemble, [fft.assemble], 32, 32, 3);
      for (const [g, n] of fft.mips) run(P.halve, [g], n, n, 3);
    }
    if (turn % Q.skyEvery === 0) {
      run(P.panorama, [fixed, idle, skyOut], PANO[0] / 8, PANO[1] / 8);
      run(P.groundShade, [fixed, idle, skyOut], 24, 24);
      for (const [g, x, y] of panoMips) run(P.panoHalve, [fixed, idle, g], x, y);
    }
    if (view.basin) {
      run(P.sculpt, [fixed, idle, basin[now].sculpt], SHEET / 8, SHEET / 8);
      run(P.relief, [fixed, idle, basin[now].relief], SHEET / 8, SHEET / 8);
      for (const [g, n] of sheetMips) run(P.panoHalve, [fixed, idle, g], n, n);
    }
    sim.end();

    if (!shadowReady) {
      shadowReady = true;
      pass(enc, null, (p) => { p.setPipeline(P.rockShadow); p.setBindGroup(0, fixed); p.setVertexBuffer(0, columns); p.draw(columnCount); },
        { depth: { view: sunDepth.createView(), depthLoadOp: 'clear', depthStoreOp: 'store', depthClearValue: 1 } });
    }
    causticAge = view.submerged ? causticAge + 1 : 0;
    if (view.submerged && (causticAge - 1) % Q.causticEvery === 0) {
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
        if (view.hero) {
          p.setPipeline(P.hero);
          p.setVertexBuffer(0, heroVerts);
          p.setIndexBuffer(heroIndices, 'uint16');
          p.drawIndexed(indexCount);
          mesh('cloak');
        }
        p.setPipeline(P.rock); p.setVertexBuffer(0, columns); p.draw(columnCount);
      }
      p.setBindGroup(2, basin[now].shown);
      if (view.barrel) mesh('barrel');
      mesh('sea');
      if (view.submerged) mesh('bed');
    }, { label: 'scene', depth: { view: t.depth, depthLoadOp: 'clear', depthStoreOp: 'store', depthClearValue: 0 } });

    if (!view.submerged) pass(enc, t.cloud, (p) => quad(p, P.bank, fixed, idle), { label: 'clouds' });
    if (view.basin) pass(enc, t.mist, (p) => quad(p, P.mist, fixed, wet, basin[now].shown, t.mistIn), { label: 'mist' });
    pass(enc, t.graded, (p) => {
      quad(p, P.compose, fixed, wet, t.composeIn);
      if (!view.submerged) { p.setPipeline(P.spray); p.setBindGroup(2, t.sprayIn); p.draw(4, view.spray); if (view.basin) { p.setPipeline(P.drops); p.draw(4, DROPS); } }
    }, { label: 'compose' });
    for (let i = 0; i < 6; i++) pass(enc, t.bloom[i], (p) => quad(p, P.shrink, fixed, idle, t.shrinkIn[i]));
    for (let i = 4; i >= 0; i--) pass(enc, t.bloom[i], (p) => { p.setBlendConstant([0.58, 0.58, 0.58, 1]); quad(p, P.spread, fixed, idle, t.shrinkIn[i + 2]); }, { load: 'load' });
    pass(enc, t.print, (p) => quad(p, P.develop, fixed, idle, t.developIn));
    pass(enc, context.getCurrentTexture().createView(), (p) => quad(p, P.finish, fixed, idle, t.finishIn));
    device.queue.submit([enc.finish()]);
  }
  return { render, resize, restartBasin, advanceBasin, driftBlend, basinStep: BASIN_STEP, cloudDivisor: CLOUD_DIVISOR };
}

// Retina windows would quadruple the march for no visible gain, so the buffer tops out at 1080p's pixel count.
export function bufferSize(width, height, ratio) {
  const w = width * ratio, h = height * ratio, k = Math.min(1, Math.sqrt(MAX_PIXELS / Math.max(1, w * h)));
  return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
}
