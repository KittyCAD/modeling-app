import type { LocalRenderer } from '@src/clientSideScene/localRenderer/LocalRenderer'
import { StudioScene } from '@src/lib/studio/scene'
import styles from './studio.module.css'

const LONG_EDGE = 3840
const NOT_READY = 'Wait for a model to load before using Studio.'
export type StudioRenderer = Pick<
  LocalRenderer,
  'getStudioView' | 'setStudioScene' | 'readFrame'
>

function encodePng(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((blob) => {
      if (blob) resolve(blob)
      else reject(new Error('Failed to encode the Studio render.'))
    }, 'image/png')
  )
}

export class Studio {
  private readonly active = new Map<StudioRenderer, StudioScene>()

  toggle(renderer: StudioRenderer) {
    if (this.active.has(renderer)) {
      renderer.setStudioScene(null)
      return
    }
    const view = renderer.getStudioView()
    if (!view) return new Error(NOT_READY)
    const { container } = view
    const scene = new StudioScene(view, () => {
      container.classList.remove(styles.preview)
      this.active.delete(renderer)
    })
    container.classList.add(styles.preview)
    this.active.set(renderer, scene)
    renderer.setStudioScene(scene)
  }

  async capture(renderer: StudioRenderer) {
    const view = renderer.getStudioView()
    if (!view) return Promise.reject(new Error(NOT_READY))
    const scale = LONG_EDGE / Math.max(view.width, view.height)
    const size = {
      width: Math.max(1, Math.round(view.width * scale)),
      height: Math.max(1, Math.round(view.height * scale)),
    }
    const active = this.active.get(renderer)
    const scene = active ?? new StudioScene(view)
    try {
      const png = renderer.readFrame(encodePng, size, scene)
      return png ?? Promise.reject(new Error(NOT_READY))
    } finally {
      if (!active) scene.dispose()
    }
  }

  dispose() {
    for (const renderer of this.active.keys()) renderer.setStudioScene(null)
  }
}
