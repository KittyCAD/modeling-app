import {
  EXPORT_MODEL_ICON,
  EXPORT_MODEL_LABEL,
  EXPORT_PROJECT_ARCHIVE_ICON,
  EXPORT_PROJECT_ARCHIVE_LABEL,
} from '@src/lib/constants'
import { isDesktop } from '@src/lib/isDesktop'
import { isMobile } from '@src/lib/isMobile'
import {
  type Action,
  ActionType,
  AreaType,
  type Layout,
  LayoutType,
  type PaneChild,
  type PaneLayout,
} from '@src/lib/layout/types'

import { ZOOKEEPER_PROJECT_DRAWER } from '@src/lib/zookeeper/registry/contract'

export const exportModelAction: Action = {
  id: 'export',
  label: EXPORT_MODEL_LABEL,
  icon: EXPORT_MODEL_ICON,
  actionType: ActionType.Export,
}

export const exportProjectArchiveAction: Action = {
  id: 'export-project-archive',
  label: EXPORT_PROJECT_ARCHIVE_LABEL,
  icon: EXPORT_PROJECT_ARCHIVE_ICON,
  actionType: ActionType.ExportProjectArchive,
}

/** Temporary ID for getting the left toolbar of the layout */
export enum DefaultLayoutToolbarID {
  Left = 'left-toolbar',
  Right = 'right-toolbar',
}

export enum DefaultLayoutPaneID {
  Debug = 'debug',
  Code = 'code',
  FeatureTree = 'feature-tree',
  NamedViews = 'named-views',
  Files = 'files',
  Zookeeper = 'ttc',
  Variables = 'variables',
  Logs = 'logs',
}

export function isDefaultLayoutPaneID(s: string): s is DefaultLayoutPaneID {
  return Object.values(DefaultLayoutPaneID).includes(s as DefaultLayoutPaneID)
}

/**
 * Temporary config for the special debug pane we have in the app.
 */
export const debugPaneConfig: PaneLayout['children'][number] = {
  id: DefaultLayoutPaneID.Debug,
  label: 'Debug',
  icon: 'bug',
  type: LayoutType.Simple,
  areaType: AreaType.Debug,
}

export const featureTreePaneConfig: PaneChild = {
  id: DefaultLayoutPaneID.FeatureTree,
  label: 'Feature Tree',
  type: LayoutType.Splits,
  orientation: 'block',
  sizes: [70, 30],
  icon: 'model',
  children: [
    {
      id: 'operations-list',
      label: 'Feature Tree',
      type: LayoutType.Simple,
      areaType: AreaType.FeatureTree,
    },
    {
      id: 'bodies-list',
      label: 'Bodies',
      type: LayoutType.Simple,
      areaType: AreaType.Bodies,
    },
  ],
}

export const namedViewsPaneConfig: PaneChild = {
  id: DefaultLayoutPaneID.NamedViews,
  label: 'Views',
  type: LayoutType.Simple,
  areaType: AreaType.NamedViews,
  icon: 'namedView',
}

const primaryPane: Layout = {
  id: DefaultLayoutToolbarID.Left,
  label: 'left-toolbar',
  type: LayoutType.Panes,
  side: isMobile() ? 'block-end' : 'inline-start',
  activeIndices: isDesktop() ? [0, 2] : [0],
  sizes: isDesktop() ? [50, 50] : [100],
  splitOrientation: 'block',
  children: [
    ...(isMobile()
      ? [
          {
            id: DefaultLayoutPaneID.Zookeeper,
            label: 'Zookeeper',
            type: LayoutType.Simple,
            areaType: AreaType.Zookeeper,
            icon: 'sparkles',
          } satisfies PaneChild,
        ]
      : []),
    featureTreePaneConfig,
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
    {
      id: DefaultLayoutPaneID.Debug,
      label: 'Debug',
      icon: 'bug',
      type: LayoutType.Simple,
      areaType: AreaType.Debug,
    },
    // Appended, so the indices `activeIndices` refers to do not shift.
    namedViewsPaneConfig,
  ],
  controlBar: {
    type: 'standard',
    actions: [
      ...(isMobile()
        ? ([
            {
              id: 'open-cmd',
              label: 'Open command bar',
              icon: 'command',
              actionType: ActionType.CommandBar,
            },
            {
              id: 'share',
              label: 'Create share link',
              icon: 'link',
              actionType: ActionType.Share,
            },
          ] satisfies Action[])
        : []),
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
}
const modelingPane: Layout = {
  id: 'modeling-scene',
  label: 'Modeling scene',
  type: LayoutType.Simple,
  areaType: AreaType.ModelingScene,
}
const secondaryPane: Layout = {
  id: DefaultLayoutToolbarID.Right,
  label: DefaultLayoutToolbarID.Right,
  type: LayoutType.Panes,
  side: 'inline-end',
  controlBar: { type: 'contributed', id: ZOOKEEPER_PROJECT_DRAWER },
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
}

/**
 * The default layout has:
 * - a left (in LTR languages) sidebar with:
 *   - Feature tree (open)
 *   - code
 *   - variables
 * - the modeling view
 * - a right (in LTR languages) sidebar with:
 *   - Zookeeper
 */
export const defaultLayoutConfig: Layout = {
  id: 'default',
  label: 'root',
  type: LayoutType.Splits,
  orientation: isMobile() ? 'block' : 'inline',
  sizes: isMobile() ? [50, 50] : [20, 50, 30],
  children: isMobile()
    ? [modelingPane, primaryPane]
    : [primaryPane, modelingPane, secondaryPane],
}
