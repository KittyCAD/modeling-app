import { effect, signal } from '@preact/signals-core'
import { lazy } from 'react'
import { contribute, factory, provide } from 'plankton'
import { appHeaderEndItemsFacet } from '@src/lib/appHeader/registry/contract'
import { FactoryShortcut } from '@src/lib/manufacturing/FactoryShortcut'
import { authService } from '@src/lib/auth/registry/contract'
import {
  factoryJobsFacet,
  factoryJobsNoticeFacet,
} from '@src/lib/home/registry/contract'
import { withProjectShellFeature } from '@src/lib/projectSession/next/feature'
import type { WorkspaceCandidate } from '@src/lib/workspaces/matching'
import { area } from '@src/lib/workspaces/presets'
import {
  workspaceAreasFacet,
  workspaceDefinitionsFacet,
  type AreaContribution,
} from '@src/lib/workspaces/registry/contract'
import { observeService } from '@src/registry/inputs'
import { createZdsPlugin } from '@src/registry/createZdsPlugin'
import { createFactoryAccount } from '@src/lib/manufacturing/account'
import {
  factoryService,
  type FactoryState,
} from '@src/lib/manufacturing/registry/contract'

const account = factory({
  key: 'factory.account',
  dependencies: { auth: observeService(authService) },
  create: ({ auth }) => {
    const state = signal<FactoryState>({ message: 'Checking Factory access…' })
    let generation = 0
    return {
      items: [
        provide(factoryService, state),
        contribute(factoryJobsNoticeFacet, () => {
          const value = state.value
          if ('message' in value) return value.message
          if (value.account.loading.value) return 'Loading Factory jobs…'
          if (value.account.failed.value) return 'Could not load Factory jobs.'
          return undefined
        }),
        contribute(factoryJobsFacet, () => {
          const value = state.value
          return 'account' in value ? value.account.jobs.value : []
        }),
      ],
      start: () =>
        effect(() => {
          const identity = auth.current.value
          const organization = identity?.organization
          if (!identity?.user.value || !identity.isLoggedIn.value)
            state.value = { message: 'Sign in to submit a Factory job.' }
          else if (organization?.loading.value)
            state.value = { message: 'Checking your organization…' }
          else if (organization?.error.value)
            state.value = {
              message:
                'Could not verify the delivery account. Reopen Manufacture after reconnecting.',
            }
          else {
            const org = organization?.current.value
            const account = createFactoryAccount(
              identity.token.value,
              !!org,
              org?.name || (org ? 'Organization' : 'Personal account')
            )
            state.value = { account, generation: ++generation }
            void account.refresh()
            return account.dispose
          }
        }),
    }
  },
})

const areas: AreaContribution[] = [
  {
    id: 'factory.jobs',
    scope: 'global',
    label: 'Factory jobs',
    icon: 'clipboardCheckmark',
    Component: lazy(async () => ({
      default: (await import('@src/lib/manufacturing/FactoryArea'))
        .GlobalFactoryArea,
    })),
  },
  {
    id: 'factory.part',
    scope: 'project',
    label: 'Project part',
    icon: 'model',
    Component: lazy(async () => ({
      default: (await import('@src/lib/manufacturing/FactoryArea'))
        .ProjectFactoryArea,
    })),
  },
]

const workspaces: WorkspaceCandidate[] = [
  {
    priority: -1,
    workspace: {
      id: 'manufacture',
      label: 'Manufacture',
      defaultScope: 'global',
      defaultVersion: 1,
      layout: area('factory.jobs', 'global'),
    },
  },
  {
    priority: -1,
    workspace: {
      id: 'manufacture-project',
      label: 'Manufacture',
      defaultScope: 'project',
      defaultVersion: 1,
      layout: area('factory.part', 'project'),
    },
  },
  {
    priority: -1,
    workspace: {
      id: 'manufacture-kcl',
      label: 'Manufacture',
      defaultScope: 'file',
      defaultVersion: 1,
      fileRules: [{ kind: 'extension', extension: '.kcl' }],
      layout: {
        kind: 'split',
        id: 'manufacture',
        direction: 'horizontal',
        sizes: [57, 43],
        children: [
          {
            kind: 'split',
            id: 'part',
            direction: 'vertical',
            sizes: [68, 32],
            children: [
              area('kcl.modeling', 'file'),
              area('editors.code', 'file'),
            ],
          },
          area('factory.part', 'project'),
        ],
      },
    },
  },
]

export default createZdsPlugin({
  id: 'factory',
  title: 'Manufacture',
  description: 'Prepare a part, request a Factory quote and track jobs.',
  items: [
    withProjectShellFeature(
      [
        account,
        contribute(appHeaderEndItemsFacet, () => ({
          id: 'factory.request',
          order: 750,
          Component: FactoryShortcut,
        })),
        ...areas.map((item) => contribute(workspaceAreasFacet, () => item)),
        contribute(workspaceDefinitionsFacet, () => workspaces),
      ],
      'factory.areas'
    ),
  ],
})
