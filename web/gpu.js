import {loadRelic, openDevice} from './relic.js'

export function configureCanvas(canvas, device, format) {
  const context = canvas.getContext('webgpu')
  if (!context) throw Error('WebGPU required')
  context.configure({device, format})
  return context
}

export async function openCanvas(canvas, fail, options) {
  const device = await openDevice(options)
  device.onuncapturederror = e => fail(e.error)
  device.lost.then(() => fail(Error('WebGPU device lost. Reload to resume.')))
  const format = navigator.gpu.getPreferredCanvasFormat()
  return {device, format, context: configureCanvas(canvas, device, format)}
}

export async function shaderSource(url) {
  const response = await fetch(url)
  if (!response.ok) throw Error('Missing shader ' + url)
  return response.text()
}

export async function loadShader(device, url, prefix = '') {
  const module = device.createShaderModule({code: prefix + await shaderSource(url), label: String(url)})
  const errors = (await module.getCompilationInfo()).messages.filter(m => m.type === 'error')
  if (errors.length) throw Error(errors.map(m => url + ':' + m.lineNum + ' ' + m.message).join('\n'))
  return module
}

// Accept sparse binding numbers or a list in binding order.
export function bindGroup(device, pipeline, resources, start = 0) {
  const entries = []
  for (const [key, value] of Object.entries(resources)) {
    if (value == null) continue
    entries.push({binding: start + Number(key), resource: value instanceof GPUBuffer ? {buffer: value} : value})
  }
  return device.createBindGroup({layout: pipeline.getBindGroupLayout(0), entries})
}

export async function loadScene(device, manifest, shader) {
  const net = await loadRelic(manifest, device)
  if (!net.tally || !net.code.startsWith(net.tally)) throw Error('Mismatched shader for ' + manifest)
  const module = await loadShader(device, shader, net.tally + '\n')
  const bind = (pipeline, resources) => bindGroup(device, pipeline, resources)
  const compute = entryPoint => device.createComputePipelineAsync({layout:'auto', compute:{module, entryPoint}})
  return {net, module, bind, compute}
}
