import type html2canvas from 'html2canvas-pro'
import rendererUrl from 'html2canvas-pro?url'
import { imagePoint, region } from '@src/lib/capture/geometry'

/** Capture the app window only. No screen-sharing permission or other windows. */
export async function snapshot() {
  const palette = document.querySelector<HTMLElement>('[data-capture-exclude]')
  const previous = palette?.style.opacity
  if (palette) palette.style.opacity = '0'
  try {
    // Allow the attachment menu to close and the compositor to paint.
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve))
    )
    const bounds = { x: 0, y: 0, width: innerWidth, height: innerHeight }
    const areas = Array.from(
      document.querySelectorAll<HTMLElement>(
        'section[data-area-instance][aria-label]'
      ),
      (node) => ({
        label: node.getAttribute('aria-label') || 'Area',
        bounds: node.getBoundingClientRect(),
      })
    )
    const image = await captureWindow()
    return {
      image,
      areas: areas
        .map(({ label, bounds: rect }) => ({
          label,
          box: region(
            imagePoint(rect, bounds, image),
            imagePoint({ x: rect.right, y: rect.bottom }, bounds, image)
          ),
        }))
        .filter(({ box }) => box.width && box.height),
    }
  } finally {
    if (palette) palette.style.opacity = previous ?? ''
  }
}

async function captureWindow() {
  if (window.electron?.captureAppWindow) {
    const image = new Image()
    image.src = await window.electron.captureAppWindow()
    await image.decode()
    return image
  }
  // Load the standalone ESM file intact. Production minification otherwise
  // shadows isDebugging with the local clone variable in createElementClone.
  const { default: render }: { default: typeof html2canvas } = await import(
    /* @vite-ignore */ rendererUrl
  )
  return render(document.documentElement, {
    x: window.scrollX,
    y: window.scrollY,
    width: innerWidth,
    height: innerHeight,
    scale: Math.min(2, devicePixelRatio),
    useCORS: true,
    logging: false,
    onclone: (clone) => {
      clone.documentElement.setAttribute('data-capture-clone', '')
    },
    ignoreElements: (node) =>
      node.hasAttribute('data-capture-exclude') ||
      node.matches('input[type=password],iframe'),
  })
}
