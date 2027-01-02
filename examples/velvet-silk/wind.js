const KNOTS = 112 * 56 + 26 * 150, FINE = 448 * 224 + 104 * 600, GOWN = 448 * 224 * 16
// Steps between two looks at the whole drape, and how often each look may shorten them.
const BOUT = 8, ROUNDS = 8, PLOTS = 96 * 96
// Cloth takes about this long to hang still after the air does.
const SETTLE = 9

// `home` holds every point of the undisturbed drape: the gown, then the sash.
export async function createWind(device, code, home, grain, {STEP = 1 / 960, phase = 0, rounds = ROUNDS, maxSubsteps = 0} = {}) {
  const module = device.createShaderModule({code})
  const errors = (await module.getCompilationInfo()).messages.filter(e => e.type === 'error')
  if (errors.length) throw Error(errors.map(e => 'wind ' + e.lineNum + ': ' + e.message).join('\n'))
  const U = GPUBufferUsage
  const names = ['survey', 'stir', 'blow', 'reel', 'press', 'loosen', 'tighten', 'freeze', 'again', 'last', 'commit', 'carry', 'enclose', 'group', 'meet', 'crease', 'rain', 'soften', 'sweep']
  const pipelines = Object.fromEntries(await Promise.all(names.map(async entryPoint => [entryPoint, await device.createComputePipelineAsync({label: entryPoint, layout: 'auto', compute: {module, entryPoint}})])))
  const space = (size, usage = U.STORAGE | U.COPY_SRC) => device.createBuffer({size, usage})
  const bind = (name, resources) => device.createBindGroup({layout: pipelines[name].getBindGroupLayout(0), entries: Object.entries(resources).map(([binding, r]) => ({binding: +binding, resource: r instanceof GPUBuffer ? {buffer: r} : r}))})
  const air = space(32, U.UNIFORM | U.COPY_DST), knots = space(KNOTS * 48), motion = [space(KNOTS * 32), space(KNOTS * 32)]
  const gusts = space(KNOTS * 16), line = space(KNOTS * 16), pull = space(KNOTS * 4), grips = space(KNOTS * 32), touches = space(26 * 150 * 48)
  const began = space(KNOTS * 16), stride = space(KNOTS * 16), kept = space(KNOTS * 8), folds = space(FINE * 16), cover = space(PLOTS * 4), shade = space(PLOTS * 16), limits = space(KNOTS * 4), boxes = space((KNOTS + 98) * 32)
  const tally = space(32), sizes = space(7 * 12, U.STORAGE | U.INDIRECT), fine = [space(FINE * 16), space(FINE * 16)]
  const tile = device.createSampler({minFilter: 'linear', magFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat', addressModeW: 'repeat'})
  const both = make => [0, 1].map(make), other = i => motion[1 - i]
  const bound = {
    stir: both(i => bind('stir', {0: air, 1: knots, 2: motion[i], 3: gusts, 4: grain, 5: tile})),
    blow: both(i => bind('blow', {0: air, 1: knots, 2: motion[i], 3: other(i), 4: gusts})),
    reel: both(i => bind('reel', {1: knots, 3: other(i), 5: line, 6: pull})),
    press: both(i => bind('press', {0: air, 1: knots, 2: motion[i], 3: other(i), 4: touches, 7: grips})),
    loosen: both(i => bind('loosen', {0: began, 1: motion[i], 2: stride, 6: knots, 7: kept})),
    tighten: both(i => bind('tighten', {0: began, 1: motion[i], 2: stride, 3: limits, 7: kept})),
    commit: both(i => bind('commit', {0: began, 1: motion[i], 2: stride, 7: kept})),
    freeze: bind('freeze', {0: began, 2: stride, 7: kept}), again: bind('again', {4: tally, 5: sizes}), last: bind('last', {4: tally, 5: sizes}),
    carry: both(i => bind('carry', {0: stride, 1: home, 2: fine[1 - i], 3: folds})),
    enclose: both(i => bind('enclose', {0: fine[i], 1: fine[1 - i], 2: boxes, 3: limits})),
    group: bind('group', {2: boxes}),
    meet: both(i => bind('meet', {0: fine[i], 1: fine[1 - i], 3: limits, 4: boxes, 5: touches, 6: began, 7: tally})),
    rain: both(i => bind('rain', {0: fine[i], 1: cover})), soften: bind('soften', {1: cover, 2: shade}), sweep: bind('sweep', {1: cover})
  }
  const groups = {knots: Math.ceil(KNOTS / 64), fine: Math.ceil(FINE / 64), columns: 112 + 2 * 26, blocks: 2, silk: 26 * 150, plots: PLOTS / 64}
  // `side` is the copy of the drape that is on screen, `turn` the newest state of the knots.
  let turn = 0, side = 0
  const run = (pass, name, group, size) => {
    pass.setPipeline(pipelines[name]); pass.setBindGroup(0, group)
    if (typeof size === 'number') pass.dispatchWorkgroups(size); else pass.dispatchWorkgroupsIndirect(sizes, size.slot * 12)
  }
  const look = (pass, size = {}) => {
    run(pass, 'carry', bound.carry[side], size.fine ?? groups.fine)
    run(pass, 'enclose', bound.enclose[side], size.knots ?? groups.knots)
    run(pass, 'group', bound.group, size.blocks ?? groups.blocks)
    run(pass, 'meet', bound.meet[side], size.silk ?? groups.silk)
  }
  const some = {knots: {slot: 0}, fine: {slot: 1}, blocks: {slot: 3}, silk: {slot: 4}}
  // Shorten the last few steps until no silk thread comes too close to velvet.
  function clamp(pass) {
    run(pass, 'loosen', bound.loosen[turn], groups.knots)
    if (rounds > 0) {
      look(pass)
      for (let n = 1; n < rounds; n++) {
        run(pass, 'again', bound.again, 1)
        run(pass, 'tighten', bound.tighten[turn], some.knots)
        look(pass, some)
      }
      run(pass, 'last', bound.last, 1)
      run(pass, 'freeze', bound.freeze, some.knots)
      run(pass, 'carry', bound.carry[side], some.fine)
    } else {
      run(pass, 'carry', bound.carry[side], groups.fine)
    }
    run(pass, 'commit', bound.commit[turn], groups.knots)
    side ^= 1
  }
  function settle(pass) {
    run(pass, 'sweep', bound.sweep, groups.plots)
    run(pass, 'rain', bound.rain[side], groups.fine)
    run(pass, 'soften', bound.soften, groups.plots)
  }

  const encoder = device.createCommandEncoder(), pass = encoder.beginComputePass()
  run(pass, 'survey', bind('survey', {0: knots, 1: home}), groups.knots)
  run(pass, 'crease', bind('crease', {1: home, 4: folds, 6: knots}), groups.fine)
  for (const i of [1, 0]) run(pass, 'carry', bound.carry[i], groups.fine)
  clamp(pass)
  settle(pass)
  pass.end()
  device.queue.submit([encoder.finish()])

  let speed = 0, clock = phase, spare = 0, calm = SETTLE, due = 0
  const drift = [0, 0, 0]
  return {
    // Where the drape is now, as [gown, sash] for each of the two copies.
    moved: fine.map(buffer => [{buffer, offset: 0, size: GOWN}, {buffer, offset: GOWN, size: FINE * 16 - GOWN}]),
    shade, motion, knots, tally, grips, get turn() { return turn }, get side() { return side },
    get still() { return calm >= SETTLE && speed < 0.01 },
    // `target` is the mean wind in metres per second. A staged `blast` names its own gust and heading,
    // and divides the frame into whole substeps so that slow motion moves evenly.
    advance(dt, target, blast) {
      speed += (target - speed) * (1 - Math.exp(-2.5 * dt))
      calm = target > 0 ? 0 : calm + dt
      if (this.still || !dt) return
      let step = STEP, steps = 0, simDt = 0
      if (blast) {
        steps = Math.max(1, Math.ceil(dt / STEP - 1e-6))
        step = dt / steps
        spare = 0
        simDt = dt
      } else {
        spare += dt
        steps = Math.floor(spare / STEP + 1e-6)
        if (maxSubsteps > 0 && steps > maxSubsteps) steps = maxSubsteps
        spare -= steps * STEP
        if (maxSubsteps > 0 && spare > maxSubsteps * STEP) spare = maxSubsteps * STEP
        simDt = steps * STEP
      }
      due = steps
      if (!simDt) return
      clock += simDt
      const gust = blast?.gust ?? 1 + 0.38 * Math.sin(clock * 1.15) + 0.26 * Math.sin(clock * 2.63 + 1.3)
      const heading = blast?.heading ?? -0.30 + 0.34 * Math.sin(clock * 0.71 + 0.6) + 0.16 * Math.sin(clock * 1.93)
      const flow = [Math.cos(heading), Math.sin(heading), 0.16].map(v => v * speed * gust)
      flow.forEach((v, i) => { drift[i] += v * simDt })
      device.queue.writeBuffer(air, 0, new Float32Array([...drift, step, ...flow, speed]))
    },
    // `cast` refreshes the contact shade the cloth throws on its stone.
    encode(pass, cast = true) {
      if (due) run(pass, 'stir', bound.stir[turn], groups.knots)
      while (due > 0) {
        for (let n = Math.min(BOUT, due); n > 0; n--, due--, turn ^= 1) {
          run(pass, 'blow', bound.blow[turn], groups.knots)
          run(pass, 'reel', bound.reel[turn], groups.columns)
          run(pass, 'press', bound.press[turn], groups.knots)
        }
        clamp(pass)
      }
      if (cast) settle(pass)
    }
  }
}
