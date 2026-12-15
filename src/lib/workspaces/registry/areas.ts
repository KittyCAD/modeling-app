import type {
  AreaContribution,
  EditorArea,
} from '@src/lib/workspaces/registry/contract'

function surface(
  id: string,
  scope: AreaContribution['scope']
): AreaContribution {
  return { id, scope, bind: (_context, { surfaces }) => surfaces[id] }
}
function editor(id: string, options: EditorArea): AreaContribution {
  return {
    id,
    scope: 'file',
    bind: (_context, factories) => factories.editor?.(options),
  }
}
export const builtInAreas: AreaContribution[] = [
  surface('home.projects', 'global'),
  surface('files', 'project'),
  surface('ttc', 'project'),
  surface('modeling', 'file'),
  editor('codeEditor', {
    mode: 'editors.code',
    icon: 'code',
    shortcut: 'Shift + C',
  }),
  editor('featureTree', {
    mode: 'kcl.feature-tree',
    icon: 'model',
    shortcut: 'Shift + T',
    closeWith: 'feature-tree',
  }),
  editor('bodies', {
    mode: 'kcl.bodies',
    icon: 'model',
    closeWith: 'feature-tree',
  }),
  editor('namedViews', { mode: 'kcl.named-views', icon: 'namedView' }),
  editor('variables', {
    mode: 'kcl.variables',
    icon: 'make-variable',
    shortcut: 'Shift + V',
  }),
  editor('logs', { mode: 'kcl.logs', icon: 'logs', shortcut: 'Shift + L' }),
  editor('debug', { mode: 'kcl.debug', icon: 'bug', shortcut: 'Shift + D' }),
]
