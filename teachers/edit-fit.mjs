// One material edit per invocation. Keep both the source and fit of every revision.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'

const usage = `node teachers/edit-fit.mjs --out DIR [--from teacher.wgsl] [--set wetness=0.9]
  --from defaults to teachers/wet-clay.wgsl. Pass a previous DIR/teacher.wgsl to continue.
  --set changes one scalar function of p returning a literal in [0,1].
  --budget 1024..8192 (default 2088), --trials 2..64 (default 4), --max-seconds 5..300 (default 15).`
const { values: args } = parseArgs({ options: {
  from: { type: 'string', default: 'teachers/wet-clay.wgsl' }, out: { type: 'string' },
  set: { type: 'string' }, help: { type: 'boolean' }, budget: { type: 'string', default: '2088' },
  trials: { type: 'string', default: '4' }, 'max-seconds': { type: 'string', default: '15' }
}})
if (args.help) { console.log(usage); process.exit(0) }
if (!args.out) throw Error(usage)
for (const [key, min, max] of [['budget',1024,8192],['trials',2,64],['max-seconds',5,300]]) {
  if (!/^\d+$/.test(args[key]) || +args[key] < min || +args[key] > max) throw Error(usage)
}
let source = readFileSync(args.from, 'utf8')
if (args.set !== undefined) {
  const edit = /^([a-zA-Z_]\w*)=(0(?:\.\d+)?|1(?:\.0+)?)$/.exec(args.set)
  if (!edit) throw Error(usage)
  const [, key, value] = edit
  const scalar = new RegExp(`(fn ${key}\\(p:vec4f\\)->f32\\s*\\{\\s*return\\s+)(\\d+\\.\\d+)(;\\s*\\})`, 'g')
  const matches = [...source.matchAll(scalar)]
  if (matches.length !== 1) throw Error(`Expected one editable fn ${key}(p:vec4f)->f32 returning a decimal literal`)
  if (+matches[0][2] === +value) throw Error('Choose a different value for this revision')
  source = source.replace(scalar, (_, start, old, end) => start + (value.includes('.') ? value : value+'.0') + end)
}
const dir = resolve(args.out)
mkdirSync(resolve(dir, '..'), { recursive: true })
mkdirSync(dir)
const teacher = join(dir, 'teacher.wgsl')
writeFileSync(teacher, source)
writeFileSync(join(dir, 'edit.json'), JSON.stringify(args, null, 2)+'\n')
const run = spawnSync('./relic', ['autoresearch', '--target', 'material', '--teacher', teacher,
  '--budget', args.budget, '--trials', args.trials, '--max-seconds', args['max-seconds'], '--out', dir],
  { stdio: 'inherit' })
if (run.error) throw run.error
process.exitCode = run.status ?? 1
