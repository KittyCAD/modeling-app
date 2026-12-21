import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { computed, effect, signal } from '@preact/signals-core'
import { lazy } from 'react'
import { contribute, factory, provide } from 'plankton'
import { modelingStatusItemsFacet } from '@src/lib/kcl/registry/contract'
import { authService } from '@src/lib/auth/registry/contract'
import type { Layout } from '@src/lib/workspaces/layout'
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
  dependencies: {
    auth: observeService(authService),
    projects: observeService(projectSessionService),
  },
  create: ({ auth, projects }) => {
    const state = signal<FactoryState>({
      message: 'Checking Zoo Manufacturing access…',
    })
    // A profile edit replaces the user object without changing the quote owner.
    const userId = computed(() => auth.current.value?.user.value?.id)
    let generation = 0
    return {
      items: [provide(factoryService, state)],
      start: () => {
        // A draft owns its source even after the last tab leaves that project.
        const source = computed(() => {
          const value = state.value
          if ('account' in value) return value.account.draft.value.opening
        })
        const stop = effect(() => {
          const opening = source.value
          if (!opening) return
          const release = projects.current.value?.retain(opening)
          if (release instanceof Error) return
          return release
        })
        const release = effect(() => {
          const identity = auth.current.value
          const organization = identity?.organization
          if (!identity || !userId.value || !identity.isLoggedIn.value)
            state.value = {
              message: 'Sign in to submit a Zoo Manufacturing job.',
            }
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
              org?.name || (org ? 'Organization' : 'Personal account'),
              org?.id
            )
            state.value = { account, generation: ++generation }
            void account.refresh()
            return account.dispose
          }
        })
        return () => {
          stop()
          release()
        }
      },
    }
  },
})

const areas: AreaContribution[] = [
  {
    id: 'manufacturing',
    scope: 'global',
    label: 'Manufacturing',
    icon: 'factory',
    Component: lazy(() => import('@src/lib/manufacturing/ManufacturingJobs')),
  },
  {
    id: 'factory.part',
    Unbound: lazy(async () => ({
      default: (await import('@src/lib/manufacturing/FactoryArea'))
        .GlobalFactoryArea,
    })),
    scope: 'project',
    label: 'New Manufacturing Job',
    icon: 'clipboardCheckmark',
    Component: lazy(async () => ({
      default: (await import('@src/lib/manufacturing/FactoryArea'))
        .ProjectFactoryArea,
    })),
  },
]

// Every placement uses the same Tab, including when it has no file yet.
function manufactureWorkspace(): WorkspaceCandidate {
  const chat = area('ttc', 'project', 'ttc', true)
  const viewer = area('viewer', 'file')
  const browser: Layout = {
    kind: 'split',
    id: 'manufacture-browser',
    direction: 'vertical',
    sizes: [77.356, 22.644],
    children: [area('cad', 'global'), area('files', 'project')],
  }
  const factoryStack: Layout = {
    kind: 'split',
    id: 'factory',
    direction: 'vertical',
    sizes: [50, 50],
    children: [
      area('manufacturing', 'global'),
      area('job', 'project', 'factory.part'),
    ],
  }
  return {
    priority: -1,
    workspace: {
      id: 'manufacture',
      label: 'Manufacture',
      defaultScope: 'global',
      scopes: ['global', 'project', 'file'],
      defaultVersion: 7,
      layout: {
        kind: 'split',
        id: 'manufacture',
        direction: 'horizontal',
        sizes: [70, 30],
        children: [
          {
            kind: 'split',
            id: 'manufacture-content',
            direction: 'horizontal',
            sizes: [20, 26.412, 30.588],
            children: [browser, viewer, factoryStack],
          },
          chat,
        ],
      },
    },
  }
}

export default createZdsPlugin({
  id: 'factory',
  title: 'Manufacture',
  description:
    'Prepare parts, request a Zoo Manufacturing quote and track jobs.',
  items: [
    [
      account,
      contribute(modelingStatusItemsFacet, () => ({
        id: 'factory.request',
        side: 'end' as const,
        order: 65,
        Component: lazy(async () => ({
          default: (await import('@src/lib/manufacturing/FactoryShortcut'))
            .FactoryShortcut,
        })),
      })),
      ...areas.map((item) => contribute(workspaceAreasFacet, () => item)),
      contribute(workspaceDefinitionsFacet, manufactureWorkspace),
    ],
  ],
})
