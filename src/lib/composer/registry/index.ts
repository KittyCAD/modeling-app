import { contribute } from 'plankton'
import { createElement, lazy } from 'react'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
import { keymapEventOwnersFacet } from '@src/registry/contracts/keymap'
const Inline = lazy(() => import('@src/lib/composer/Inline'))
export default [
  contribute(workspaceAreasFacet, () => ({
    id: 'composer',
    scope: 'global' as const,
    label: 'Composer',
    icon: 'command' as const,
    Component: () =>
      createElement(
        'div',
        {
          className:
            'flex h-full items-center justify-center overflow-auto p-4',
        },
        createElement(Inline)
      ),
  })),
  contribute(keymapEventOwnersFacet, () => ({
    id: 'composer.history',
    scope: 'composer.history.focused',
    owns(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return false
      const key = event.key.toLowerCase()
      if (key !== 'z' && (key !== 'y' || event.shiftKey)) return false
      // Composer uses CodeMirror, but its history belongs to the input.
      const target = event.composedPath()[0] ?? event.target
      return (
        target instanceof Element &&
        target.closest('[data-composer-editor]') !== null
      )
    },
  })),
]
