import type { MlCopilotServerMessage } from '@kittycad/lib'
import { parseZookeeperActivity } from '@src/lib/zookeeper/activityMessages'
import { ActionButton } from '@src/components/ActionButton'
import { useApp } from '@src/lib/boot'
import { reportRejection } from '@src/lib/trap'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import stressExample from '@src/lib/zookeeper/simulation/isogrid-stress.webp'

export function SimulationUpgrade({
  responses,
}: {
  responses: MlCopilotServerMessage[]
}) {
  const { registry } = useApp()
  const offered = responses.some((item) => {
    const activity = parseZookeeperActivity(item)
    return (
      activity?.kind === 'tool' &&
      activity.name === 'show_simulation_upgrade' &&
      activity.status === 'completed' &&
      activity.ok === true
    )
  })
  if (!offered) return null

  return (
    <aside
      aria-label="Simulation upgrade"
      className="mt-1 flex w-fit max-w-full flex-wrap items-center gap-3 rounded-xl border b-4 p-3"
    >
      <img className="w-28 max-w-full" src={stressExample} alt="" />
      <div className="flex flex-col items-start">
        <strong className="text-sm font-medium">Simulations on Pro</strong>
        <span className="mb-2 text-xs text-2">Example stress heatmap</span>
        <ActionButton
          Element="button"
          type="button"
          size="md"
          variant="secondary"
          onClick={() => {
            void registry
              .required(workspaceTabsService)
              .openGlobal('account', 'account.billing')
              .catch(reportRejection)
          }}
        >
          Upgrade to Pro
        </ActionButton>
      </div>
    </aside>
  )
}
