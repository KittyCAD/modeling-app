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
    <div>
      <aside
        aria-label="Simulation upgrade"
        className="mb-2 flex max-w-[19rem] flex-wrap items-center gap-3 rounded-lg border b-4 bg-2 p-2.5"
      >
        <figure className="relative m-0 min-w-20 flex-1 overflow-hidden rounded-md bg-[#1b1b1b]">
          <img
            className="h-28 w-full object-contain"
            src={stressExample}
            alt=""
          />
          <figcaption className="absolute bottom-1 left-1 rounded bg-black/70 px-1.5 py-0.5 text-[10px] text-white">
            Example
          </figcaption>
        </figure>
        <div className="flex flex-col items-start gap-2">
          <strong className="text-sm font-medium">3D heatmaps</strong>
          <ActionButton
            Element="button"
            type="button"
            size="sm"
            variant="zookeeper"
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
    </div>
  )
}
