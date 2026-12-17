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

export function designTools(chat: Layout = area('ttc', 'project')): Layout {
  return {
    kind: 'split',
    id: 'design-tools',
    direction: 'vertical',
    sizes: [44, 14, 42],
    children: [
      area('analysis', 'project'),
      area('factory.make', 'project'),
      chat,
    ],
  }
}

// Only retire the original collapsed rows. Keep expanded, moved or added Areas.
export function designToolbar(node: Layout): Layout {
  if (
    node.kind !== 'split' ||
    node.id !== 'left-toolbar' ||
    node.direction !== 'vertical'
  )
    return node
  const keep = (_: unknown, index: number) => {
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
  }
  return {
    ...node,
    children: node.children.filter(keep),
    sizes: node.sizes.filter(keep),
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
      ? [modeling.children[0], modeling.children[1], designTools()]
      : [
          hasProject ? files : area('files', 'global', 'factory.files'),
          area('viewer', 'global', 'factory.viewer'),
          hasProject ? designTools() : area('home.welcome', 'global'),
        ]
  return stackDesignFiles({
    kind: 'split',
    id: 'design',
    direction: 'horizontal',
    sizes: [21, 19, 36, 24],
    children: [area('home.libraries', 'global'), ...content],
  })
}
