import { sector, worlds } from './track.js'

const length = sector * worlds.length
const stride = 3
const seconds = (t) => t.toFixed(2) + 's'
const lap = document.querySelector('#lap')
const best = document.querySelector('#best')
const split = document.querySelector('#split')

export function trial(state, persist) {
  const key = 'singularity:v3:' + state.seed
  let record, start = 0, cursor = 2
  let samples = [0, 0], splits = []
  try {
    const saved = persist && JSON.parse(localStorage.getItem(key))
    if (saved?.samples?.length === (length / stride + 1) * 2 &&
        saved.splits?.length === worlds.length && saved.samples.every(Number.isFinite) &&
        saved.splits.every(Number.isFinite) && saved.time === saved.splits.at(-1) &&
        saved.time === saved.samples.at(-2) && saved.time > 0) record = saved
  } catch { /* Private browsing or invalid data. Keep racing in memory. */ }
  const showBest = () => best.textContent = record ? 'Best ' + seconds(record.time) : ''
  showBest()
  split.textContent = ''
  lap.textContent = 'Lap 1/3 · 0.00s'

  return (previous, lane, dt) => {
    const distance = state.travel - previous
    if (distance <= 0) return false
    const base = previous - previous % length
    const fraction = (position) => (base + position - previous) / distance
    const timeAt = (position) => state.time - dt * (1 - fraction(position))
    const laneAt = (position) => lane + fraction(position) * (state.lane - lane)
    // Interpolate exact spatial samples, including the final gate between frames.
    let next = samples.length / 2 * stride
    while (next <= length && next <= state.travel - base) {
      samples.push(timeAt(next) - start, laneAt(next))
      next += stride
    }
    const gate = (splits.length + 1) * sector
    const crossed = state.travel - base >= gate
    if (crossed) {
      const time = timeAt(gate) - start
      const duration = time - (splits.at(-1) || 0)
      const i = splits.length
      let result = seconds(duration)
      if (record) {
        const diff = duration - (record.splits[i] - (record.splits[i - 1] || 0))
        result = (diff >= 0 ? '+' : '') + seconds(diff)
      }
      split.textContent = 'S' + (i + 1) + '  ' + result
      splits.push(time)
      if (gate === length) {
        if (!record || time < record.time) {
          record = { time, splits, samples }
          try { if (persist) localStorage.setItem(key, JSON.stringify(record)) }
          catch { /* Storage full or blocked. Retain the session best. */ }
          showBest()
        }
        if (base + length >= 3 * length) {
          state.finished = true
          state.time = start + time
          state.travel = 3 * length
          lap.textContent = 'Lap 3/3 · ' + seconds(time)
          return true
        }
        start += time
        splits = []
        samples = [0, laneAt(length)]
        if (state.travel % length >= stride) samples.push(timeAt(length + stride) - start, laneAt(length + stride))
        cursor = 2
      }
    }
    const elapsed = state.time - start
    lap.textContent = 'Lap ' + (1 + Math.floor(state.travel / length)) + '/3 · ' + seconds(elapsed)
    state.ghost = null
    if (record && elapsed < record.time) {
      const path = record.samples
      while (cursor < path.length - 2 && path[cursor] < elapsed) cursor += 2
      const f = (elapsed - path[cursor - 2]) / (path[cursor] - path[cursor - 2])
      const z = (cursor / 2 - 1 + f) * stride
      const x = path[cursor - 1] * (1 - f) + path[cursor + 1] * f
      state.ghost = [z - state.travel % length, x]
    }
    return crossed
  }
}
