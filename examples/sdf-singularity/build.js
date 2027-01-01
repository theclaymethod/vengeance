// Bundle the release without the fitting or benchmark entry points.
import { shaders } from './renderer.js'
import { mkdir, copyFile } from 'node:fs/promises'

await mkdir('dist', { recursive: true })
const { success, logs } = await Bun.build({
  entrypoints: ['race.js', 'style.css'],
  outdir: 'dist',
  target: 'browser',
  minify: true,
  define: { PACKED: 'true' },
})
if (!success) throw new AggregateError(logs, 'Release build failed')

const parts = await Promise.all(shaders.map(name => Bun.file(name + '.wgsl').text()))
const scene = parts.join('\n')
  .replace(/\/\/[^\n]*/g, '')
  .replace(/\s+/g, ' ')
  .replace(/\s*([;,{}()=+*])\s*/g, '$1')
// Shorten declared identifiers consistently across the concatenated modules.
// Preserve entry points, builtins shadowed by locals and vector swizzles.
const keep = new Set(['trace', 'light', 'shade', 'finish'])
const names = new Map()
const words = new Set(scene.match(/\w+/g))
let i = 0
for (const [, word] of scene.matchAll(/\b(?:let|var|fn|const|struct|var<[^>]+>)\s+(\w{3,})/g)) {
  if (keep.has(word) || names.has(word) || /^(?:[xyzw]+|[rgba]+)$/.test(word)) continue
  let id
  do {
    id = String.fromCharCode(65 + i % 26) + (i < 26 ? '' : Math.floor(i / 26))
    i++
  } while (words.has(id))
  names.set(word, id)
}
await Bun.write('dist/scene.wgsl', scene.replace(/\b\w+\b/g, word => names.get(word) ?? word))
const html = await Bun.file('index.html').text()
await Bun.write('dist/index.html', html.replace(/\s*\n\s*/g, ''))
await copyFile('lighting.bin', 'dist/lighting.bin')
