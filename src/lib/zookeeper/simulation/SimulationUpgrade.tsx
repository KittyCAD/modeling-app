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
      className="mt-1 flex max-w-[21rem] flex-wrap items-center gap-3 rounded-xl border b-4 p-3"
    >
      <figure className="m-0 w-28 max-w-full text-center">
        <img className="w-full" src={stressExample} alt="" />
        <figcaption className="text-xs text-2">Example heatmap</figcaption>
      </figure>
      <div className="flex flex-1 basis-40 flex-col items-start">
        <strong className="text-sm font-medium">
          Simulations on Pro and up
        </strong>
        <span className="mb-2 mt-1 text-xs text-2">
          See stress, deflection, and fluid flow in 3D.
        </span>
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
