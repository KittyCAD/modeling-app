import { useSignals } from '@preact/signals-react/runtime'
import { useContext } from 'react'
import { CustomIcon } from '@src/components/CustomIcon'
import type { AppHeaderItemProps } from '@src/lib/appHeader/registry/contract'
import { WorkspaceSelectionContext } from '@src/lib/workspaces/WorkspacePicker'
import {
  leaves,
  revealArea,
  updateLayout,
  type Layout,
} from '@src/lib/workspaces/layout'
import { area } from '@src/lib/workspaces/presets'

// Only add a pane when requested. Preserve custom layouts and existing placement IDs.
export function showAnalysis(root: Layout): Layout {
  const items = leaves(root)
  const chat = items.find((item) => item.areaId === 'ttc')
  const existing = items.find((item) => item.areaId === 'analysis')
  const visible = revealArea(revealArea(root, 'ttc'), 'analysis')
  if (existing && chat) return visible
  const pane = area(crypto.randomUUID(), 'project', 'analysis')
  const conversation = area(crypto.randomUUID(), 'project', 'ttc')
  const target = existing ?? chat
  if (target)
    return updateLayout(visible, target.id, (node) => ({
      kind: 'split',
      id: crypto.randomUUID(),
      direction: 'vertical',
      sizes: [50, 50],
      children: existing ? [node, conversation] : [pane, node],
    }))
  return {
    kind: 'split',
    id: crypto.randomUUID(),
    direction: 'horizontal',
    sizes: [70, 30],
    children: [
      root,
      {
        kind: 'split',
        id: crypto.randomUUID(),
        direction: 'vertical',
        sizes: [50, 50],
        children: [pane, conversation],
      },
    ],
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
        const layout = showAnalysis(current.get())
        current.set(layout)
        const pane = leaves(layout).find((item) => item.areaId === 'analysis')
        if (pane) current.revealPlacement(pane.id)
      }}
    >
      <CustomIcon name="ruler" className="h-4 w-4" aria-hidden />
      <span className="hidden lg:inline">Analysis</span>
    </button>
  )
}
