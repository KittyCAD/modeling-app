import type { AppRegistrySystem } from '@src/lib/app'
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
import { switchWorkspace } from '@src/lib/workspaces/workspaceSwitch'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import {
  type ActiveWorkspace,
  type WorkspaceTab,
  newWorkspaceTabHistory,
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

type Route =
  | { href: string; tabId: string; show: 'workspace' | 'job' | 'form' }
  | { tab: ActiveWorkspace; show: 'form' }
  | { href: string; show: 'copy' }

// The form belongs to the account and draft that started the navigation.
// A late route must never reopen a closed form or clear a newer receipt.
export async function navigateManufacture(
  registry: AppRegistrySystem,
  route: Route,
  onError: (error: unknown) => void = reportRejection
) {
  const tabs = registry.required(workspaceTabsService)
  const state = registry.required(factoryService).peek()
  const { view } = state
  const account = 'account' in state ? state.account : undefined
  const draft = account?.draft.peek()
  const latest = view.beginNavigation()
  const current = () =>
    latest() &&
    registry.optional(factoryService)?.peek() === state &&
    registry.optional(workspaceTabsService) === tabs &&
    !account?.lifetime.aborted &&
    account?.draft.peek() === draft
  try {
    if ('tab' in route) {
      await switchWorkspace(tabs.selection, 'manufacture', {
        areaId: 'manufacturing',
      })
    } else {
      await registry.required(routerService).navigate(route.href, {
        state:
          route.show === 'copy'
            ? newWorkspaceTabHistory
            : {
                ...workspaceTabHistory(route.tabId),
                ...(route.show !== 'workspace' && {
                  revealArea: tabs.requestArea(route.href, 'manufacturing'),
                }),
              },
      })
    }
  } catch (error) {
    if (current()) onError(error)
    return false
  }
  if (!current()) return false
  if (route.show === 'form')
    view.open('tab' in route ? route.tab.tabId : route.tabId)
  else if (route.show === 'job' && view.target.peek()?.tabId === route.tabId)
    view.close()
  return true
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
    if (destination && 'job' in destination) {
      const { job, projectId, select } = destination
      if (projectId && hasCloudProject(projectId)) {
        // The project route resolves its primary file. A job can pin several
        // models from different saves, none of which has to be the entrypoint.
        const binding = {
          scope: 'project',
          project: { kind: 'cloud', id: projectId },
        } as const
        const tab = registry.required(workspaceTabsService).selection.peek()
        const view = registry.required(factoryService).peek().view
        // Keep the details in the clicked pane beside this project's draft.
        if (
          select &&
          tab &&
          view.target.peek()?.tabId === tab.tabId &&
          tab.projectHref?.() ===
            projectWorkspaceHref({ ...binding, projectOnly: true })
        )
          return select(job)
        const project = projectWorkspaceHref(binding, 'manufacture')
        const href = project + '&' + new URLSearchParams({ job }).toString()
        return navigateManufacture(registry, {
          href,
          tabId: newProjectTabId(),
          show: 'job',
        })
      }
      if (select) return select(job)
    }
    const tabs = registry.required(workspaceTabsService)
    const tab = tabs.selection.peek()
    const start =
      destination && 'action' in destination ? destination : undefined
    const view = registry.required(factoryService).peek().view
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
          return navigateManufacture(registry, { ...target, show: 'form' })
        }
        account.discard(draft)
      }
      if (tab?.workspace.id === 'manufacture' && start.placementId) {
        view.open(tab.tabId, start.placementId)
        return
      }
      const activeTab = tabs.items.peek().find((item) => item.id === tab?.tabId)
      if (tab && activeTab && activeTab.scope !== 'global') {
        return navigateManufacture(registry, { tab, show: 'form' })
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
    return navigateManufacture(registry, {
      href,
      tabId: id,
      show: start ? 'form' : destination ? 'job' : 'workspace',
    })
  }
  return (destination?: Destination) =>
    void open(destination).catch(reportRejection)
}
