import { settingsFacet } from '@src/registry/contracts/settings'
import { composerSettings } from '@src/lib/composer/registry/settings'
import { inputs } from '@src/lib/composer/Inputs'
import {
  composerInputsFacet,
  inlineComposerService,
} from '@src/lib/composer/registry/contract'
import { contribute, provide, factory } from 'plankton'
import { createElement, lazy } from 'react'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
const Inline = lazy(() => import('@src/lib/composer/Inline'))
export default [
  factory({
    key: 'composer.inline',
    create() {
      // A project can have more than one visible Composer.
      const forms = new Set<symbol>()
      return {
        items: [
          provide(inlineComposerService, {
            Input: Inline,
            hasOpenForm: () => forms.size > 0,
            registerForm() {
              const id = Symbol()
              forms.add(id)
              return () => {
                forms.delete(id)
              }
            },
          }),
        ],
      }
    },
  }),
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
