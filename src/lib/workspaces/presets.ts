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
    statusBar,
    label: 'Home',
    defaultScope: 'file',
    defaultVersion: 1,
    layout: dashboard({
      kind: 'split',
      id: 'home-preview',
      direction: 'horizontal',
      sizes: preview ? [20, 35, 45] : [22, 78],
      children,
    }),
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
const projectChat: Layout = {
  kind: 'split',
  id: 'right-toolbar',
  direction: 'vertical',
  sizes: [32, 68],
  children: [recentChats, area('ttc', 'project')],
}
export const modeling = {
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
    projectChat,
  ],
} satisfies Layout

export function designToolAreas(hasProject: boolean) {
  return hasProject
    ? [
        area('analysis', 'project', 'analysis', true),
        area('factory.make', 'project', 'factory.make', true),
      ]
    : [
        area('analysis', 'global', 'home.analysis', true),
        area('factory.make', 'global', 'home.manufacture', true),
      ]
}

export function designTools(hasProject = true): Layout {
  return {
    kind: 'split',
    id: 'design-tools',
    direction: 'vertical',
    sizes: [44, 14],
    children: designToolAreas(hasProject),
  }
}

// The v6 toolbar follows the Files move. Keep each pane paired with its weight.
export function designToolbar(node: Layout, version = 6): Layout {
  if (
    node.kind !== 'split' ||
    node.id !== 'left-toolbar' ||
    node.direction !== 'vertical'
  )
    return node
  const order = node.children
    .map((_, index) => index)
    .filter((index) => {
      const child = node.children[index]
      if (version >= 7 || child.kind !== 'area' || !child.collapsed) return true
      if (
        index === 2 &&
        child.id === 'variables' &&
        child.areaId === 'kcl.variables'
      )
        return false
      if (index === 3 && child.id === 'logs' && child.areaId === 'kcl.logs')
        return false
      return true
    })

  const code = node.children[1]
  const last = node.children.length - 1
  const views = node.children[last]
  if (
    code?.kind === 'area' &&
    code.id === 'code' &&
    code.areaId === 'editors.code' &&
    views?.kind === 'area' &&
    views.id === 'named-views' &&
    views.areaId === 'kcl.named-views'
  ) {
    order.pop()
    order.splice(1, 0, last)
  }
  return {
    ...node,
    children: order.map((index) => node.children[index]),
    sizes: order.map((index) => node.sizes[index]),
  }
}

// Design originally kept Files in the next column or in the modeling toolbar.
// Only move those placements so a rearranged sidebar stays as the user left it.
export function stackDesignFiles(root: Layout): Layout {
  if (
    root.kind !== 'split' ||
    root.id !== 'design' ||
    root.direction !== 'horizontal'
  )
    return root
  const [libraries, second] = root.children
  if (libraries?.kind !== 'area' || libraries.areaId !== 'home.libraries')
    return root

  // Tabs from before Design keep the original editor nested beside Libraries.
  const nested =
    root.children.length === 2 &&
    second?.kind === 'split' &&
    second.direction === 'horizontal' &&
    (second.id === 'default' || second.id === 'project-content')
  const content = nested ? second : root
  const index = nested ? 0 : 1
  const column = content.children[index]
  if (
    !column ||
    (column.kind === 'split' &&
      (column.id !== 'left-toolbar' || column.direction !== 'vertical'))
  )
    return root
  const entry = column.kind === 'split' ? column.children[2] : column
  if (
    entry?.kind !== 'area' ||
    entry.id !== 'files' ||
    (entry.areaId !== 'files' && entry.areaId !== 'factory.files')
  )
    return root
  const browser: Layout = {
    kind: 'split',
    id: 'design-browser',
    direction: 'vertical',
    sizes: [50, 50],
    children: [libraries, entry],
  }
  const children = [...content.children]
  const sizes = [...content.sizes]
  if (column.kind === 'split') {
    children[index] = designToolbar({
      ...column,
      children: column.children.filter((item) => item !== entry),
      sizes: column.sizes.filter((_, i) => i !== 2),
    })
  } else {
    if (!children[index + 1]) return root
    sizes[index + 1] += sizes[index]
    sizes.splice(index, 1)
    children.splice(index, 1)
  }
  if (nested)
    return { ...root, children: [browser, { ...content, children, sizes }] }
  children[0] = browser
  return { ...root, children, sizes }
}

// Keep the same columns before and after the first model opens. A starter
// occupies the placement only until its project or editor can supply the tool.
export function designLayout(
  scope: Workspace['defaultScope'] | 'code'
): Layout {
  const hasProject = scope !== 'global'
  const kcl = scope === 'file'
  const toolbar = [
    kcl
      ? area('feature-tree', 'file', 'kcl.feature-tree')
      : area('feature-tree', 'global', 'home.feature-tree'),
    kcl
      ? area('named-views', 'file', 'kcl.named-views', true)
      : area('named-views', 'global', 'home.named-views', true),
  ]
  if (kcl) {
    toolbar.push(area('code', 'file', 'editors.code', true))
    toolbar.push(area('debug', 'file', 'kcl.debug', true))
  } else if (scope !== 'code') {
    toolbar.push(area('code', 'global', 'home.code', true))
  }

  return {
    kind: 'split',
    id: 'design',
    direction: 'horizontal',
    sizes: [21, 19, 36, 23, 24],
    children: [
      {
        kind: 'split',
        id: 'design-browser',
        direction: 'vertical',
        sizes: [50, 50],
        children: [
          area('home.libraries', 'global'),
          hasProject ? files : area('files', 'global', 'factory.files'),
        ],
      },
      {
        kind: 'split',
        id: 'left-toolbar',
        direction: 'vertical',
        sizes: toolbar.map(() => 50),
        children: toolbar,
      },
      kcl
        ? area('modeling-scene', 'file', 'kcl.modeling')
        : scope === 'code'
          ? area('codeEditor', 'file', 'editors.code')
          : area('viewer', 'global', 'factory.viewer'),
      designTools(hasProject),
      hasProject
        ? projectChat
        : {
            kind: 'split',
            id: 'design-start',
            direction: 'vertical',
            sizes: [40, 60],
            children: [
              area('ttc', 'global', 'home.composer'),
              area('home.welcome', 'global'),
            ],
          },
    ],
  }
}
