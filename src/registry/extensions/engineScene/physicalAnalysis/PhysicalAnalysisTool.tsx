import { activeViewSignal } from '@src/lib/kcl/namedViews/legacyActivation'
import { useLegacySceneToolsHost } from '../useLegacySceneToolsHost'
import {
  PhysicalAnalysisToolView,
  PhysicalAnalysisStatusBarItemView,
  PhysicalAnalysisDraggablePanelView,
} from './PhysicalAnalysisToolView'
export function PhysicalAnalysisTool() {
  const host = useLegacySceneToolsHost(activeViewSignal)
  return <PhysicalAnalysisToolView host={host} />
}
export function PhysicalAnalysisStatusBarItem() {
  const host = useLegacySceneToolsHost(activeViewSignal)
  return <PhysicalAnalysisStatusBarItemView host={host} />
}
export function PhysicalAnalysisDraggablePanel(
  props: Omit<Parameters<typeof PhysicalAnalysisDraggablePanelView>[0], 'host'>
) {
  const host = useLegacySceneToolsHost(activeViewSignal)
  return <PhysicalAnalysisDraggablePanelView {...props} host={host} />
}
