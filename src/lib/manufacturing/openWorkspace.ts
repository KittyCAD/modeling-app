import { useApp } from '@src/lib/boot'
import { hasSubmissionChanges } from '@src/lib/manufacturing/account'
import { confirmDiscard } from '@src/lib/manufacturing/DiscardActions'
import { partsOf } from '@src/lib/manufacturing/draft'
import { factoryService } from '@src/lib/manufacturing/registry/contract'
import { PATHS } from '@src/lib/routePaths'
import { reportRejection } from '@src/lib/trap'
import { switchWorkspace } from '@src/lib/workspaces/workspaceSwitch'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { workspaceTabHistory } from '@src/lib/workspaces/tabs'
import { routerService } from '@src/registry/contracts/router'

type Destination = { job: string } | { action: 'new-job' }

export function useOpenManufacture() {
  const { registry } = useApp()
  async function open(destination?: Destination) {
    const tabs = registry.required(workspaceTabsService)
    const tab = tabs.selection.peek()
    const start = destination && 'action' in destination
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
            source: (partsOf(draft)[0] ?? draft.candidate)?.source,
            project:
              active && active.scope !== 'global'
                ? active.opening.project.peek().metadata.title
                : undefined,
          })
          if (
            !accepted ||
            state.peek() !== value ||
            registry.optional(workspaceTabsService) !== tabs ||
            tabs.selection.peek() !== tab ||
            !account.canReplace(draft)
          )
            return
        }
        account.discard(draft)
      }
      const activeTab = tabs.items.peek().find((item) => item.id === tab?.tabId)
      if (tab && activeTab && activeTab.scope !== 'global') {
        await switchWorkspace(tabs.selection, 'manufacture', {
          areaId: 'factory.part',
        })
        return
      }
    }

    // The arrow opens its own tab. Job details and new quotes reuse Manufacturing.
    const search = new URLSearchParams({
      workspace: 'manufacture',
      ...destination,
    })
    const href = PATHS.HOME + '?' + search.toString()
    const existing =
      destination &&
      tabs.items
        .peek()
        .find(
          (item) =>
            item.scope === 'global' &&
            new URLSearchParams(item.href.split('?')[1]).get('workspace') ===
              'manufacture'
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
          revealArea: tabs.requestArea(
            href,
            start ? 'factory.part' : 'manufacturing'
          ),
        }),
      },
    })
  }
  return (destination?: Destination) =>
    void open(destination).catch(reportRejection)
}
