import type { ReadonlySignal } from '@preact/signals-core'
import {
  configureAmbientOcclusion,
  createAmbientOcclusionPipeline,
  disposeAmbientOcclusionPipeline,
  type AmbientOcclusionPipeline,
} from '@src/clientSideScene/localRenderer/ambientOcclusion'
import { EnvMapLoader } from '@src/clientSideScene/localRenderer/EnvMapLoader'
import {
  createModelGltfLoader,
  requestModelDevice,
  setModelToneMapping,
} from '@src/clientSideScene/localRenderer/modelAppearance'
import { fitOrthographicDepthRange } from '@src/clientSideScene/localRenderer/orthographicDepth'
import { SelectionHighlightRenderer } from '@src/clientSideScene/localRenderer/SelectionHighlightRenderer'
import type { LocalRendererPreferences } from '@src/lib/kcl/scene/presentationPreferences'
import { reportRejection } from '@src/lib/trap'
import { getThemeBackgroundColor } from '@src/lib/theme'
import {
  Box3,
  Color,
  type OrthographicCamera,
  type Scene,
  Vector3,
} from 'three'
import { renderGroup, uniform } from 'three/tsl'
import { WebGPURenderer } from 'three/webgpu'

export async function createExplodedRenderer(
  scene: Scene,
  preferences: ReadonlySignal<LocalRendererPreferences>,
  invalidate: () => void,
  signal: AbortSignal
) {
  const device = await requestModelDevice()
  if (signal.aborted) {
    device?.destroy()
    signal.throwIfAborted()
  }
  const renderer = new WebGPURenderer({
    device,
    antialias: true,
    alpha: false,
    reversedDepthBuffer: true,
  })
  const lighting = new EnvMapLoader(renderer, device)
  try {
    await renderer.init()
    signal.throwIfAborted()
    setModelToneMapping(renderer)
    await lighting.load(scene)
    signal.throwIfAborted()
  } catch (error) {
    lighting.dispose()
    await renderer.dispose().finally(() => device?.destroy())
    return Promise.reject(error)
  }
  const backface = uniform(new Color()).setGroup(renderGroup)
  const frame = new SelectionHighlightRenderer(
    renderer,
    getThemeBackgroundColor(preferences.peek().theme)
  )
  const bounds = new Box3()
  const size = new Vector3()
  let occlusion: AmbientOcclusionPipeline | null = null
  const stop = preferences.subscribe(({ theme, backfaceColor, enableSSAO }) => {
    frame.setBackgroundColor(getThemeBackgroundColor(theme))
    backface.value.set(backfaceColor)
    if (!enableSSAO && occlusion) {
      disposeAmbientOcclusionPipeline(occlusion)
      occlusion = null
    }
    invalidate()
  })
  return {
    renderer,
    maxTextureDimension: device?.limits.maxTextureDimension2D ?? 4096,
    loader: createModelGltfLoader(backface),
    bounds,
    render(camera: OrthographicCamera) {
      fitOrthographicDepthRange(camera, bounds)
      frame.beginFrame(true)
      if (preferences.peek().enableSSAO && !bounds.isEmpty()) {
        bounds.getSize(size)
        const radius = Math.max(
          size.x * 0.5,
          size.y * 0.5,
          size.z * 0.5,
          0.00001
        )
        occlusion ??= createAmbientOcclusionPipeline(
          renderer,
          scene,
          camera,
          radius
        )
        configureAmbientOcclusion(
          radius,
          occlusion.aoPass,
          occlusion.denoisePass
        )
        occlusion.pipeline.render()
      } else renderer.render(scene, camera)
      frame.cacheBaseFrame()
      frame.render(camera, false)
    },
    dispose() {
      stop()
      disposeAmbientOcclusionPipeline(occlusion)
      frame.dispose()
      lighting.dispose()
      renderer
        .dispose()
        .finally(() => device?.destroy())
        .catch(reportRejection)
    },
  }
}
