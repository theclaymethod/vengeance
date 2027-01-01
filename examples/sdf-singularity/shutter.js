// A missing angle preserves the original speed-based effect, distinct from 0°.
const panel = document.querySelector('#exposure')
const params = new URLSearchParams(location.search)
const clamp = (value, max) => Math.max(0, Math.min(max, value))
function read(name, max, fallback) {
  const value = params.get(name)?.trim()
  return value && Number.isFinite(+value) ? clamp(+value, max) : fallback
}

window.shutterAngle = read('shutter', 360, undefined)
window.bloomIntensity = read('bloom', 2, 1)

// Embeds can supply their own HUD while using the same camera parameters.
if (panel) {
  const button = document.querySelector('#shutter')
  const preset = document.querySelector('#shutterPreset')
  const slider = document.querySelector('#shutterSlider')
  const degrees = document.querySelector('#shutterDegrees')
  const bloom = document.querySelector('#bloom')
  const bloomValue = document.querySelector('#bloomValue')
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')

  function display(editingDegrees = false) {
    const angle = window.shutterAngle
    button.textContent = reduced.matches ? 'Blur off' : angle == null ? 'Shutter' : `Shutter ${Math.round(angle)}°`
    panel.querySelector('p').hidden = !reduced.matches
    for (const input of [preset, slider, degrees]) input.disabled = reduced.matches
    preset.value = angle == null ? '' : String(angle)
    if (preset.selectedIndex < 0) preset.value = 'custom'
    slider.value = angle ?? 180
    slider.setAttribute('aria-valuetext', angle == null ? 'Original' : `${angle} degrees`)
    if (!editingDegrees) degrees.value = angle ?? ''
    bloom.value = window.bloomIntensity * 100
    bloomValue.value = bloom.value + '%'
    bloom.setAttribute('aria-valuetext', bloomValue.value)
  }

  // Update the picture during a drag and share the setting on commit.
  function share() {
    const url = new URL(location.href)
    if (window.shutterAngle == null) url.searchParams.delete('shutter')
    else url.searchParams.set('shutter', window.shutterAngle)
    if (window.bloomIntensity === 1) url.searchParams.delete('bloom')
    else url.searchParams.set('bloom', window.bloomIntensity)
    history.replaceState(history.state, '', url)
  }

  display()
  reduced.addEventListener('change', () => display())
  preset.onchange = () => {
    if (preset.value === 'custom') {
      degrees.focus()
      degrees.select()
      return
    }
    window.shutterAngle = preset.value === '' ? undefined : +preset.value
    display()
    share()
  }
  slider.oninput = () => {
    window.shutterAngle = slider.valueAsNumber
    display()
  }
  degrees.oninput = () => {
    if (!Number.isFinite(degrees.valueAsNumber)) return
    window.shutterAngle = clamp(degrees.valueAsNumber, 360)
    display(true)
  }
  degrees.onblur = () => { degrees.value = window.shutterAngle ?? '' }
  bloom.oninput = () => {
    window.bloomIntensity = bloom.valueAsNumber / 100
    display()
  }
  slider.onchange = degrees.onchange = bloom.onchange = share
  panel.onkeydown = e => e.stopPropagation()
  panel.ontoggle = event => {
    if (event.newState !== 'closed') return
    const active = document.activeElement
    if (active === button || panel.contains(active) || active === document.body)
      document.querySelector('canvas').focus({ preventScroll: true })
  }
}
