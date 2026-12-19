import { composerLauncher } from '@src/lib/composer/registry/launcher'
import { settingsFacet } from '@src/registry/contracts/settings'
import { composerSettings } from '@src/lib/composer/registry/settings'
import { inputs } from '@src/lib/composer/Inputs'
import { composerInputsFacet } from '@src/lib/composer/registry/contract'
import { contribute } from 'plankton'
import { createElement, lazy } from 'react'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
const Inline = lazy(() => import('@src/lib/composer/Inline'))
export default [
  composerLauncher,
  contribute(settingsFacet, () => composerSettings),
  ...inputs.map((input) => contribute(composerInputsFacet, () => input)),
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
