import { useApp } from '@src/lib/boot'
import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import { hasSubmissionChanges } from '@src/lib/manufacturing/account'
import {
  confirmDiscard,
  discardCopy,
} from '@src/lib/manufacturing/DiscardActions'
import { type FactoryDraft, partsOf } from '@src/lib/manufacturing/draft'
import { factoryService } from '@src/lib/manufacturing/registry/contract'
import { PATHS } from '@src/lib/routePaths'
import { reportRejection } from '@src/lib/trap'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import {
  type WorkspaceTab,
  newProjectTabId,
  projectWorkspaceHref,
  workspaceIdForTab,
  workspaceTabHistory,
} from '@src/lib/workspaces/tabs'
import { routerService } from '@src/registry/contracts/router'

type Destination =
  | { job: string; projectId?: string; select?: (id: string) => void }
  | { action: 'new-job' | 'resume'; placementId?: string }

// A project switch can rebind the original tab. Leave that tab alone and
// reuse a Manufacture tab for the draft's project, or open a fresh one.
function draftDestination(
  tabs: readonly WorkspaceTab[],
  active: WorkspaceTab | undefined,
  draft: FactoryDraft,
  action: 'new-job' | 'resume',
  hasCloudProject: (id: string) => boolean
) {
  if (draft.receipt) return
  const source = draft.opening?.project.peek()
  const part = partsOf(draft)[0]
  const id = source?.storage?.projectId ?? part?.project.id
  const project = id
    ? { kind: 'cloud' as const, id }
    : source && { kind: 'local' as const, path: source.contents.path }
  if (!project) return
  function matches(item: WorkspaceTab) {
    if (item.scope === 'global' || item.opening.signal.aborted) return false
    const bound = item.opening.project.peek()
    return (
      !bound.version &&
      (id ? bound.storage?.projectId === id : item.opening === draft.opening)
    )
  }
  if (active && matches(active)) return
  const linked = tabs.find(
    (item) => matches(item) && workspaceIdForTab(item) === 'manufacture'
  )
  // A revision started from job details may never have opened its project.
  if (
    !source &&
    !draft.order &&
    !linked &&
    (!active ||
      active.scope === 'global' ||
      (action === 'resume' && !(draft.jobId && id && hasCloudProject(id))))
  )
    return
  const path =
    linked?.scope === 'file' && linked.file
      ? linked.file
      : draft.jobId
        ? part?.entry
        : undefined
  return {
    href: projectWorkspaceHref(
      path
        ? { scope: 'file', file: { project, path } }
        : { scope: 'project', project },
      'manufacture'
    ),
    tabId: linked?.id ?? newProjectTabId(),
  }
}

export function useOpenManufacture() {
  const { registry } = useApp()
  function hasCloudProject(id: string) {
    const cloud = registry.optional(cloudStorageService)
    return (
      !!cloud &&
      cloud.projectListStatus.peek() !== 'failed' &&
      cloud.projects.peek().some((p) => p.id === id)
    )
  }
  async function open(destination?: Destination) {
    const view = registry.required(factoryService).peek().view
    if (destination && 'job' in destination) {
      const { job, projectId, select } = destination
      if (projectId && hasCloudProject(projectId)) {
        // The project route resolves its primary file. A job can pin several
        // models from different saves, none of which has to be the entrypoint.
        const binding = {
          scope: 'project',
          project: { kind: 'cloud', id: projectId },
        } as const
        const project = projectWorkspaceHref(binding, 'manufacture')
        const tabs = registry.required(workspaceTabsService)
        const active = tabs.selection.peek()
        const keepDraft =
          select &&
          active &&
          view.target.peek()?.tabId === active.tabId &&
          active.projectHref?.() ===
            projectWorkspaceHref({ ...binding, projectOnly: true })
        const href = project + '&' + new URLSearchParams({ job }).toString()
        await registry.required(routerService).navigate(href, {
          state: {
            workspaceTabId: keepDraft ? active.tabId : newProjectTabId(),
            revealArea: tabs.requestArea(href, 'manufacturing'),
          },
        })
        return
      }
      if (select) return select(job)
    }
    const tabs = registry.required(workspaceTabsService)
    const tab = tabs.selection.peek()
    const start =
      destination && 'action' in destination ? destination : undefined
    if (start) {
      const state = registry.required(factoryService)
      const value = state.peek()
      if (start.action === 'resume' && !('account' in value)) return
      if ('account' in value) {
        const { account } = value
        const draft = account.draft.peek()
        const active = tabs.items.peek().find((item) => item.id === tab?.tabId)
        let resume = start.action === 'resume'
        if (!resume) {
          if (!account.canReplace(draft)) return
          if (hasSubmissionChanges(draft)) {
            const choice = await confirmDiscard({
              copy: discardCopy(draft),
              project:
                active && active.scope !== 'global'
                  ? active.opening.project.peek().metadata.title
                  : undefined,
            })
            if (
              choice === 'close' ||
              state.peek() !== value ||
              registry.optional(workspaceTabsService) !== tabs ||
              tabs.selection.peek() !== tab ||
              !account.canReplace(draft)
            )
              return
            resume = choice === 'resume'
          }
        }
        if (resume) {
          const target = draftDestination(
            tabs.items.peek(),
            active,
            draft,
            start.action,
            hasCloudProject
          )
          if (!target) {
            if (tab?.workspace.id === 'manufacture')
              view.open(tab.tabId, start.placementId)
            return
          }
          const { href, tabId } = target
          await registry.required(routerService).navigate(href, {
            state: {
              workspaceTabId: tabId,
              revealArea: tabs.requestArea(href, 'manufacturing'),
            },
          })
          if (state.peek() === value && account.draft.peek() === draft)
            view.open(tabId)
          return
        }
        account.discard(draft)
      }
      if (tab?.workspace.id === 'manufacture' && start.placementId) {
        view.open(tab.tabId, start.placementId)
        return
      }
      const activeTab = tabs.items.peek().find((item) => item.id === tab?.tabId)
      if (tab && activeTab && activeTab.scope !== 'global') {
        await tab.select('manufacture', 'manufacturing')
        view.open(tab.tabId)
        return
      }
    }

    // The arrow opens its own tab. Job details and new quotes reuse Manufacturing.
    const search = new URLSearchParams({ workspace: 'manufacture' })
    if (destination) {
      if ('job' in destination) search.set('job', destination.job)
      else search.set('action', destination.action)
    }
    const href = PATHS.HOME + '?' + search.toString()
    const existing =
      destination &&
      tabs.items
        .peek()
        .find(
          (item) =>
            item.scope === 'global' && workspaceIdForTab(item) === 'manufacture'
        )
    const id =
      start && tab?.workspace.id === 'manufacture'
        ? tab.tabId
        : existing
          ? existing.id
          : 'home:' + crypto.randomUUID()
    await registry.required(routerService).navigate(href, {
      state: {
        ...workspaceTabHistory(id),
        ...(destination && {
          revealArea: tabs.requestArea(href, 'manufacturing'),
        }),
      },
    })
    if (start) view.open(id)
    else if (destination && view.target.peek()?.tabId === id) view.close()
  }
  return (destination?: Destination) =>
    void open(destination).catch(reportRejection)
}
