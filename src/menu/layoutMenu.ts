import { DefaultLayoutPaneID } from '@src/lib/layout/configs/default'
import type { LayoutService, WorkspacePreset } from '@src/lib/layout/types'
import type { MenuLabels } from '@src/menu/channels'

export const paneMenuItems = [
  {
    label: 'Modeling Scene',
    menuLabel: 'View.Panes.Modeling scene',
    paneId: 'modeling-scene',
  },
  {
    label: 'Feature Tree',
    menuLabel: 'View.Panes.Feature tree',
    paneId: DefaultLayoutPaneID.FeatureTree,
  },
  {
    label: 'Code Editor',
    menuLabel: 'View.Panes.KCL code',
    paneId: DefaultLayoutPaneID.Code,
  },
  {
    label: 'Project Files',
    menuLabel: 'View.Panes.Project files',
    paneId: DefaultLayoutPaneID.Files,
  },
  {
    label: 'Views',
    menuLabel: 'View.Panes.Views',
    paneId: DefaultLayoutPaneID.NamedViews,
  },
  {
    label: 'Variables',
    menuLabel: 'View.Panes.Variables',
    paneId: DefaultLayoutPaneID.Variables,
  },
  {
    label: 'Logs',
    menuLabel: 'View.Panes.Logs',
    paneId: DefaultLayoutPaneID.Logs,
  },
  {
    label: 'Zookeeper',
    menuLabel: 'View.Panes.Zookeeper',
    paneId: DefaultLayoutPaneID.Zookeeper,
  },
  {
    label: 'Debug',
    menuLabel: 'View.Panes.Debug',
    paneId: DefaultLayoutPaneID.Debug,
  },
] as const satisfies readonly {
  label: string
  menuLabel: MenuLabels
  paneId: string
}[]

export const workspaceMenuItems = [
  {
    label: 'Hybrid CAD',
    menuLabel: 'View.Workspace.Hybrid CAD',
    preset: 'hybrid-cad',
  },
  { label: 'AI CAD', menuLabel: 'View.Workspace.AI CAD', preset: 'ai-cad' },
  {
    label: 'Code CAD',
    menuLabel: 'View.Workspace.Code CAD',
    preset: 'code-cad',
  },
] as const satisfies readonly {
  label: string
  menuLabel: MenuLabels
  preset: WorkspacePreset
}[]

export function handleLayoutMenuAction(
  layout: Pick<LayoutService, 'togglePane' | 'reset'>,
  menuLabel: MenuLabels
) {
  const pane = paneMenuItems.find((item) => item.menuLabel === menuLabel)
  if (pane) {
    layout.togglePane(pane.paneId)
    return true
  }
  const workspace = workspaceMenuItems.find(
    (item) => item.menuLabel === menuLabel
  )
  if (workspace) {
    layout.reset(workspace.preset)
    return true
  }
  return false
}
