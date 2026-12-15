import type { CustomIconName } from '@src/components/CustomIcon'
import { isDesktop } from '@src/lib/isDesktop'
import type { Layout } from '@src/lib/workspaces/layout'
export function area(
  id: string,
  label: string,
  icon: CustomIconName,
  scope: 'global' | 'project' | 'file',
  areaId = id
) {
  return { kind: 'area' as const, id, label, icon, scope, areaId }
}
const files = area('files', 'Project Files', 'folder', 'project')
export function withFiles(main: Layout): Layout {
  return {
    kind: 'split',
    id: 'project-content',
    direction: 'horizontal',
    sizes: [24, 76],
    children: [files, main],
  }
}
export const modeling: Layout = {
  kind: 'split',
  id: 'default',
  direction: 'horizontal',
  sizes: [20, 50, 30],
  children: [
    {
      kind: 'panes',
      id: 'left-toolbar',
      side: 'left',
      open: isDesktop() ? ['feature-tree', 'files'] : ['feature-tree'],
      sizes: isDesktop() ? [50, 50] : [100],
      children: [
        area(
          'feature-tree',
          'Feature Tree',
          'model',
          'file',
          'kcl.feature-tree'
        ),
        area('code', 'Code Editor', 'code', 'file', 'editors.code'),
        files,
        area(
          'variables',
          'Variables',
          'make-variable',
          'file',
          'kcl.variables'
        ),
        area('logs', 'Logs', 'logs', 'file', 'kcl.logs'),
        area('debug', 'Debug', 'bug', 'file', 'kcl.debug'),
        area('named-views', 'Views', 'namedView', 'file', 'kcl.named-views'),
      ],
    },
    area('modeling-scene', 'Modeling scene', 'model', 'file', 'kcl.modeling'),
    {
      kind: 'panes',
      id: 'right-toolbar',
      side: 'right',
      sizes: [100],
      open: ['ttc'],
      children: [area('ttc', 'Zookeeper', 'sparkles', 'project')],
    },
  ],
}
