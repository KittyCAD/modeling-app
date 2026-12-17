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

// The same four columns follow a Design tab as it acquires a project and editor.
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
  return {
    kind: 'split',
    id: 'design',
    direction: 'horizontal',
    sizes: [21, 19, 36, 24],
    children: [area('home.libraries', 'global'), ...content],
  }
}
