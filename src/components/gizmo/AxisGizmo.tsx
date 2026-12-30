import { useSingletons } from '@src/lib/boot'
import { AxisGizmoView } from '@src/components/gizmo/AxisGizmoView'
import { useViewControlMenuItems } from '@src/components/ViewControlMenu'

export default function AxisGizmo() {
  const { kclManager } = useSingletons()
  const { sceneInfra } = kclManager
  const items = useViewControlMenuItems()
  return <AxisGizmoView sceneInfra={sceneInfra} menuItems={items} />
}
