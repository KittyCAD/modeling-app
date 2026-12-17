import type { Layout, LayoutLeaf, Workspace } from '@src/lib/workspaces/layout'
export function area(
  id: string,
  scope: LayoutLeaf['scope'],
  areaId = id,
  collapsed = false
): LayoutLeaf {
  return { kind: 'area', id, scope, areaId, collapsed }
}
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
    {
      kind: 'split',
      id: 'right-toolbar',
      direction: 'vertical',
      sizes: [100],
      children: [area('ttc', 'project')],
    },
  ],
} satisfies Layout

export function designTools(): Layout {
  return {
    kind: 'split',
    id: 'design-tools',
    direction: 'vertical',
    sizes: [44, 14],
    children: [area('analysis', 'project'), area('factory.make', 'project')],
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

export function designLayout(scope: Workspace['defaultScope']): Layout {
  const hasProject = scope !== 'global'
  const content =
    scope === 'file'
      ? [modeling.children[0], modeling.children[1]]
      : [
          hasProject ? files : area('files', 'global', 'factory.files'),
          area('viewer', 'global', 'factory.viewer'),
        ]
  const sidebar = hasProject
    ? [designTools(), area('ttc', 'project')]
    : [area('home.welcome', 'global')]
  return stackDesignFiles({
    kind: 'split',
    id: 'design',
    direction: 'horizontal',
    sizes: hasProject ? [21, 19, 36, 23, 24] : [21, 19, 36, 24],
    children: [area('home.libraries', 'global'), ...content, ...sidebar],
  })
}
