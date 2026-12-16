import {
  useEffect,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from 'react'
import { LocalWebGPUSceneView } from '@src/clientSideScene/localRenderer/LocalWebGPUSceneView'
import type { RendererHost } from '@src/clientSideScene/localRenderer/host'
import type { LocalRendererPreferences } from '@src/lib/kcl/scene/presentationPreferences'
import type { PlaneVisibilityMap } from '@src/machines/modelingSharedTypes'
import type { CameraShortcutHints } from '@src/lib/cameraViewCommands'
import { CadViewControls } from '@src/lib/cadViewport/CadViewControls'
import type {
  AttachCameraViewport,
  CameraTarget,
} from '@src/lib/cadViewport/cameraCommands'

/** The Area owns the input surface and tools. The viewport owns presentation
 * and routes shortcuts only while this particular surface has focus. */
export function CadViewport({
  viewport,
  resource,
  attach,
  preferences,
  shortcuts,
  menuItems,
  pickingEnabled,
  planes,
  surface,
  children,
}: {
  viewport: RefObject<HTMLDivElement | null>
  resource?: CameraTarget & { localHost?: RendererHost }
  attach: AttachCameraViewport
  preferences?: LocalRendererPreferences
  shortcuts?: CameraShortcutHints
  menuItems?: ReactElement[]
  pickingEnabled: boolean
  planes: PlaneVisibilityMap
  surface: ReactNode
  children: ReactNode
}) {
  useEffect(() => {
    if (viewport.current && resource)
      return attach(viewport.current, () => resource)
  }, [viewport, attach, resource])
  return (
    <div ref={viewport} className="relative min-h-0 flex-1 overflow-hidden">
      {surface}
      {resource?.localHost && preferences && (
        <LocalWebGPUSceneView
          host={resource.localHost}
          theme={preferences.theme}
          enableSSAO={preferences.enableSSAO}
          shouldHighlightEdges={preferences.highlightEdges}
          fixedSizeGrid={preferences.fixedSizeGrid}
          backfaceColor={preferences.backfaceColor}
          pickingEnabled={pickingEnabled}
          defaultPlaneVisibility={planes}
        />
      )}
      {children}
      {resource && (
        <CadViewControls
          resource={resource}
          target={viewport}
          shortcuts={shortcuts}
          menuItems={menuItems}
        />
      )}
    </div>
  )
}
