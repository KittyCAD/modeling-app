import { signal } from '@preact/signals-core'
import type {
  FrameSize,
  LocalRenderer,
} from '@src/clientSideScene/localRenderer/LocalRenderer'
import { disposeDrawnFaces } from '@src/clientSideScene/localRenderer/faceBatches'
import { detailedFaces } from '@src/lib/studio/geometry'
import { defaultAppearance, type Appearance } from '@src/lib/studio/appearance'
import { reportRejection } from '@src/lib/trap'
import { StudioScene, visibleFaces } from '@src/lib/studio/scene'
import { Color } from 'three'
import styles from './studio.module.css'

export function defaultSize({ width, height }: FrameSize): FrameSize {
  const scale = 5120 / Math.max(width, height)
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

// Raster fallback allocates full-frame textures. Leave room for 8K UHD.
export function resolutionError(
  { width, height }: FrameSize,
  device?: GPUDevice
) {
  const limit = Math.min(8192, device?.limits?.maxTextureDimension2D ?? 8192)
  if (
    ![width, height].every((n) => Number.isInteger(n) && n >= 1 && n <= limit)
  )
    return `Enter whole numbers from 1 to ${limit} pixels.`
  if (width * height > 8192 * 4096)
    return 'Reduce the resolution to 33,554,432 pixels or fewer.'
}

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
  readonly appearance = signal<Appearance>(defaultAppearance)
  readonly resolution = signal<FrameSize>()
  readonly pathTracing = signal(true)
  private disposed = false
  private readonly active = new Map<StudioRenderer, StudioScene>()

  // Workspace changes remount the viewport. Wait for its first complete model
  // even when execution finished before the new renderer was attached.
  watch(
    renderer: StudioRenderer,
    preview: Appearance | undefined,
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

  toggle(renderer: StudioRenderer, preset = this.appearance.value) {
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
    const size = this.resolution.value ?? defaultSize(view)
    const invalid = resolutionError(size, view.device)
    if (invalid) return Promise.reject(new Error(invalid))
    const camera = view.camera.clone()
    const preset = this.appearance.value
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
        const frame = { scene, camera }
        if (preset.background === 'Transparent') {
          const gpu = view.renderer
          const clear = gpu.getClearColor(new Color())
          const alpha = gpu.getClearAlpha()
          let pixels
          try {
            gpu.setClearColor(0, 0)
            pixels = renderer.readFrame(
              () => frame.scene.readTransparent(gpu),
              size,
              frame
            )
          } finally {
            gpu.setClearColor(clear, alpha)
          }
          if (pixels) png = await encodePng(await pixels)
        } else {
          png = await renderer.readFrame(encodePng, size, frame)
        }
      }
      if (cancelled()) return changed()
      return png ?? Promise.reject(new Error(NOT_READY))
    } finally {
      scene?.dispose()
      if (detail) {
        disposeDrawnFaces(detail)
        for (const face of detail.unbatched) {
          if (!view.sourceFaces.includes(face)) face.geometry.dispose()
        }
      }
    }
  }

  dispose() {
    this.disposed = true
    for (const renderer of this.active.keys()) renderer.setStudioScene(null)
  }
}
