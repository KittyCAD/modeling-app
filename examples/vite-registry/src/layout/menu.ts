import { buttonVariants } from '../ui/button.ts'

export function menuButton(label: string, run?: () => void) {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = buttonVariants({ variant: 'ghost' })
  button.textContent = label
  if (run) button.addEventListener('click', run)
  return button
}

export function createPopover() {
  const panel = document.createElement('div')
  panel.className = 'layout-menu'
  panel.setAttribute('popover', 'auto')

  return {
    panel,
    close() {
      if (panel.matches(':popover-open')) panel.hidePopover()
    },
    open(anchor: HTMLElement, point?: { x: number; y: number }) {
      if (panel.matches(':popover-open')) {
        panel.hidePopover()
        return
      }
      panel.showPopover()
      const box = anchor.getBoundingClientRect()
      const x = point?.x ?? box.right - panel.offsetWidth
      const y = point?.y ?? box.bottom + 4
      panel.style.left = `${Math.max(8, Math.min(x, innerWidth - panel.offsetWidth - 8))}px`
      panel.style.top = `${Math.max(8, Math.min(y, innerHeight - panel.offsetHeight - 8))}px`
      const focus = panel.querySelector<HTMLElement>('summary, button:not([disabled])') ?? panel
      focus.focus()
    },
  }
}

export function openAfterContextClick(
  event: MouseEvent,
  anchor: HTMLElement,
  open: (point?: { x: number; y: number }) => void,
) {
  event.preventDefault()
  const point = event.clientX || event.clientY ? { x: event.clientX, y: event.clientY } : undefined
  function afterRelease() {
    requestAnimationFrame(() => {
      if (anchor.isConnected) open(point)
    })
  }
  if (event.buttons === 0) {
    afterRelease()
    return
  }
  // Chromium can dispatch contextmenu during the press. The release then
  // light-dismisses an auto popover that opened before the pointer was up.
  const pending = new AbortController()
  const options = { capture: true, signal: pending.signal }
  window.addEventListener('pointerup', () => {
    pending.abort()
    afterRelease()
  }, options)
  window.addEventListener('pointercancel', () => pending.abort(), options)
  window.addEventListener('blur', () => pending.abort(), options)
}
