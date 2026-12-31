// Run from the checkout immediately after a relief bake or verify.
import {execFileSync} from 'node:child_process'
import {existsSync, readFileSync, writeFileSync, statSync} from 'node:fs'
import {crc32} from 'node:zlib'

const dir = 'dist/relief'
const model = JSON.parse(readFileSync(dir+'/vengeance.json'))
const cert = JSON.parse(readFileSync(dir+'/certificate.json'))
const teacher = readFileSync('teachers/relief.blood')
const prediction = readFileSync('.scratch/struct.rgba')
const labels = readFileSync(`.vengeance/${model.teacher_crc32}.holdout`)
const {samples} = cert
if (crc32(teacher) !== model.teacher_crc32 || model.teacher_crc32 !== cert.teacher_crc32 ||
    model.crc32 !== cert.weights_crc32 || prediction.length !== samples * 16 ||
    labels.length !== prediction.length || crc32(prediction) !== cert.native_crc32 ||
    !cert.browser?.identical) {
  throw Error('Re-bake teachers/relief.blood and run prepare immediately after Chrome replay')
}

// Compare unit normals, before texture filtering or lighting.
const errors = []
let height = 0, roughness = 0
for (let i = 0; i < prediction.length; i += 16) {
  const slope = row => [0,4].map(offset => 4 * row.readFloatLE(i + offset) - 2)
  const [x,y] = slope(prediction), [u,v] = slope(labels)
  const cosine = (x*u + y*v + 1) / (Math.hypot(x,y,1) * Math.hypot(u,v,1))
  errors.push(Math.acos(Math.min(1, cosine)) * 180 / Math.PI)
  height += Math.abs(prediction.readFloatLE(i+8) - labels.readFloatLE(i+8))
  roughness += Math.abs(prediction.readFloatLE(i+12) - labels.readFloatLE(i+12))
}
errors.sort((a,b) => a-b)

// Sample the very same function at texel centers. No second implementation
// of the teacher to keep in sync. Only run local source you trust.
const size = 256
writeFileSync('.scratch/relief-tile.blood', `${teacher}

pub fn main() fails { std.sys.IoError } {
    provide { std.sys.Host } {
        let out = std.bytes.Bytes.new()
        for j in 0..${size} {
            for i in 0..${size} {
                let p = teacher(Patch { uv:[(i.to_f32()+0.5)/${size}.0,(j.to_f32()+0.5)/${size}.0] })
                for x in [p.tilt[0],p.tilt[1],p.height,p.roughness] {
                    out.push_u32_le(x.to_bits())
                }
            }
        }
        std.sys.Fs.write("${dir}/reference.bin",std.bytes.Bytes.into_vec(move out))?
    }
}
`)
const pinned = process.env.HOME+'/.blood/toolchains/v0.0.28/blood'
const compiler = process.env.BLOOD || (existsSync(pinned) ? pinned : 'blood')
execFileSync(compiler, ['run','.scratch/relief-tile.blood'], {stdio:'inherit'})

const files = ['vengeance.json','runtime.wasm','weights.int8.bin','shader.wgsl','tally.wgsl']
const metrics = {
  weightsCRC: model.crc32, teacherCRC: model.teacher_crc32, size, samples,
  normalMeanDeg: errors.reduce((a,b) => a+b) / samples,
  normalP95Deg: errors[Math.ceil(samples * 0.95)-1], normalMaxDeg: errors.at(-1),
  heightMAE: height / samples, roughnessMAE: roughness / samples,
  packedBytes: statSync(dir+'/weights.int8.bin').size,
  webBundleBytes: files.reduce((n,file) => n + statSync(dir+'/'+file).size,0),
  referenceBytes: statSync(dir+'/reference.bin').size
}
writeFileSync(dir+'/metrics.json', JSON.stringify(metrics, null, 2)+'\n')
console.log(metrics)
