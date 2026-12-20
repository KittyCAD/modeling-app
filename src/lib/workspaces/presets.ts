import type { Layout, LayoutLeaf, Workspace } from '@src/lib/workspaces/layout'
export function area(
  id: string,
  scope: LayoutLeaf['scope'],
  areaId = id,
  collapsed = false
): LayoutLeaf {
  return { kind: 'area', id, scope, areaId, collapsed }
}
export const statusBar = {
  start: [],
  end: [
    { kind: 'launcher', areaType: 'activity', companionId: 'activity.unread' },
  ],
  hidden: [],
} as const

export const libraryView: Workspace = {
  id: 'home.library',
  label: 'Libraries',
  defaultScope: 'global',
  defaultVersion: 1,
  statusBar,
  layout: area('home.libraries', 'global'),
}

export const recentChats = {
  ...area('recent-chats', 'global', 'zookeeper.recent', true),
  autoCollapse: true,
}
export const homeComposer: Workspace = {
  id: 'home.composer',
  label: 'Home',
  defaultScope: 'global',
  defaultVersion: 2,
  layout: {
    kind: 'split',
    id: 'home-chat',
    direction: 'horizontal',
    sizes: [22, 78],
    children: [recentChats, area('home.composer', 'global')],
  },
}
function projectHome(preview: boolean): Workspace {
  const children = [recentChats, area('ttc', 'project')]
  if (preview)
    children.push({
      ...area('modeling-scene', 'file', 'kcl.modeling'),
      config: { preview: true },
    })
  return {
    id: 'home.preview',
    label: 'Home',
    defaultScope: 'file',
    defaultVersion: 2,
    layout: {
      kind: 'split',
      id: 'home-preview',
      direction: 'horizontal',
      sizes: preview ? [20, 35, 45] : [22, 78],
      children,
    },
  }
}
export const newProjectHome = projectHome(false)
export const homePreview = projectHome(true)
const files = area('files', 'project')
export function withFiles(main: Layout): Layout {
  return {
    kind: 'split',
    id: 'project-content',
    direction: 'horizontal',
    sizes: [24, 76],
    children: [files, main],
  }
}
export function withProjectDrawer(content: Layout): Layout {
  return {
    kind: 'split',
    id: 'project-and-drawer',
    direction: 'horizontal',
    sizes: [86, 14],
    children: [
      content,
      area('project-drawer', 'global', 'zookeeper.projectDrawer'),
    ],
  }
}
export const modeling: Layout = {
  kind: 'split',
  id: 'default',
  direction: 'horizontal',
  sizes: [20, 50, 30],
  children: [
    {
      kind: 'split',
      id: 'left-toolbar',
      direction: 'vertical',
      sizes: [50, 50, 50, 50, 50, 50, 50],
      children: [
        area('feature-tree', 'file', 'kcl.feature-tree'),
        area('code', 'file', 'editors.code', true),
        files,
        area('variables', 'file', 'kcl.variables', true),
        area('logs', 'file', 'kcl.logs', true),
        area('debug', 'file', 'kcl.debug', true),
        area('named-views', 'file', 'kcl.named-views', true),
      ],
    },
    area('modeling-scene', 'file', 'kcl.modeling'),
    {
      kind: 'split',
      id: 'right-toolbar',
      direction: 'vertical',
      sizes: [32, 68],
      children: [recentChats, area('ttc', 'project')],
    },
  ],
}
