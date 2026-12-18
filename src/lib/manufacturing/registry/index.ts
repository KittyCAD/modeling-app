import { routerService } from '@src/registry/contracts/router'
import { partExtension } from '@src/lib/manufacturing/part'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { projectRouteFile } from '@src/lib/projectSession/next/routeEditor'
import { projectWorkspaceHref } from '@src/lib/workspaces/tabs'
import { effect, signal } from '@preact/signals-core'
import { lazy } from 'react'
import { contribute, factory, provide } from 'plankton'
import { appHeaderEndItemsFacet } from '@src/lib/appHeader/registry/contract'
import { FactoryShortcut } from '@src/lib/manufacturing/FactoryShortcut'
import { authService } from '@src/lib/auth/registry/contract'
import {
  factoryJobsFacet,
  libraryProjectWorkspaceFacet,
  factoryJobsNoticeFacet,
} from '@src/lib/home/registry/contract'
import { withProjectShellFeature } from '@src/lib/projectSession/next/feature'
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
    id: 'factory.history',
    scope: 'global',
    label: 'Recent Jobs',
    icon: 'clipboardCheckmark',
    Component: lazy(async () => ({
      default: (await import('@src/lib/manufacturing/RecentJobs')).RecentJobs,
    })),
  },
  {
    id: 'factory.jobs',
    fallbackFor: 'factory.part',
    scope: 'global',
    label: 'New Manufacturing Job',
    icon: 'clipboardCheckmark',
    Component: lazy(async () => ({
      default: (await import('@src/lib/manufacturing/FactoryArea'))
        .GlobalFactoryArea,
    })),
  },
  {
    id: 'factory.part',
    scope: 'project',
    label: 'New Manufacturing Job',
    icon: 'clipboardCheckmark',
    Component: lazy(async () => ({
      default: (await import('@src/lib/manufacturing/FactoryArea'))
        .ProjectFactoryArea,
    })),
  },
  {
    id: 'factory.make',
    label: 'Manufacture',
    scope: 'project',
    icon: 'clipboardCheckmark',
    Component: lazy(async () => ({
      default: (await import('@src/lib/manufacturing/FactoryArea'))
        .ProjectMakePartArea,
    })),
  },
  {
    id: 'home.manufacture',
    fallbackFor: 'factory.make',
    scope: 'global',
    label: 'Manufacture',
    icon: 'clipboardCheckmark',
    Component: lazy(async () => ({
      default: (await import('@src/lib/manufacturing/FactoryArea'))
        .GlobalMakePartArea,
    })),
  },
]

function manufactureWorkspace(
  id: string,
  scope: 'global' | 'project' | 'file'
): WorkspaceCandidate {
  const hasProject = scope !== 'global'
  const modeling = id === 'manufacture-kcl'
  const guide = hasProject
    ? area('guide', 'project', 'assembly-guide')
    : area('guide', 'global', 'assembly-guide.start')
  const chat = area('ttc', 'project', 'ttc', true)
  const viewer = modeling
    ? area('viewer', 'file', 'kcl.modeling')
    : area('viewer', 'global', 'factory.viewer')
  const browser: Layout = {
    kind: 'split',
    id: 'manufacture-browser',
    direction: 'vertical',
    sizes: hasProject ? [77.356, 22.644] : [50, 50],
    children: hasProject
      ? [area('cad', 'global'), area('files', 'project')]
      : [
          area('home.libraries', 'global'),
          area('files', 'global', 'factory.files'),
        ],
  }
  const factoryStack: Layout = {
    kind: 'split',
    id: 'factory',
    direction: 'vertical',
    sizes: hasProject ? [50, 50] : [68, 32],
    children: hasProject
      ? [
          area('manufacturing', 'global'),
          area('job', 'project', 'factory.part'),
        ]
      : [
          area('job', 'global', 'factory.jobs'),
          area('history', 'global', 'factory.history'),
        ],
  }
  return {
    priority: -1,
    workspace: {
      id,
      label: 'Manufacture',
      defaultScope: scope,
      defaultVersion: 5,
      optionalAreas: hasProject ? [guide, chat] : [guide],
      fileRules: modeling
        ? [{ kind: 'extension', extension: '.kcl' }]
        : undefined,
      layout: {
        kind: 'split',
        id: 'manufacture',
        direction: 'horizontal',
        sizes: hasProject ? [70, 30] : [20, 32, 23, 25],
        children: hasProject
          ? [
              {
                kind: 'split',
                id: 'manufacture-content',
                direction: 'horizontal',
                sizes: [20, 26.412, 30.588],
                children: [browser, viewer, factoryStack],
              },
              chat,
            ]
          : [browser, viewer, guide, factoryStack],
      },
    },
  }
}

const workspaces = [
  manufactureWorkspace('manufacture', 'global'),
  manufactureWorkspace('manufacture-project', 'project'),
  manufactureWorkspace('manufacture-kcl', 'file'),
]

const otherFile = manufactureWorkspace('manufacture-file', 'file')
function isManufactureProject(id: string | null) {
  return (
    id === 'manufacture-project' ||
    id === 'manufacture-kcl' ||
    id === 'manufacture-file'
  )
}

// A project link can resolve to its default file or to the project itself.
// Keep the browser in Manufacture when the Files Area changes the binding.
const navigation = factory({
  key: 'factory.navigation',
  dependencies: {
    projects: observeService(projectSessionService),
    router: observeService(routerService),
  },
  create: ({ projects, router }) => ({
    items: [
      contribute(workspaceDefinitionsFacet, () => ({
        ...otherFile,
        matches({ tab }) {
          if (tab.scope !== 'file' || /\.kcl$/i.test(tab.file.path))
            return false
          // Allow browsing support files without offering Manufacture for unrelated documents.
          const search = router.current.value?.location.value.search
          return (
            partExtension.test(tab.file.path) ||
            isManufactureProject(new URLSearchParams(search).get('workspace'))
          )
        },
      })),
      contribute(libraryProjectWorkspaceFacet, () => {
        const search = router.current.value?.location.value.search
        const id = new URLSearchParams(search).get('workspace')
        return id === 'manufacture' || isManufactureProject(id)
          ? 'manufacture-project'
          : undefined
      }),
      contribute(navigationFacet, () => ({
        read(url) {
          const workspace = url.searchParams.get('workspace')
          if (!isManufactureProject(workspace)) return
          const file = url.searchParams.get('file')
          const project = projects.current.value?.currentProject.value
          const resolved =
            file === null && project
              ? projectRouteFile({ file, workspace }, project)
              : undefined
          const path =
            file ?? (resolved instanceof Error ? undefined : resolved?.relative)
          return {
            file,
            workspace: !path
              ? 'manufacture-project'
              : /\.kcl$/i.test(path)
                ? 'manufacture-kcl'
                : 'manufacture-file',
          }
        },
        publish: projectWorkspaceHref,
      })),
    ],
  }),
})

export default createZdsPlugin({
  id: 'factory',
  title: 'Manufacture',
  description: 'Prepare a part, request a Factory quote and track jobs.',
  items: [
    withProjectShellFeature(
      [
        account,
        navigation,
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
