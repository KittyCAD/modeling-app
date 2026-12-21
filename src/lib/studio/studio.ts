import { signal } from '@preact/signals-core'
import type { LocalRenderer } from '@src/clientSideScene/localRenderer/LocalRenderer'
import { disposeDrawnFaces } from '@src/clientSideScene/localRenderer/faceBatches'
import { detailedFaces } from '@src/lib/studio/geometry'
import type { Lighting } from '@src/lib/studio/lighting'
import { reportRejection } from '@src/lib/trap'
import { StudioScene, visibleFaces } from '@src/lib/studio/scene'
import styles from './studio.module.css'

const LONG_EDGE = 5120
const NOT_READY = 'Wait for a model to load before rendering.'
export type StudioRenderer = Pick<
  LocalRenderer,
  'getStudioView' | 'setStudioScene' | 'readFrame' | 'subscribeFrames'
>

function encodePng(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((blob) => {
      if (blob) resolve(blob)
      else reject(new Error('Failed to encode the render.'))
    }, 'image/png')
  )
}

export class Studio {
  readonly lighting = signal<Lighting>('Directional')
  readonly pathTracing = signal(true)
  private disposed = false
  private readonly active = new Map<StudioRenderer, StudioScene>()

  // Workspace changes remount the viewport. Wait for its first complete model
  // even when execution finished before the new renderer was attached.
  watch(
    renderer: StudioRenderer,
    preview: Lighting | undefined,
    onReady: (ready: boolean) => void
  ) {
    let ready = false
    const update = () => {
      if (this.disposed) return
      const available = !!renderer.getStudioView()
      if (preview && available && !this.active.has(renderer))
        this.toggle(renderer, preview)
      if (ready === available) return
      ready = available
      onReady(ready)
    }
    const unsubscribe = renderer.subscribeFrames(update)
    update()
    return () => {
      unsubscribe()
      if (preview && this.active.has(renderer)) renderer.setStudioScene(null)
    }
  }

  toggle(renderer: StudioRenderer, preset = this.lighting.value) {
    if (this.active.has(renderer)) {
      renderer.setStudioScene(null)
      return
    }
    const view = renderer.getStudioView()
    if (!view) return new Error(NOT_READY)
    const { container } = view
    const scene = new StudioScene(view, preset, () => {
      container.classList.remove(styles.preview)
      this.active.delete(renderer)
    })
    container.classList.add(styles.preview)
    this.active.set(renderer, scene)
    renderer.setStudioScene(scene)
  }

  async capture(
    renderer: StudioRenderer,
    progress?: (percent: number | 'fallback') => void
  ) {
    const view = renderer.getStudioView()
    if (!view) return Promise.reject(new Error(NOT_READY))
    const scale = LONG_EDGE / Math.max(view.width, view.height)
    const size = {
      width: Math.max(1, Math.round(view.width * scale)),
      height: Math.max(1, Math.round(view.height * scale)),
    }
    const camera = view.camera.clone()
    const preset = this.lighting.value
    const trace = this.pathTracing.value && view.device
    const cancelled = () =>
      this.disposed || renderer.getStudioView()?.faces !== view.faces
    const changed = () =>
      Promise.reject(new Error('The model changed during rendering.'))
    const visible = visibleFaces(view.faces, camera)
    if (!visible.length)
      return Promise.reject(new Error('No visible solids to render.'))
    // Accurate export can regroup batches and loses local visibility. Keep
    // the viewport geometry whenever only part of the model is shown.
    const detail =
      visible.length === view.faces.length
        ? await detailedFaces(view).catch(reportRejection)
        : undefined
    let scene: StudioScene | undefined
    try {
      if (cancelled()) return changed()
      const faces = detail?.objects ?? visible
      let png: Blob | undefined
      if (trace) {
        const canvas = await import('@src/lib/studio/pathTrace')
          .then(({ renderPathTraced }) =>
            renderPathTraced(
              trace,
              faces,
              camera,
              size,
              cancelled,
              preset,
              progress
            )
          )
          .catch(reportRejection)
        if (cancelled()) return changed()
        if (canvas) png = await encodePng(canvas)
      }
      // WebGL, unsupported finishes and scenes over the GPU memory limit
      // retain the supersampled raster export and all authored materials.
      if (!png) {
        if (trace) progress?.('fallback')
        scene = new StudioScene(
          { renderer: view.renderer, faces, camera },
          preset
        )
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
