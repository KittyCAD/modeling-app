import { effect, signal } from '@preact/signals-core'
import {
  type CaptureZoodleImage,
  ViewportAnnotationOverlay,
} from '@src/components/ViewportAnnotationOverlay'
import { clamp } from '@src/lib/utils'
import {
  defineEngineSceneStreamClassName,
  defineEngineSceneStreamLayer,
  engineSceneRuntimeExtensionsSlot,
  engineSceneStreamClassNamesFacet,
  engineSceneStreamLayersFacet,
} from '@src/registry/contracts/engineScene'
import {
  defaultZoodleToolKey,
  ZOODLE_BRUSH_SIZE_DEFAULT_PX,
  ZOODLE_BRUSH_SIZE_MAX_PX,
  ZOODLE_BRUSH_SIZE_MIN_PX,
  type ZoodleService,
  type ZoodleToolKey,
  zoodleService,
  zoodleToolDefinitions,
} from '@src/registry/contracts/zoodle'
import { contribute, factory, provide, type Registry } from 'plankton'
import {
  modelingInteractionViewsFacet,
  type ModelingViewContext,
} from '@src/lib/kcl/registry/contract'
import { preferredModelingView } from '@src/lib/kcl/registry/modelingPaneTarget'
import type { Ref } from 'react'

export interface ZoodleRuntimeExtensionSession {
  imageDataUrl: string
  captureImageRef: Ref<CaptureZoodleImage>
  onCancel: () => void
  onAttach: () => void
}

const zoodleStreamStackClassName = defineEngineSceneStreamClassName({
  id: 'zookeeper.zoodle.stream-stack',
  order: 100,
  className:
    'inset-4 z-20 rounded-lg before:content-[""] before:absolute before:-inset-4 before:bg-ml-green',
})

const clampZoodleBrushSize = (brushSize: number) => {
  const finiteBrushSize = Number.isFinite(brushSize)
    ? brushSize
    : ZOODLE_BRUSH_SIZE_DEFAULT_PX

  return clamp(
    finiteBrushSize,
    ZOODLE_BRUSH_SIZE_MIN_PX,
    ZOODLE_BRUSH_SIZE_MAX_PX
  )
}

function createZoodleService(): ZoodleService {
  const activeToolKey = signal<ZoodleToolKey>(defaultZoodleToolKey)
  const brushSize = signal(ZOODLE_BRUSH_SIZE_DEFAULT_PX)

  return {
    toolDefinitions: zoodleToolDefinitions,
    activeToolKey,
    brushSize,
    equipTool(toolKey) {
      activeToolKey.value = toolKey
    },
    setBrushSize(nextBrushSize) {
      brushSize.value = clampZoodleBrushSize(nextBrushSize)
    },
  }
}

export function createZoodleRuntimeExtension(
  session: ZoodleRuntimeExtensionSession
) {
  const zoodle = createZoodleService()
  const zoodleAnnotationLayer = defineEngineSceneStreamLayer({
    id: 'zookeeper.zoodle.annotation-layer',
    order: 100,
    wrapperClassName: 'z-50 rounded-lg overflow-hidden',
    Component: () => (
      <ViewportAnnotationOverlay
        imageDataUrl={session.imageDataUrl}
        captureImageRef={session.captureImageRef}
        onCancel={session.onCancel}
        onAttach={session.onAttach}
        zoodle={zoodle}
      />
    ),
  })
  return [
    contribute(
      engineSceneStreamClassNamesFacet,
      () => zoodleStreamStackClassName,
      {
        key: zoodleStreamStackClassName.id,
      }
    ),
    contribute(engineSceneStreamLayersFacet, () => zoodleAnnotationLayer, {
      key: zoodleAnnotationLayer.id,
    }),
    factory({
      dependencies: { currentView: preferredModelingView },
      create: ({ currentView }) => {
        // Pin the drawing to the captured pane, even when another pane gets focus.
        const owner = signal<ModelingViewContext>()
        return {
          start: () => {
            const view = currentView()
            owner.value = view
            if (!view) return
            return effect(() => {
              if (!view.session.resource.value) session.onCancel()
            })
          },
          items: [
            contribute(modelingInteractionViewsFacet, () => ({
              id: zoodleAnnotationLayer.id,
              matches: (view) => view === owner.value,
              create: () => ({ Component: zoodleAnnotationLayer.Component }),
            })),
          ],
        }
      },
    }),
    provide(zoodleService, zoodle),
  ]
}

export function activateZoodleRuntimeExtension(
  registry: Pick<Registry, 'replace'>,
  session: ZoodleRuntimeExtensionSession
) {
  return registry.replace(engineSceneRuntimeExtensionsSlot, [
    createZoodleRuntimeExtension(session),
  ])
}

export function deactivateZoodleRuntimeExtension(
  registry: Pick<Registry, 'replace'>
) {
  return registry.replace(engineSceneRuntimeExtensionsSlot, [])
}
