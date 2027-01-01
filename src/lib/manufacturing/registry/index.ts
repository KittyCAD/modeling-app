import {
  projectBehaviorsFacet,
  zookeeperQuickPromptService,
} from '@src/lib/zookeeper/next/registry/contract'
import {
  commandsFacet,
  GLOBAL_COMMAND_SCOPES,
} from '@src/registry/contracts/commands'
import { deferOperation } from '@src/lib/commands/operation'
import {
  preparationPlan,
  preparationIssue,
} from '@src/lib/manufacturing/preparationPlan'
import { isPending } from '@src/lib/manufacturing/draft'
import {
  type OpenProjectSession,
  projectSessionService,
} from '@src/lib/projectSession/next/contract'
import { computed, effect, signal, untracked } from '@preact/signals-core'
import { lazy } from 'react'
import { jobNavigation } from '@src/lib/manufacturing/navigation'
import { contribute, factory, provide } from 'plankton'
import { modelingStatusItemsFacet } from '@src/lib/kcl/registry/contract'
import { authService } from '@src/lib/auth/registry/contract'
import { openAndRevealArea } from '@src/lib/workspaces/automation'
import toast from 'react-hot-toast'
import type { Arrangement } from '@src/lib/workspaces/layout'
import type { WorkspaceCandidate } from '@src/lib/workspaces/matching'
import { area } from '@src/lib/workspaces/presets'
import {
  workspaceTabsService,
  navigationFacet,
  workspaceAreasFacet,
  workspaceDefinitionsFacet,
  type AreaContribution,
} from '@src/lib/workspaces/registry/contract'
import { observe, observeService } from '@src/registry/inputs'
import { createZdsPlugin } from '@src/registry/createZdsPlugin'
import {
  createFactoryAccount,
  hasSubmissionChanges,
  type FactoryAccount,
} from '@src/lib/manufacturing/account'
import {
  createJobView,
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
    const view = createJobView()
    const state = signal<FactoryState>({
      view,
      message: 'Checking Zoo Manufacturing access…',
    })
    // An organization refresh can temporarily hide the quote without ending its lifetime.
    const session = signal<{
      view: typeof view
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
          if (session.peek()) view.close()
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
              view,
              message: 'Sign in to submit a Zoo Manufacturing job.',
            }
            return
          }
          if (prior && prior.userId !== userId) clearSession()
          if (organization?.loading.value) {
            state.value = { view, message: 'Checking your organization…' }
            return
          }
          if (organization?.error.value) {
            state.value = {
              view,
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
          const next = { view, userId, account, generation: ++generation }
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
]

// Every placement uses the same Tab, including when it has no file yet.
function manufactureWorkspace(): WorkspaceCandidate {
  return {
    priority: -1,
    workspace: {
      id: 'manufacture',
      label: 'Manufacture',
      defaultScope: 'global',
      scopes: ['global', 'project'],
      defaultVersion: 2,
      layout: {
        kind: 'split',
        id: 'manufacture',
        direction: 'horizontal',
        sizes: [26, 34, 40],
        children: [
          area('cad', 'global'),
          area('viewer', 'file'),
          area('manufacturing', 'global'),
        ],
      },
    },
  }
}

// Remember selections per arrangement so layout edits and tab switches never
// reopen a pane the user just removed. The arrangement owns the actual panes.
const browsing = factory({
  key: 'factory.browsing',
  dependencies: {
    tabs: observeService(workspaceTabsService),
    choices: observe(workspaceAreasFacet),
    manufacturing: observeService(factoryService),
  },
  create: ({ tabs, choices, manufacturing }) => ({
    start() {
      const seen = new WeakMap<
        Arrangement,
        { opening?: OpenProjectSession; file?: string }
      >()
      let jobTab: { id: string; href: string } | undefined
      return effect(() => {
        const lastJob = jobTab
        jobTab = undefined
        const store = tabs.current.value
        const active = store?.selection.value
        if (!active || active.workspace.id !== 'manufacture') return
        const tab = store?.items.value.find((t) => t.id === active.tabId)
        // History can restore job details without invoking the open-job action.
        // Dismiss only this tab's form. Its draft still belongs to the account.
        if (
          tab?.scope === 'global' &&
          tab.resource?.kind === 'manufacturing.job'
        ) {
          const view = manufacturing.current.value?.value.view
          // A refresh of the same job can arrive while Revise job is opening the form.
          jobTab = tab
          if (lastJob?.id === tab.id && lastJob.href === tab.href) return
          if (view?.target.peek()?.tabId === tab.id) view.close()
          return
        }
        if (!tab || tab.scope === 'global' || tab.opening.signal.aborted) return
        const { arrangement, fileAreas } = active
        const previous = seen.get(arrangement)
        const contributions = choices.value
        const files = contributions.find((a) => a.id === 'files')
        const viewer = contributions.find((a) => a.id === 'viewer')
        const projectChanged = previous?.opening !== tab.opening
        const file =
          fileAreas?.some((a) => a.id === 'viewer') && viewer
            ? tab.file
            : undefined
        const fileChanged = projectChanged || previous?.file !== file
        untracked(() => {
          if (projectChanged && previous?.opening) {
            const state = manufacturing.current.value?.value
            if (
              state &&
              'account' in state &&
              state.view.target.value?.tabId === tab.id
            ) {
              const draft = state.account.draft.value
              if (hasSubmissionChanges(draft) || draft.parts?.some(isPending)) {
                state.view.close()
              }
            }
          }
          if (projectChanged && files) {
            const result = openAndRevealArea(arrangement, files, {
              below: 'cad',
            })
            if (result instanceof Error) toast.error(result.message)
          }
          if (fileChanged && file && viewer) {
            const result = openAndRevealArea(arrangement, viewer, {
              afterColumn: 'files',
            })
            if (result instanceof Error) toast.error(result.message)
          }
        })
        seen.set(arrangement, {
          opening: files ? tab.opening : undefined,
          file,
        })
      })
    },
  }),
})
// Keep the address recognizable while the optional workspace is disabled.
const jobAddress = contribute(navigationFacet, () => jobNavigation)
const workspace = contribute(workspaceDefinitionsFacet, manufactureWorkspace)
export const manufacturingNavigation = [jobAddress, workspace]

const manufacturing = createZdsPlugin({
  id: 'factory',
  title: 'Manufacture',
  description:
    'Prepare parts, request a Zoo Manufacturing quote and track jobs.',
  items: [
    [
      account,
      browsing,
      factory({
        dependencies: {
          prompts: observeService(zookeeperQuickPromptService),
          manufacturing: observeService(factoryService),
          projects: observeService(projectSessionService),
        },
        create({ prompts, manufacturing, projects }) {
          const label = 'Plan for manufacturing'
          function plan(opening: OpenProjectSession) {
            const target = prompts.current.value?.forProject(opening)
            if (!target) return
            const state = manufacturing.current.value?.value
            const project = opening.project.value
            const entry =
              state && 'account' in state
                ? preparationIssue(state.account.draft.value, {
                    root: project.contents.path,
                    id: project.storage?.projectId,
                  })
                : undefined
            return {
              suggestion: entry ? { target: entry, priority: 50 } : undefined,
              run() {
                const issue = target.ask(preparationPlan(entry))
                if (issue) toast.error(issue.message)
              },
            }
          }
          return {
            items: [
              contribute(projectBehaviorsFacet, () => ({
                id: 'manufacturing.plan',
                afterPrompt: true,
                label,
                forProject: plan,
              })),
              contribute(commandsFacet, () => {
                const opening = projects.current.value?.currentSession.value
                if (
                  !opening?.project.value.metadata.readWriteAccess ||
                  !prompts.current.value
                )
                  return
                return {
                  groupId: 'application',
                  name: label,
                  description:
                    'Ask Zookeeper how to prepare parts for a quote.',
                  icon: 'sparkles' as const,
                  scopes: GLOBAL_COMMAND_SCOPES,
                  needsReview: false,
                  operation: deferOperation(() => {
                    const action = plan(opening)
                    if (!action)
                      return new Error(
                        'Zookeeper is unavailable in this project.'
                      )
                    action.run()
                  }),
                }
              }),
            ],
          }
        },
      }),
      workspace,
      contribute(modelingStatusItemsFacet, () => ({
        id: 'factory.request',
        workspace: 'hidden' as const,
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

export default [jobAddress, ...manufacturing]
