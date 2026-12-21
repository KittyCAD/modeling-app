import type { SceneInfra } from '@src/clientSideScene/sceneInfra'
import { GizmoView } from '@src/components/gizmo/GizmoView'
import type { useViewControlMenuItems } from '@src/components/ViewControlMenu'
import { useResolvedTheme } from '@src/hooks/useResolvedTheme'

export default function Gizmo({
  gizmoType,
  sceneInfra,
  menuItems,
}: {
  gizmoType: 'axis' | 'cube'
  sceneInfra: Pick<SceneInfra, 'camControls' | 'scene'>
  menuItems: ReturnType<typeof useViewControlMenuItems>['menuItems']
}) {
  // Disposing a gizmo loses its WebGL context; a new scene needs a new canvas.
  const sceneKey = sceneInfra.scene.uuid

  const theme = useResolvedTheme()
  return (
    <GizmoView
      key={sceneKey}
      sceneInfra={sceneInfra}
      gizmoType={gizmoType}
      theme={theme}
      menuItems={menuItems}
    />
  )
}
