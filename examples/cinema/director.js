// Loaded only by the loopback capture server before the scene module.
(() => {
  const {shot, frames, seed} = JSON.parse(document.currentScript.dataset.rig)
  let state = seed, id = 0, frame = 0
  Math.random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296
  const media = window.matchMedia.bind(window), schedule = window.requestAnimationFrame.bind(window), queue = new Map()
  window.matchMedia = q => media(q.includes('prefers-reduced-motion') ? 'not all' : q)
  window.requestAnimationFrame = fn => (queue.set(++id, fn), id)
  window.cancelAnimationFrame = key => queue.delete(key)
  const $ = s => document.querySelector(s)
  const ready = {
    'pillars-evolution': () => window.pillarsFrame,
    'breaking-surf': () => window.surfFrame,
    cascade: () => window.scene, 'dune-collapse': () => window.duneFrame,
    'spectral-glass': () => window.scene,
    'forest-trail': () => window.forestFrame, 'kerr-aurora': () => window.kerrAuroraFrame, 'low-orbit': () => window.lowOrbitFrame,
    maverick: () => window.ready, 'maverick-rear': () => window.ready,
    origami: () => $('input')?.oninput && queue.size, pool: () => [...queue.values()].some(fn => fn.name === 'run'),
    'rainforest-ravine': () => window.rainforestFrame,
    relief: () => $('#size')?.textContent, 'sdf-singularity': () => window.race,
    'slop-city': () => window.drive, collapse: () => window.drive, swing: () => window.drive, wingsuit: () => window.drive, 'wingsuit-collapse': () => window.drive,
    statue: () => window.__ready, 'the-relay': () => window.__RELAY_CONTROL__,
    tide: () => $('button')?.onclick && queue.size, asphalt: () => $('#replay')?.onclick && queue.size,
    'velvet-silk': () => window.velvet && $('output').hidden, 'wet-dog': () => window.dogFrame,
    'wormhole-tokyo': () => window.pose,
  }
  const waitForScene = () => ready[shot]() ? schedule(draw) : setTimeout(waitForScene, 20)
  addEventListener('DOMContentLoaded', waitForScene)
  async function draw(now) {
    const t = frame / 60, u = frame / (frames - 1), ease = .5 - .5 * Math.cos(Math.PI * u), canvas = $('canvas')
    switch (shot) {
      case 'asphalt': if (!frame) { $('#dolly').checked = true; $('#replay').click() } break
      case 'pillars-evolution': pillarsFrame(t); break
      case 'breaking-surf': surfFrame(t); break
      case 'cascade': scene.draw(t); break
      case 'dune-collapse': duneFrame(t); break
      case 'kerr-aurora': kerrAuroraFrame(t); break
      case 'low-orbit': lowOrbitFrame(t); break
      case 'rainforest-ravine': rainforestFrame(t); break
      case 'wet-dog': dogFrame(t); break
      case 'spectral-glass': canvas.onpointermove({clientY: innerHeight * (.5 + .18 * Math.sin(t))}); scene.draw(t); break
      case 'forest-trail': forestFrame(t); break
      case 'maverick': case 'maverick-rear':
        if (shot === 'maverick-rear') window.view = {azimuth: .45 - .93 * ease, elevation: .17, distance: 38, aim: -7, fov: 43}
        await advance(frame ? 1 : 0); break
      case 'origami': $('input').value = Math.round(1000 * ease); $('input').dispatchEvent(new Event('input')); break
      case 'statue':
        if (!frame) { __lab.setCanvasSize(1920,1080); canvas.onpointerdown({pointerId: 1, clientX: 0, clientY: 0}) }
        __lab.setState({az: 25 + 95 * ease}); canvas.onpointermove({pointerId: 1, clientX: 130 * ease, clientY: 0}); break
      case 'relief':
        $('#angle').value = -130 + 260 * ease; $('#elevation').value = 18 + 32 * Math.sin(Math.PI * u)
        $('.controls').dispatchEvent(new Event('input')); break
      case 'slop-city': case 'collapse': case 'swing': case 'wingsuit': case 'wingsuit-collapse':
        if (frame && (drive.state.swing || frame % 2 === 0)) drive.state.step(); drive.show(); break
      case 'sdf-singularity':
        if (frame === 50 || frame === 158) window.dispatchEvent(new KeyboardEvent(frame === 50 ? 'keydown' : 'keyup', {code:'Space', key:' '}))
        if (frame) race.advance(1/60); race.render(); break
      case 'the-relay': __RELAY_CONTROL__.stepShowcase(t * 24); break
      case 'velvet-silk': await velvet.step(1/60); break
      case 'wormhole-tokyo': pose(0,t,.45*Math.sin(Math.PI*u),-5+4*ease,.22*(ease-.5)); break
      case 'pool': case 'tide': {
        if (!frame && shot === 'tide' && $('button').textContent === 'Resume') $('button').click()
        if (frame < 20 || frame > 215) break
        const v = (frame - 20) / 195, type = frame === 20 ? 'pointerdown' : frame === 215 ? 'pointerup' : 'pointermove'
        canvas.dispatchEvent(new PointerEvent(type, {pointerId:8, isPrimary:true, button:0, buttons:type==='pointerup'?0:1,
          clientX:innerWidth*(.17+.66*v), clientY:innerHeight*((shot === 'pool' ? .5 : .74)-.08*Math.sin(v*2*Math.PI))}))
        if (type === 'pointerup' && shot === 'pool') canvas.dispatchEvent(new PointerEvent('lostpointercapture', {pointerId:8}))
        break
      }
      default: throw Error('No director for '+shot)
    }
    for (const key of [...queue.keys()]) { const fn = queue.get(key); queue.delete(key); if (fn) await fn(now) }
    frame++; schedule(draw)
  }
  if (['tide','pool','statue'].includes(shot))
    HTMLCanvasElement.prototype.setPointerCapture = HTMLCanvasElement.prototype.releasePointerCapture = () => {}
})()
