import { useSignals } from '@preact/signals-react/runtime'
import { useContext } from 'react'
import { CustomIcon } from '@src/components/CustomIcon'
import type { AppHeaderItemProps } from '@src/lib/appHeader/registry/contract'
import { WorkspaceSelectionContext } from '@src/lib/workspaces/WorkspacePicker'
import {
  leaves,
  revealArea,
  updateLayout,
  type Arrangement,
  type Layout,
} from '@src/lib/workspaces/layout'
import { area } from '@src/lib/workspaces/presets'
import { currentTabArea } from '@src/lib/workspaces/tabArea'

// Only add a pane when requested. Preserve custom layouts and existing placement IDs.
export function showAnalysis(root: Layout): Layout {
  const items = leaves(root)
  const chat = items.find((item) => item.areaId === 'ttc')
  const existing = items.find((item) => item.areaId === 'analysis')
  if (existing) {
    return revealArea(root, 'analysis')
  }
  const make = items.find((item) => item.areaId === 'factory.make')
  const pane = area(crypto.randomUUID(), 'project', 'analysis')
  const target = make ?? chat ?? root
  return updateLayout(root, target.id, (node) => ({
    kind: 'split',
    id: crypto.randomUUID(),
    direction: make ? 'vertical' : 'horizontal',
    sizes: make ? [44, 14] : [46, 54],
    children: [pane, node],
  }))
}

export function revealAnalysis(current: Arrangement) {
  if (current.arranging.peek()) {
    return
  }
  const temporary = currentTabArea(current)
  if (temporary?.areaId === 'analysis') {
    return temporary.id
  }
  const root = current.get()
  const layout = showAnalysis(root)
  const pane = leaves(layout).find(
    (item) => item.areaId === 'analysis' && !item.collapsed
  )
  if (pane) {
    if (layout !== root) {
      current.set(layout)
      if (
        !leaves(current.get()).some(
          (item) => item.id === pane.id && !item.collapsed
        )
      ) {
        return
      }
    }
    current.revealPlacement(pane.id)
    return pane.id
  }
}

export function AnalysisShortcut({ className }: AppHeaderItemProps) {
  useSignals()
  const selection = useContext(WorkspaceSelectionContext)
  const current = selection?.library?.active.value
  if (!current || selection?.workspace?.id !== 'modeling') return null
  return (
    <button
      type="button"
      className={className + ' [-webkit-app-region:no-drag]'}
      title="Open Analysis"
      aria-label="Open Analysis"
      disabled={current.arranging.value}
      onClick={() => {
        revealAnalysis(current)
      }}
    >
      <CustomIcon name="ruler" className="h-4 w-4" aria-hidden />
      <span className="hidden lg:inline">Analysis</span>
    </button>
  )
}
