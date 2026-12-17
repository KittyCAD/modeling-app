import { useSingletons } from '@src/lib/boot'
import { CubeGizmoView } from '@src/components/gizmo/CubeGizmoView'
import { useResolvedTheme } from '@src/hooks/useResolvedTheme'

export default function CubeGizmo() {
  const { kclManager } = useSingletons()

  const resolvedTheme = useResolvedTheme()

  return (
    <CubeGizmoView
      sceneInfra={kclManager.sceneInfra}
      resolvedTheme={resolvedTheme}
    />
  )
}
