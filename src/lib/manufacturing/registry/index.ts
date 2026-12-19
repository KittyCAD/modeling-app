import {
  factoryJobsFacet,
  factoryJobsNoticeFacet,
  libraryProjectWorkspaceFacet,
} from '@src/lib/home/registry/contract'
import { routerService } from '@src/registry/contracts/router'
import { getProjectShellBasePath } from '@src/lib/projectSession/next/routePaths'
import { projectRoute } from '@src/lib/routePaths'
import toast from 'react-hot-toast'
import { confirmDiscard } from '@src/lib/manufacturing/DiscardActions'
import { stepExtension } from '@src/lib/manufacturing/part'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { projectRouteFile } from '@src/lib/projectSession/next/routeEditor'
import { projectWorkspaceHref } from '@src/lib/workspaces/tabs'
import { effect, signal } from '@preact/signals-core'
import { lazy } from 'react'
import { contribute, factory, provide } from 'plankton'
import { modelingStatusItemsFacet } from '@src/lib/kcl/registry/contract'
import { authService } from '@src/lib/auth/registry/contract'
import type { Layout } from '@src/lib/workspaces/layout'
import type { WorkspaceCandidate } from '@src/lib/workspaces/matching'
import { area } from '@src/lib/workspaces/presets'
import {
  navigationFacet,
  projectSwitchGuardService,
  workspaceAreasFacet,
  workspaceDefinitionsFacet,
  type AreaContribution,
} from '@src/lib/workspaces/registry/contract'
import { observeService } from '@src/registry/inputs'
import { createZdsPlugin } from '@src/registry/createZdsPlugin'
import {
  createFactoryAccount,
  hasSubmissionChanges,
} from '@src/lib/manufacturing/account'
import {
  factoryService,
  type FactoryState,
  isManufactureProject,
} from '@src/lib/manufacturing/registry/contract'

const account = factory({
  key: 'factory.account',
  dependencies: {
    auth: observeService(authService),
  },
  create: ({ auth }) => {
    const state = signal<FactoryState>({
      message: 'Checking Zoo Manufacturing access…',
    })
    let generation = 0
    return {
      items: [
        provide(factoryService, state),
        contribute(factoryJobsFacet, () => {
          const value = state.value
          if (!('account' in value)) return []
          return value.account.history.value
            .filter((job) => job.status !== 'Archived')
            .slice(0, 30)
        }),
        contribute(factoryJobsNoticeFacet, () => {
          const value = state.value
          if ('message' in value) return value.message
          if (value.account.loading.value) return 'Loading Manufacturing jobs…'
          if (value.account.failed.value)
            return 'Could not load Manufacturing jobs.'
          return undefined
        }),
        provide(projectSwitchGuardService, {
          beforeSwitch(from, to) {
            const value = state.peek()
            if (!('account' in value)) return
            const { account } = value
            const draft = account.draft.peek()
            if (draft.receipt) return
            const part = draft.parts?.[0] ?? draft.candidate
            if (!part && !hasSubmissionChanges(draft)) return
            const destination = getProjectShellBasePath(to)
            if (!destination || destination === getProjectShellBasePath(from))
              return
            if (part?.project) {
              const { id, root } = part.project
              const owner = projectRoute(
                id
                  ? { type: 'cloud', projectId: id }
                  : { type: 'local', path: root }
              )
              if (destination === owner) return
            }
            if (!account.canReplace(draft)) {
              toast.error(
                'Finish the current manufacturing request before switching projects.'
              )
              return Promise.resolve(undefined)
            }
            if (!hasSubmissionChanges(draft)) {
              account.draft.value = {}
              return
            }
            return confirmDiscard({
              source: part?.source,
              switching: true,
            }).then((discard) => {
              if (!discard) return
              return () => {
                if (state.peek() !== value || !account.canReplace(draft))
                  return false
                account.draft.value = {}
                return true
              }
            })
          },
        }),
      ],
      start: () =>
        effect(() => {
          const identity = auth.current.value
          const organization = identity?.organization
          if (!identity?.user.value || !identity.isLoggedIn.value)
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
        }),
    }
  },
})

