import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { computed, effect, signal } from '@preact/signals-core'
import { lazy } from 'react'
import { jobNavigation } from '@src/lib/manufacturing/navigation'
import { contribute, factory, provide } from 'plankton'
import { modelingStatusItemsFacet } from '@src/lib/kcl/registry/contract'
import { authService } from '@src/lib/auth/registry/contract'
import type { Layout } from '@src/lib/workspaces/layout'
import type { WorkspaceCandidate } from '@src/lib/workspaces/matching'
import { area } from '@src/lib/workspaces/presets'
import {
  navigationFacet,
  workspaceAreasFacet,
  workspaceDefinitionsFacet,
  type AreaContribution,
} from '@src/lib/workspaces/registry/contract'
import { observeService } from '@src/registry/inputs'
import { createZdsPlugin } from '@src/registry/createZdsPlugin'
import {
  createFactoryAccount,
  type FactoryAccount,
} from '@src/lib/manufacturing/account'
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
    // An organization refresh can temporarily hide the quote without ending its lifetime.
    const session = signal<{
      userId: string
      account: FactoryAccount
      generation: number
    }>()
    let generation = 0
    return {
      items: [provide(factoryService, state)],
      start: () => {
        // A draft owns its source even after the last tab leaves that project.
        const source = computed(
          () => session.value?.account.draft.value.opening
        )
        const stop = effect(() => {
          const opening = source.value
          if (!opening) return
          const release = projects.current.value?.retain(opening)
          if (release instanceof Error) return
          return release
        })
        function clearSession() {
          session.peek()?.account.dispose()
          session.value = undefined
        }
        const release = effect(() => {
          const identity = auth.current.value
          const userId = identity?.user.value?.id
          const organization = identity?.organization
          const prior = session.peek()
          if (!identity || !userId || !identity.isLoggedIn.value) {
            clearSession()
            state.value = {
              message: 'Sign in to submit a Zoo Manufacturing job.',
            }
            return
          }
          if (prior && prior.userId !== userId) clearSession()
          if (organization?.loading.value) {
            state.value = { message: 'Checking your organization…' }
            return
          }
          if (organization?.error.value) {
            state.value = {
              message:
                'Could not verify the delivery account. Reopen Manufacture after reconnecting.',
            }
            return
          }
          const org = organization?.current.value
          if (prior?.userId === userId && prior.account.orgId === org?.id) {
            state.value = prior
            return
          }
          clearSession()
          const account = createFactoryAccount(
            () => auth.current.peek()?.token.peek() ?? '',
            !!org,
            () =>
              auth.current.value?.organization?.current.value?.name ||
              (org ? 'Organization' : 'Personal account'),
            org?.id,
            () => 'account' in state.peek()
          )
          const next = { userId, account, generation: ++generation }
          session.value = next
          state.value = next
          void account.refresh()
        })
        return () => {
          stop()
          release()
          clearSession()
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
      defaultVersion: 1,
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

export const manufacturingNavigation = [
  contribute(navigationFacet, () => jobNavigation),
  contribute(workspaceDefinitionsFacet, manufactureWorkspace),
]

export default createZdsPlugin({
  id: 'factory',
  title: 'Manufacture',
  description:
    'Prepare parts, request a Zoo Manufacturing quote and track jobs.',
  items: [
    [
      account,
      manufacturingNavigation,
      contribute(modelingStatusItemsFacet, () => ({
        id: 'factory.request',
        projectSide: 'hidden' as const,
        side: 'end' as const,
        order: 65,
        Component: lazy(async () => ({
          default: (await import('@src/lib/manufacturing/FactoryShortcut'))
            .FactoryShortcut,
        })),
      })),
      ...areas.map((item) => contribute(workspaceAreasFacet, () => item)),
    ],
  ],
})
