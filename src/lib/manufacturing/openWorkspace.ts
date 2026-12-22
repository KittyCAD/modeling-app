import { useApp } from '@src/lib/boot'
import { hasSubmissionChanges } from '@src/lib/manufacturing/account'
import { confirmDiscard } from '@src/lib/manufacturing/DiscardActions'
import { partsOf } from '@src/lib/manufacturing/draft'
import { factoryService } from '@src/lib/manufacturing/registry/contract'
import { jobNavigation } from '@src/lib/manufacturing/navigation'
import { reportRejection } from '@src/lib/trap'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'

type Destination = { job: string } | { action: 'new-job' | 'all-jobs' }

export function useOpenManufacture() {
  const { registry } = useApp()
  async function open(destination?: Destination) {
    const tabs = registry.required(workspaceTabsService)
    const tab = tabs.selection.peek()
    const start =
      destination && 'action' in destination && destination.action === 'new-job'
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
        await tab.select('manufacture', 'factory.part')
        return
      }
    }

    // The arrow opens its own tab. Job details and new quotes reuse Manufacturing.
    await tabs.openGlobal(
      { kind: 'destination', workspace: 'manufacture', fresh: !destination },
      destination ? (start ? 'factory.part' : 'manufacturing') : undefined,
      destination && 'job' in destination
        ? jobNavigation.publish(destination.job)
        : undefined
    )
  }
  return (destination?: Destination) =>
    void open(destination).catch(reportRejection)
}
