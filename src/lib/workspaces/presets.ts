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

// Keep the original storage key and version for saved layouts and status bars.
export const legacyHome: Workspace = {
  id: 'home',
  label: 'Legacy Home',
  defaultScope: 'global',
  defaultVersion: 2,
  statusBar,
  layout: {
    kind: 'split',
    id: 'home',
    direction: 'horizontal',
    sizes: [26, 74],
    children: [
      area('home.welcome', 'global'),
      area('home.libraries', 'global'),
    ],
  },
}

export const libraryView: Workspace = {
  id: 'home.library',
  label: 'Libraries',
  defaultScope: 'global',
  defaultVersion: 1,
  statusBar,
  layout: area('home.libraries', 'global'),
}

function dashboard(top: Layout): Layout {
  return {
    kind: 'split',
    id: 'home-dashboard',
    direction: 'vertical',
    sizes: [65.044, 34.956],
    children: [
      top,
      {
        kind: 'split',
        id: 'home-tools',
        direction: 'horizontal',
        sizes: [36.366, 33.155, 30.479],
        children: [
          area('cad', 'global'),
          area('manufacturing', 'global'),
          area('interface', 'global'),
        ],
      },
    ],
  }
}
/** Only fold the original dashboard placements, leaving moved or replaced Areas alone. */
export function homeTools(root: Layout): LayoutLeaf[] {
  if (root.kind === 'area') return []
  if (root.id !== 'home-tools') return root.children.flatMap(homeTools)
  return root.children.filter(
    (item): item is LayoutLeaf =>
      item.kind === 'area' &&
      item.id === item.areaId &&
      ['cad', 'manufacturing', 'interface'].includes(item.areaId)
  )
}

export const home = dashboard({
  kind: 'split',
  id: 'home-chat',
  direction: 'horizontal',
  sizes: [18.918, 81.082],
  children: [
    area('recent-chats', 'global', 'zookeeper.recent'),
    area('composer', 'global', 'home.composer'),
  ],
})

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
  if (preview) children.push(area('modeling-scene', 'file', 'kcl.modeling'))
  return {
    id: 'home.preview',
    label: 'Home',
    defaultScope: 'file',
    defaultVersion: 1,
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
