import type { ModelingConfig } from '@src/lib/kcl/modeling/preview'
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
  start: [
    { kind: 'launcher', areaType: 'activity', companionId: 'activity.unread' },
  ],
  end: [],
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
          { ...area('interface', 'global'), config: { intro: true } },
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

export const recentChats = {
  ...area('recent-chats', 'global', 'zookeeper.recent', true),
  autoCollapse: true,
}

export const home = dashboard({
  kind: 'split',
  id: 'home-chat',
  direction: 'horizontal',
  sizes: [18.918, 81.082],
  children: [
    { ...recentChats, autoCollapse: 'hide' },
    area('composer', 'global', 'home.composer'),
  ],
})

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
      config: { preview: true } satisfies ModelingConfig,
    })
  return {
    id: 'home.preview',
    globalId: 'home.dashboard',
    statusBar,
    label: 'Home',
    defaultScope: 'file',
    defaultVersion: 2,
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

// Keep each Modeling pane paired with its weight when Files moves to the browser.
function designToolbar(node: Layout): Layout {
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
      if (child.kind !== 'area' || !child.collapsed) return true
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

// Only move the default Files placement from the Project or Modeling layout.
export function stackDesignFiles(content: Layout): Layout {
  const libraries = area('home.libraries', 'global')
  const root: Layout = {
    kind: 'split',
    id: 'design',
    direction: 'horizontal',
    sizes: [21, 79],
    children: [libraries, content],
  }
  if (
    content.kind !== 'split' ||
    content.direction !== 'horizontal' ||
    (content.id !== 'default' && content.id !== 'project-content')
  )
    return root
  const [column] = content.children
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
    entry.areaId !== 'files'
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
    children[0] = designToolbar({
      ...column,
      children: column.children.filter((item) => item !== entry),
      sizes: column.sizes.filter((_, i) => i !== 2),
    })
  } else {
    if (!children[1]) return root
    sizes[1] += sizes[0]
    sizes.shift()
    children.shift()
  }
  return { ...root, children: [browser, { ...content, children, sizes }] }
}

// Keep the same columns before and after the first model opens. A starter
// occupies the placement only until its project or editor can supply the tool.
export function designLayout(
  scope: Workspace['defaultScope'] | 'code'
): Layout {
  const hasProject = scope !== 'global'
  const kcl = scope === 'file'
  const toolbar = [
    area('feature-tree', 'file', 'kcl.feature-tree'),
    area('named-views', 'file', 'kcl.named-views', true),
  ]
  if (scope !== 'code') toolbar.push(area('code', 'file', 'editors.code', true))
  if (kcl) toolbar.push(area('debug', 'file', 'kcl.debug', true))

  return {
    kind: 'split',
    id: 'design',
    direction: 'horizontal',
    sizes: [21, 19, 36, 24],
    children: [
      {
        kind: 'split',
        id: 'design-browser',
        direction: 'vertical',
        sizes: [50, 50],
        children: [area('home.libraries', 'global'), files],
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
          : area('viewer', 'file', 'viewer'),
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
