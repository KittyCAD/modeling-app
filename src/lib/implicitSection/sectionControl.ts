import { Vector4 } from 'three'
import { renderGroup, uniform } from 'three/tsl'

const defaultOffset = 6.35

export function createSectionControl(
  container: HTMLElement,
  onChange: (visibilityChanged: boolean) => void
) {
  const state = { enabled: false, offset: defaultOffset, flipped: false }
  const plane = uniform(new Vector4()).setGroup(renderGroup)
  const panel = document.createElement('fieldset')
  panel.className =
    'pointer-events-auto absolute bottom-20 left-4 z-10 max-w-[calc(100%-2rem)] rounded border b-4 bg-2 px-2.5 py-1.5 text-xs text-1'
  panel.setAttribute('aria-label', 'Section view')
  panel.hidden = true

  const toggle = document.createElement('input')
  toggle.type = 'checkbox'
  const label = document.createElement('label')
  label.className = 'flex items-center gap-1.5 whitespace-nowrap'
  label.append(toggle, 'Section view')

  const slider = document.createElement('input')
  slider.type = 'range'
  slider.step = '0.05'
  slider.setAttribute('aria-label', 'Section height (mm)')
  const height = document.createElement('output')
  height.className = 'min-w-[5.5rem] whitespace-nowrap text-right tabular-nums'

  const flip = document.createElement('button')
  flip.type = 'button'
  flip.textContent = 'Flip'
  const reset = document.createElement('button')
  reset.type = 'button'
  reset.textContent = 'Reset'
  for (const button of [flip, reset]) {
    button.className = 'rounded px-1.5 py-1 hover:bg-3 disabled:opacity-50'
  }

  const refresh = () => {
    toggle.checked = state.enabled
    slider.valueAsNumber = state.offset
    slider.disabled = flip.disabled = !state.enabled
    flip.setAttribute('aria-pressed', String(state.flipped))
    height.value = `Z ${state.offset.toFixed(2)} mm`
    const sign = state.enabled ? (state.flipped ? -1 : 1) : 0
    // KCL Z-up millimetres map to Three.js Y-up metres.
    plane.value.set(0, sign, 0, (sign * state.offset) / 1000)
  }

  toggle.addEventListener('change', () => {
    state.enabled = toggle.checked
    refresh()
    onChange(true)
  })
  slider.addEventListener('input', () => {
    state.offset = slider.valueAsNumber
    refresh()
    onChange(false)
  })
  flip.addEventListener('click', () => {
    state.flipped = !state.flipped
    refresh()
    onChange(false)
  })
  reset.addEventListener('click', () => {
    const visibilityChanged = state.enabled
    state.enabled = false
    state.offset = defaultOffset
    state.flipped = false
    refresh()
    onChange(visibilityChanged)
  })
  const row = document.createElement('div')
  row.className = 'flex flex-wrap items-center gap-2'
  row.append(label, slider, height, flip, reset)
  panel.append(row)
  // Keep slider gestures and wheel events out of the viewport camera controls.
  for (const type of ['pointerdown', 'pointerup', 'click', 'wheel']) {
    panel.addEventListener(type, (event) => event.stopPropagation())
  }
  container.append(panel)
  refresh()
  return {
    plane,
    get enabled() {
      return state.enabled
    },
    show(lowMm: number, highMm: number) {
      slider.min = String(
        Math.floor(Math.min(lowMm - 2, state.offset, defaultOffset))
      )
      slider.max = String(
        Math.ceil(Math.max(highMm + 2, state.offset, defaultOffset))
      )
      panel.hidden = false
      refresh()
    },
    hide() {
      panel.hidden = true
    },
    dispose: () => panel.remove(),
  }
}
