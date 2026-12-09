import { createHybridCadWorkspace } from '@src/lib/layout/configs/cadWorkspaces'
import { DefaultLayoutPaneID } from '@src/lib/layout/configs/default'
import { LayoutType } from '@src/lib/layout/types'
import { expect, it } from 'vitest'

it('starts Hybrid CAD with every pane except Debug across three columns', () => {
  const workspace = createHybridCadWorkspace()
  expect(workspace).toMatchObject({
    type: LayoutType.Splits,
    orientation: 'inline',
    sizes: [20, 50, 30],
    children: [
      {
        id: 'left-toolbar',
        type: LayoutType.Panes,
        splitOrientation: 'block',
        children: [
          { id: DefaultLayoutPaneID.FeatureTree },
          { id: DefaultLayoutPaneID.Code },
          { id: DefaultLayoutPaneID.Files },
          { id: DefaultLayoutPaneID.NamedViews },
          { id: DefaultLayoutPaneID.Variables },
        ],
        activeIndices: [0, 1, 2, 3],
        minimizedPaneIds: [DefaultLayoutPaneID.Variables],
      },
      {
        id: 'hybrid-cad-modeling',
        type: LayoutType.Panes,
        splitOrientation: 'block',
        allowMultipleOpen: true,
        activeIndices: [0, 1],
        sizes: [90, 10],
        children: [{ id: 'modeling-scene' }, { id: DefaultLayoutPaneID.Logs }],
      },
      {
        id: 'right-toolbar',
        type: LayoutType.Panes,
        children: [{ id: DefaultLayoutPaneID.Zookeeper }],
        activeIndices: [0],
      },
    ],
  })
})
