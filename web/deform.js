export function createDeformer(count, options = {}) {
  const {stiffness = 290, damping = 13, spread = 130, profile = [.48]} = options
  const offset = new Float32Array(count)
  const velocity = new Float32Array(count)
  let moving = false, held = false

  function reset() {
    offset.fill(0)
    velocity.fill(0)
    moving = held = false
  }

  function hold(index, value, coupling = 1) {
    if (!Number.isInteger(index) || index < 0 || index >= count) return
    reset()
    offset[index] = value
    // Distance from the contact point, in nodes. A stiff sheet spreads the load.
    for (let d = 1; d <= profile.length; d++) {
      const preload = profile[d - 1] * coupling * value
      if (index >= d) offset[index - d] = preload
      if (index + d < count) offset[index + d] = preload
    }
    moving = held = true
  }

  function release() {
    held = false
  }

  // Seconds. Limit catch-up after a stall and integrate at most 1/240 s per substep.
  function step(dt, coupling = 1) {
    if (!moving || held || !(dt > 0)) return moving
    dt = Math.min(dt, .05)
    const steps = Math.ceil(dt * 240)
    const h = dt / steps
    for (let s = 0; s < steps; s++) {
      // Free ends. Compute every velocity from the same positions.
      for (let i = 0; i < count; i++) {
        const x = offset[i]
        const laplace = (offset[i - 1] ?? x) + (offset[i + 1] ?? x) - 2 * x
        velocity[i] += h * (spread * coupling * laplace - stiffness * x - damping * velocity[i])
      }
      for (let i = 0; i < count; i++) offset[i] += h * velocity[i]
    }
    if (!offset.some((x, i) => Math.abs(x) > .00035 || Math.abs(velocity[i]) > .008)) reset()
    return moving
  }

  return {offset, velocity, hold, release, reset, step,
    get moving() { return moving },
    get held() { return held }}
}

// draw receives normalized screen coordinates from the top left and records synchronously.
export function createPicker(device, draw) {
  const ids = device.createTexture({size:[1, 1], format:'rgba8uint',
    usage:GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC})
  const color = ids.createView()
  const depth = device.createTexture({size:[1, 1], format:'depth24plus',
    usage:GPUTextureUsage.RENDER_ATTACHMENT}).createView()

  return async function pick(x, y) {
    // Each outstanding read needs its own mapping, even when picks overlap.
    const result = device.createBuffer({size:4, usage:GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST})
    try {
      const encoder = device.createCommandEncoder()
      const pass = encoder.beginRenderPass({
        colorAttachments:[{view:color, loadOp:'clear', storeOp:'store'}],
        depthStencilAttachment:{view:depth, depthLoadOp:'clear', depthClearValue:1, depthStoreOp:'discard'}
      })
      draw(pass, x, y)
      pass.end()
      encoder.copyTextureToBuffer({texture:ids}, {buffer:result}, [1, 1])
      device.queue.submit([encoder.finish()])
      await result.mapAsync(GPUMapMode.READ)
      return new Uint8Array(result.getMappedRange())[0] - 1
    } finally {
      result.destroy()
    }
  }
}
