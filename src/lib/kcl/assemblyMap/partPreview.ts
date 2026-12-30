import { capturePreviewModel } from '@src/lib/kcl/previews/model'
import { createPreviewViewport } from '@src/lib/kcl/previews/viewport'
import { LocalRenderer } from '@src/clientSideScene/localRenderer/LocalRenderer'
import type { LocalRendererProgress } from '@src/clientSideScene/localRenderer/LocalRendererLoading'
import { getKclLanguageVersion } from '@src/lang/kclLanguageVersion'
import {
  previewSources,
  type PreviewContext,
} from '@src/lib/kcl/assemblyMap/previews'
import type { SceneExecutionSettings } from '@src/lib/kcl/scene/executionSettings'
import { createScenePresentationPreferences } from '@src/lib/kcl/scene/presentationPreferences'
import { isErr } from '@src/lib/trap'
import type { SettingsRegistryService } from '@src/registry/contracts/settings'

export type PartPreviewStatus =
  | 'connecting'
  | LocalRendererProgress
  | 'ready'
  | Error
export type OpenPart = (
  path: string,
  container: HTMLElement,
  update: (status: PartPreviewStatus) => void,
  retry?: boolean,
  annotations?: string
) => () => void

export function createModelLoader(
  data: PreviewContext,
  nativeSettings: SceneExecutionSettings,
  getSettings: () => SettingsRegistryService,
  getToken: () => string | undefined
) {
  return async (
    path: string,
    signal: AbortSignal,
    size: { width: number; height: number },
    onProgress: (progress: LocalRendererProgress) => void,
    retry = false,
    annotations?: string
  ) => {
    const settings = getSettings()
    const module = data.graph.modules.get(path)
    if (!module || module.error)
      return new Error(module?.error ?? 'Part unavailable.')
    const { src, files, code } = previewSources(data.graph, module, annotations)
    const kclVersion = getKclLanguageVersion(code, data.wasm)
    if (isErr(kclVersion)) return kclVersion
    const produce = (request: AbortSignal) =>
      capturePreviewModel({
        sources: { src, files },
        wasm: Promise.resolve(data.wasm),
        settings,
        nativeSettings,
        configuration: data.configuration,
        token: getToken(),
        size,
        kclVersion,
        signal: request,
        onProgress: (progress) => {
          if (!signal.aborted) onProgress(progress)
        },
      })
    return data.cache
      ? data.cache.assets.model(
          {
            src,
            files,
            revision: JSON.stringify([kclVersion, data.cache.execution]),
            refresh: retry,
          },
          signal,
          produce
        )
      : produce(signal)
  }
}

export function createPartPreview(
  wasm: PreviewContext['wasm'],
  getSettings: () => SettingsRegistryService,
  loadModel: ReturnType<typeof createModelLoader>
): OpenPart {
  return (path, container, update, retry, annotations) => {
    const controller = new AbortController()
    const { signal } = controller
    const settings = getSettings()
    const preferences = createScenePresentationPreferences(
      () => settings.current.value
    )
    let disposeViewport: (() => void) | undefined

    function dispose() {
      if (signal.aborted) return
      controller.abort()
      preferences.dispose()
      disposeViewport?.()
    }

    function fail(cause: unknown) {
      if (signal.aborted) return
      dispose()
      update(isErr(cause) ? cause : new Error('Unable to open the 3D preview.'))
    }

    async function start() {
      const model = await loadModel(
        path,
        signal,
        {
          width: container.clientWidth,
          height: container.clientHeight,
        },
        update,
        retry,
        annotations
      )
      if (signal.aborted) return
      if (isErr(model)) return fail(model)
      const viewport = createPreviewViewport(
        container,
        model,
        wasm,
        settings,
        preferences
      )
      if (isErr(viewport)) return fail(viewport)
      disposeViewport = viewport.dispose
      const { host, element, ready } = viewport
      update({ executing: host.executing, commands: host.commands })
      await ready
      if (signal.aborted) return
      const controls = host.sceneInfra.camControls
      const { rotate } = controls.interactionGuards
      controls.interactionGuards = {
        ...controls.interactionGuards,
        rotate: {
          ...rotate,
          callback: (event) => event.buttons === 1 || rotate.callback(event),
        },
      }
      // Keep the picture until the GLB has loaded, framed and drawn.
      const layer = document.createElement('div')
      layer.className = 'pointer-events-none absolute inset-0'
      element.prepend(layer)
      const {
        theme,
        enableSSAO,
        viewportRendering,
        highlightEdges,
        fixedSizeGrid,
        backfaceColor,
      } = preferences.localRenderer.peek()
      const renderer = new LocalRenderer(layer, host, {
        theme,
        enableSSAO,
        viewportRendering,
        shouldHighlightEdges: highlightEdges,
        fixedSizeGrid,
        backfaceColor,
        onRendererFailed: ({ message }) => fail(new Error(message)),
        onModelLoadSettled: (loaded) => {
          if (signal.aborted) return
          if (!loaded || !renderer.getFitBounds())
            return fail(new Error('No 3D geometry to display.'))
          if (renderer.readFrame(() => true)) update('ready')
          else fail(new Error('Could not draw the 3D preview.'))
        },
      })
      host.sceneInfra.localRenderer = renderer
      renderer.setDefaultPlaneVisibility({ xy: false, xz: false, yz: false })
    }

    void start().catch(fail)
    return dispose
  }
}
