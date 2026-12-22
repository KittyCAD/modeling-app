import { contribute } from 'plankton'
import { createElement, lazy } from 'react'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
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
]
