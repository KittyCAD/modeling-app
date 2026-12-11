import {
  DefaultLayoutPaneID,
  DefaultLayoutToolbarID,
  exportModelAction,
  exportProjectArchiveAction,
} from '@src/lib/layout/configs/default'
import {
  ActionType,
  AreaType,
  type Layout,
  LayoutType,
} from '@src/lib/layout/types'

/**
 * This predefined layout is meant for users to
 * focus on the Zookeeper experience
 * with a 50/50 split between the modeling scene
 * and the Zookeeper pane.
 */
export const zookeeperFocusConfig: Layout = {
  id: 'default',
  label: 'root',
  type: LayoutType.Splits,
  orientation: 'inline',
  sizes: [0, 50, 50],
  children: [
    {
      id: DefaultLayoutToolbarID.Left,
      label: 'left-toolbar',
      type: LayoutType.Panes,
      side: 'inline-start',
      activeIndices: [],
      sizes: [],
      splitOrientation: 'block',
      children: [
        {
          id: DefaultLayoutPaneID.FeatureTree,
          label: 'Feature Tree',
          type: LayoutType.Simple,
          areaType: AreaType.FeatureTree,
          icon: 'model',
        },
        {
          id: DefaultLayoutPaneID.Code,
          label: 'Code Editor',
          type: LayoutType.Simple,
          areaType: AreaType.Code,
          icon: 'code',
        },
        {
          id: DefaultLayoutPaneID.Files,
          label: 'Project Files',
          type: LayoutType.Simple,
          areaType: AreaType.Files,
          icon: 'folder',
        },
        {
          id: DefaultLayoutPaneID.Variables,
          label: 'Variables',
          type: LayoutType.Simple,
          areaType: AreaType.Variables,
          icon: 'make-variable',
        },
        {
          id: DefaultLayoutPaneID.Logs,
          label: 'Logs',
          type: LayoutType.Simple,
          areaType: AreaType.Logs,
          icon: 'logs',
        },
      ],
      controlBar: {
        type: 'standard',
        actions: [
          {
            id: 'add-file-to-project',
            label: 'Add file to project',
            icon: 'importFile',
            actionType: ActionType.AddFile,
          },
          exportModelAction,
          exportProjectArchiveAction,
          {
            id: 'make',
            label: 'Make part',
            icon: 'printer3d',
            actionType: ActionType.Make,
          },
        ],
      },
    },
    {
      id: 'modeling-scene',
      label: 'Modeling scene',
      type: LayoutType.Simple,
      areaType: AreaType.ModelingScene,
    },
    {
      id: DefaultLayoutToolbarID.Right,
      label: DefaultLayoutToolbarID.Right,
      type: LayoutType.Panes,
      side: 'inline-end',
      controlBar: { type: 'standard', actions: [] },
      activeIndices: [0],
      sizes: [100],
      splitOrientation: 'block',
      children: [
        {
          id: DefaultLayoutPaneID.Zookeeper,
          label: 'Zookeeper',
          type: LayoutType.Simple,
          areaType: AreaType.Zookeeper,
          icon: 'sparkles',
        },
      ],
    },
  ],
}
