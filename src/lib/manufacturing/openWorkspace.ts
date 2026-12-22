import { useApp } from '@src/lib/boot'
import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import { hasSubmissionChanges } from '@src/lib/manufacturing/account'
import {
  confirmDiscard,
  discardCopy,
} from '@src/lib/manufacturing/DiscardActions'
import { partsOf } from '@src/lib/manufacturing/draft'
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
  | { action: 'new-job'; placementId?: string }

// Rebinding a tab can retire the original opening. Fall back to the
// submitted file in a fresh tab without taking over the user's other project.
function revisionDestination(
  tabs: readonly WorkspaceTab[],
  id: string,
  entry: string
) {
  const linked = tabs.find((item) => {
    if (item.scope === 'global') return false
    const project = item.opening.project.peek()
    return (
      !project.version &&
      project.storage?.projectId === id &&
      workspaceIdForTab(item) === 'manufacture'
    )
  })
  const path = linked?.scope === 'file' && linked.file ? linked.file : entry
  return {
    href: projectWorkspaceHref(
      { scope: 'file', file: { project: { kind: 'cloud', id }, path } },
      'manufacture'
    ),
    tabId: linked?.id ?? newProjectTabId(),
  }
}

export function useOpenManufacture() {
  const { registry } = useApp()
  async function open(destination?: Destination) {
    if (destination && 'job' in destination) {
      const { job, projectId, select } = destination
      const cloud = registry.optional(cloudStorageService)
      if (
        projectId &&
        cloud &&
        cloud.projectListStatus.peek() !== 'failed' &&
        cloud.projects.peek().some((p) => p.id === projectId)
      ) {
        // The project route resolves its primary file. A job can pin several
        // models from different saves, none of which has to be the entrypoint.
        const project = projectWorkspaceHref(
          { scope: 'project', project: { kind: 'cloud', id: projectId } },
          'manufacture'
        )
        const tabs = registry.required(workspaceTabsService)
        const href = project + '&' + new URLSearchParams({ job }).toString()
        await registry.required(routerService).navigate(href, {
          state: {
            workspaceTabId: newProjectTabId(),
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
    const view = registry.required(factoryService).peek().view
    if (start) {
      const state = registry.required(factoryService)
      const value = state.peek()
      if ('account' in value) {
        const { account } = value
        const draft = account.draft.peek()
        if (!account.canReplace(draft)) return
        if (hasSubmissionChanges(draft)) {
          const active = tabs.items
            .peek()
            .find((item) => item.id === tab?.tabId)
          const accepted = await confirmDiscard({
            copy: discardCopy(draft),
            project:
              active && active.scope !== 'global'
                ? active.opening.project.peek().metadata.title
                : undefined,
          })
          if (
            state.peek() !== value ||
            registry.optional(workspaceTabsService) !== tabs ||
            tabs.selection.peek() !== tab ||
            !account.canReplace(draft)
          )
            return
          if (!accepted) {
            const part = partsOf(draft)[0]
            const id = part?.project.id
            if (
              !draft.jobId ||
              !id ||
              !active ||
              active.scope === 'global' ||
              active.opening.project.peek().storage?.projectId === id
            )
              return
            const { href, tabId } = revisionDestination(
              tabs.items.peek(),
              id,
              part.entry
            )
            await registry.required(routerService).navigate(href, {
              state: {
                workspaceTabId: tabId,
                revealArea: tabs.requestArea(href, 'manufacturing'),
              },
            })
            view.open(tabId)
            return
          }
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
