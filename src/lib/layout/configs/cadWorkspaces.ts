import { createAiCadWorkspace } from '@src/lib/layout/configs/aiCad'
import { DefaultLayoutPaneID } from '@src/lib/layout/configs/default'
import { LayoutType } from '@src/lib/layout/types'
import type { Layout, PaneLayout } from '@src/lib/layout/types'

export function createHybridCadWorkspace(): Layout {
  const workspace = createAiCadWorkspace()
  if (workspace.type !== LayoutType.Splits) return workspace
  const [left, scene, right] = workspace.children
  if (
    left?.type !== LayoutType.Panes ||
    scene?.type !== LayoutType.Simple ||
    !right
  )
    return workspace

  const expandedOrder = [
    DefaultLayoutPaneID.FeatureTree,
    DefaultLayoutPaneID.Code,
    DefaultLayoutPaneID.Files,
    DefaultLayoutPaneID.NamedViews,
  ]
  const logs = left.children.find(({ id }) => id === DefaultLayoutPaneID.Logs)
  if (!logs) return workspace

  const expanded = expandedOrder.flatMap((id) => {
    const pane = left.children.find((child) => child.id === id)
    return pane ? [pane] : []
  })
  const collapsed = left.children.filter(
    ({ id }) =>
      id !== logs.id &&
      id !== DefaultLayoutPaneID.Debug &&
      !expanded.some((pane) => pane.id === id)
  )
  left.children = [...expanded, ...collapsed]
  left.allowMultipleOpen = true
  left.activeIndices = expanded.map((_, index) => index)
  left.sizes = expanded.map(() => 100 / expanded.length)
  left.minimizedPaneIds = collapsed.map(({ id }) => id)

  const center: PaneLayout = {
    type: LayoutType.Panes,
    id: 'hybrid-cad-modeling',
    label: scene.label,
    side: 'inline-start',
    splitOrientation: 'block',
    allowMultipleOpen: true,
    activeIndices: [0, 1],
    sizes: [90, 10],
    children: [{ ...scene, icon: 'model' }, logs],
  }
  return { ...workspace, sizes: [20, 50, 30], children: [left, center, right] }
}

export function createCodeCadWorkspace(): Layout {
  const workspace = createAiCadWorkspace()
  if (workspace.type !== LayoutType.Splits) return workspace
  const [left, , right] = workspace.children
  if (left?.type !== LayoutType.Panes || right?.type !== LayoutType.Panes)
    return workspace

  const code = left.children.find(({ id }) => id === DefaultLayoutPaneID.Code)
  if (!code) return workspace
  left.children = [
    ...left.children.filter(({ id }) => id !== code.id),
    ...right.children,
  ]
  right.children = [code]
  return workspace
}
