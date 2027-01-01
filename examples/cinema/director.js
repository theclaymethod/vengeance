// Loaded only by the loopback capture server, before the scene module.
// Pulse owns presentation and the clock. Hold scene callbacks until assets
// are ready, then run input, simulation and rendering in that order.
(() => {
  const {shot, frames, seed} = JSON.parse(document.currentScript.dataset.rig)
  let state = seed
  Math.random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296
  const media = window.matchMedia.bind(window)
  window.matchMedia = q => media(q.includes('prefers-reduced-motion') ? 'not all' : q)
  const schedule = window.requestAnimationFrame.bind(window)
  const queue = new Map()
  let id = 0
  window.requestAnimationFrame = fn => { queue.set(++id, fn); return id }
  window.cancelAnimationFrame = key => queue.delete(key)
  const $ = s => document.querySelector(s)
  const ready = {
    cascade: () => window.scene,
    destruction: () => window.kaiju,
    'forest-trail': () => window.forestFrame,
    maverick: () => window.ready,
    'maverick-rear': () => window.ready,
    origami: () => $('input')?.oninput && queue.size,
    pool: () => [...queue.values()].some(fn => fn.name === 'run'),
    relief: () => $('#size')?.textContent,
    'sdf-singularity': () => window.race,
    'slop-city': () => window.drive,
    swing: () => window.drive,
    'spectral-glass': () => window.scene,
    statue: () => window.__ready,
    'the-relay': () => window.__RELAY_CONTROL__,
    tide: () => $('button')?.onclick && queue.size,
    asphalt: () => $('#replay')?.onclick && queue.size,
    'velvet-silk': () => window.velvet && $('output').hidden,
    'wormhole-tokyo': () => window.pose,
  }
  function waitForScene() {
    if (ready[shot]()) schedule(draw)
    else setTimeout(waitForScene, 20)
  }
  addEventListener('DOMContentLoaded', waitForScene)
  let frame = 0
  async function draw(now) {
    const t = frame / 60, u = frame / (frames - 1), ease = .5 - .5 * Math.cos(Math.PI * u)
    const canvas = $('canvas')
    switch (shot) {
      case 'asphalt':
        if (!frame) { $('#dolly').checked = true; $('#replay').click() }
        break
      case 'cascade': scene.draw(t); break
      case 'spectral-glass':
        canvas.onpointermove({clientY: innerHeight * (.5 + .18 * Math.sin(t))})
        scene.draw(t)
        break
      case 'forest-trail': forestFrame(t); break
      case 'maverick': case 'maverick-rear':
        if (shot === 'maverick-rear') window.view = {azimuth: .45 - .93 * ease, elevation: .17, distance: 38, aim: -7, fov: 43}
        await advance(frame ? 1 : 0)
        break
      case 'destruction':
        kaiju.camera.orbit = .82 - .96 * ease
        if (frame === 65) kaiju.begin('swipe')
        if (frame === 142) kaiju.begin('stomp')
        if (frame === 235) kaiju.begin('tail')
        kaiju.advance(1/60, {move: 1, turn: .12 * Math.sin(t)})
        break
      case 'origami':
        $('input').value = Math.round(1000 * ease)
        $('input').dispatchEvent(new Event('input'))
        break
      case 'statue':
        if (!frame) {
          __lab.setCanvasSize(1920,1080)
          canvas.onpointerdown({pointerId: 1, clientX: 0, clientY: 0})
        }
        __lab.setState({az: 25 + 95 * ease})
        canvas.onpointermove({pointerId: 1, clientX: 130 * ease, clientY: 0})
        break
      case 'relief':
        $('#angle').value = -130 + 260 * ease
        $('#elevation').value = 18 + 32 * Math.sin(Math.PI * u)
        $('.controls').dispatchEvent(new Event('input'))
        break
      case 'slop-city': case 'swing':
        if (frame && (drive.state.swing || frame % 2 === 0)) drive.state.step()
        drive.show()
        break
      case 'sdf-singularity':
        if (frame === 50 || frame === 158)
          window.dispatchEvent(new KeyboardEvent(frame === 50 ? 'keydown' : 'keyup', {code:'Space', key:' '}))
        if (frame) race.advance(1/60)
        race.render()
        break
      case 'the-relay': __RELAY_CONTROL__.stepShowcase(t * 24); break
      case 'velvet-silk': await velvet.step(1/60); break
      case 'wormhole-tokyo': pose(0,t,.45*Math.sin(Math.PI*u),-5+4*ease,.22*(ease-.5)); break
      case 'pool': case 'tide': {
        if (!frame && shot === 'tide' && $('button').textContent === 'Resume') $('button').click()
        if (frame < 20 || frame > 215) break
        const v = (frame - 20) / 195
        const type = frame === 20 ? 'pointerdown' : frame === 215 ? 'pointerup' : 'pointermove'
        canvas.dispatchEvent(new PointerEvent(type, {pointerId:8, isPrimary:true, button:0, buttons:type==='pointerup'?0:1,
          clientX:innerWidth*(.17+.66*v), clientY:innerHeight*((shot === 'pool' ? .5 : .74)-.08*Math.sin(v*2*Math.PI))}))
        if (type === 'pointerup' && shot === 'pool') canvas.dispatchEvent(new PointerEvent('lostpointercapture', {pointerId:8}))
        break
      }
      default: throw Error('No director for '+shot)
    }
    for (const key of [...queue.keys()]) {
      const fn = queue.get(key)
      queue.delete(key)
      if (fn) await fn(now)
    }
    frame++
    schedule(draw)
  }
  // Synthetic camera gestures have no OS pointer to capture.
  if (['tide','pool','statue'].includes(shot)) {
    HTMLCanvasElement.prototype.setPointerCapture = () => {}
    HTMLCanvasElement.prototype.releasePointerCapture = () => {}
  }
})()