function inManufacture(workspace: string) {
  return workspace === 'manufacture' || isManufactureProject(workspace)
}

const areas: AreaContribution[] = [
  {
    id: 'factory.projects',
    availableIn: inManufacture,
    scope: 'global',
    label: 'Projects',
    icon: 'model',
    Component: lazy(() => import('@src/lib/manufacturing/Projects')),
  },
  {
    id: 'factory.job-list',
    availableIn: inManufacture,
    scope: 'global',
    label: 'Manufacturing',
    icon: 'factory',
    Component: lazy(() => import('@src/lib/manufacturing/ManufacturingJobs')),
  },
  {
    id: 'factory.files',
    availableIn: inManufacture,
    fallbackFor: 'files',
    scope: 'global',
    label: 'Project Files',
    icon: 'folder',
    Component: lazy(async () => ({
      default: (await import('@src/lib/manufacturing/EmptyAreas')).EmptyFiles,
    })),
  },
  {
    id: 'factory.viewer',
    availableIn: inManufacture,
    fallbackFor: 'kcl.modeling',
    scope: 'global',
    label: '3D Viewer',
    icon: 'model',
    Component: lazy(async () => ({
      default: (await import('@src/lib/manufacturing/EmptyAreas')).EmptyViewer,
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
]

function manufactureWorkspace(
  id: string,
  scope: 'global' | 'project' | 'file'
): WorkspaceCandidate {
  const hasProject = scope !== 'global'
  const modeling = id === 'manufacture-kcl'
  const chat = hasProject
    ? area('ttc', 'project', 'ttc', true)
    : area('ttc', 'global', 'home.composer', true)
  const viewer = modeling
    ? area('viewer', 'file', 'kcl.modeling')
    : area('viewer', 'global', 'factory.viewer')
  const browser: Layout = {
    kind: 'split',
    id: 'manufacture-browser',
    direction: 'vertical',
    sizes: [77.356, 22.644],
    children: [
      area('cad', 'global', 'factory.projects'),
      hasProject
        ? area('files', 'project')
        : area('files', 'global', 'factory.files'),
    ],
  }
  const factoryStack: Layout = {
    kind: 'split',
    id: 'factory',
    direction: 'vertical',
    sizes: [50, 50],
    children: [
      area('manufacturing', 'global', 'factory.job-list'),
      hasProject
        ? area('job', 'project', 'factory.part')
        : area('job', 'global', 'factory.jobs'),
    ],
  }
  return {
    priority: -1,
    workspace: {
      id,
      globalId: 'manufacture',
      label: 'Manufacture',
      defaultScope: scope,
      defaultVersion: 5,
      fileRules: modeling
        ? [{ kind: 'extension', extension: '.kcl' }]
        : undefined,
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

const workspaces = [
  manufactureWorkspace('manufacture', 'global'),
  manufactureWorkspace('manufacture-project', 'project'),
  manufactureWorkspace('manufacture-kcl', 'file'),
]

const otherFile = manufactureWorkspace('manufacture-file', 'file')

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
          // STEP opens portal guidance. Keep support files browsable in Manufacture.
          const search = router.current.value?.location.value.search
          return (
            stepExtension.test(tab.file.path) ||
            isManufactureProject(new URLSearchParams(search).get('workspace'))
          )
        },
      })),
      contribute(libraryProjectWorkspaceFacet, () => {
        const search = router.current.value?.location.value.search
        const id = new URLSearchParams(search).get('workspace')
        return id && inManufacture(id) ? 'manufacture-project' : undefined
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
  description:
    'Prepare parts, request a Zoo Manufacturing quote and track jobs.',
  items: [
    [
      account,
      navigation,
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
      contribute(workspaceDefinitionsFacet, () => workspaces),
    ],
  ],
})
