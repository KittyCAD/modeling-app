import type { LocalRenderer } from '@src/clientSideScene/localRenderer/LocalRenderer'
import { disposeDrawnFaces } from '@src/clientSideScene/localRenderer/faceBatches'
import { detailedFaces } from '@src/lib/studio/geometry'
import { reportRejection } from '@src/lib/trap'
import { StudioScene } from '@src/lib/studio/scene'
import styles from './studio.module.css'

const LONG_EDGE = 5120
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
  private disposed = false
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

  async capture(
    renderer: StudioRenderer,
    progress?: (percent: number) => void
  ) {
    const view = renderer.getStudioView()
    if (!view) return Promise.reject(new Error(NOT_READY))
    const scale = LONG_EDGE / Math.max(view.width, view.height)
    const size = {
      width: Math.max(1, Math.round(view.width * scale)),
      height: Math.max(1, Math.round(view.height * scale)),
    }
    const camera = view.camera.clone()
    const cancelled = () =>
      this.disposed || renderer.getStudioView()?.faces !== view.faces
    const changed = () =>
      Promise.reject(new Error('The model changed during rendering.'))
    // A disconnected or older engine can still save the loaded viewport mesh.
    const detail = await detailedFaces(view).catch(reportRejection)
    let scene: StudioScene | undefined
    try {
      if (cancelled()) return changed()
      const faces = detail?.objects ?? view.faces
      let png: Blob | undefined
      if (view.device) {
        const { device } = view
        const canvas = await import('@src/lib/studio/directional')
          .then(({ renderDirectional }) =>
            renderDirectional(device, faces, camera, size, cancelled, progress)
          )
          .catch(reportRejection)
        if (cancelled()) return changed()
        if (canvas) png = await encodePng(canvas)
      }
      // WebGL, unsupported finishes and scenes over the GPU memory limit
      // retain the supersampled raster export and all authored materials.
      if (!png) {
        scene = new StudioScene({ renderer: view.renderer, faces })
        png = await renderer.readFrame(encodePng, size, { scene, camera })
      }
      if (cancelled()) return changed()
      return png ?? Promise.reject(new Error(NOT_READY))
    } finally {
      scene?.dispose()
      if (detail) {
        disposeDrawnFaces(detail)
        for (const face of detail.unbatched) face.geometry.dispose()
      }
    }
  }

  dispose() {
    this.disposed = true
    for (const renderer of this.active.keys()) renderer.setStudioScene(null)
  }
}
