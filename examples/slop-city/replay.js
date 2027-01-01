// Queue-complete wall time includes CPU work, submission and any queue stalls.
// Use the same frame indices for every variant. Keep readback outside this loop.
export async function measureFrames(draw, {warmup = 12, frames = 72, hz = 60} = {}) {
  if (!Number.isSafeInteger(warmup) || warmup < 0 || !Number.isSafeInteger(frames) ||
      frames < 1 || !Number.isSafeInteger(warmup + frames) || !Number.isFinite(hz) || hz <= 0)
    throw RangeError('Use nonnegative warmup, positive integer frames and positive Hz')
  const samples = []
  for (let i = 0; i < warmup + frames; i++) {
    const start = performance.now()
    await draw(i)
    if (i >= warmup) samples.push(performance.now() - start)
  }
  const sorted = samples.toSorted((a,b) => a-b)
  const worst = sorted[frames-1]
  return {
    median_ms: (sorted[Math.floor((frames-1)/2)] + sorted[Math.floor(frames/2)]) / 2,
    p95_ms: sorted[Math.ceil(.95*frames)-1],
    worst_ms: worst, worst_frame: warmup + samples.indexOf(worst),
    over_budget: samples.filter(t => t > 1000/hz).length,
    hz, warmup, samples_ms: samples
  }
}

export async function replayDrive(options) {
  const drive = window.drive
  if (!drive) throw Error('Open Slop City with ?measure and wait for the scene to load')
  const canvas = document.querySelector('canvas')
  const {width,height} = canvas
  const {weather,swing} = drive.state
  drive.reset(weather, true, !!swing)
  const state = drive.state
  const route = state.swing
  await drive.done()
  function checkRoute() {
    if (state !== drive.state || state.swing !== route || !state.auto || route?.auto === false || document.hidden)
      throw Error('Replay interrupted. Keep the tab visible and the route on autopilot.')
    if (canvas.width !== width || canvas.height !== height)
      throw Error('Resolution changed during replay')
  }
  const timing = await measureFrames(async () => {
    if (state.finished) throw Error('Replay exceeds the route length')
    checkRoute()
    state.step()
    if (route) state.step()
    drive.show()
    await drive.done()
    checkRoute()
  }, options)
  return {width,height,weather,swing:!!swing,ticks:state.tick,...timing}
}
