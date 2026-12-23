import { createZoodleService } from '@src/lib/zoodle/tools'
import {
  type CaptureZoodleImage,
  ViewportAnnotationOverlay,
} from '@src/components/ViewportAnnotationOverlay'
import {
  defineEngineSceneStreamClassName,
  defineEngineSceneStreamLayer,
  engineSceneRuntimeExtensionsSlot,
  engineSceneStreamClassNamesFacet,
  engineSceneStreamLayersFacet,
} from '@src/registry/contracts/engineScene'
import { zoodleService } from '@src/registry/contracts/zoodle'
import { contribute, provide, type Registry } from 'plankton'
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

export async function activateZoodleRuntimeExtension(
  registry: Pick<Registry, 'replace' | 'get'>,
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
  await registry.replace(engineSceneRuntimeExtensionsSlot, [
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
    provide(zoodleService, zoodle),
  ])
  // A later annotation may have replaced this one before its composer unmounts.
  return async () => {
    if (
      registry.get(engineSceneStreamLayersFacet).includes(zoodleAnnotationLayer)
    )
      await registry.replace(engineSceneRuntimeExtensionsSlot, [])
  }
}
