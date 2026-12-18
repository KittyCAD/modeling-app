import { useSignals } from '@preact/signals-react/runtime'
import { createElement } from 'react'
import { factory, contribute } from 'plankton'
import { observeService } from '@src/registry/inputs'
import { withUserFeature } from '@src/lib/projectSession/next/feature'
import {
  workspaceAreasFacet,
  type AreaContribution,
} from '@src/lib/workspaces/registry/contract'
import {
  companionsFacet,
  type Companion,
} from '@src/lib/workspaces/registry/companions'
import { Activity } from '@src/lib/activity/Activity'
import { notificationHistoryService } from '@src/lib/notifications/registry/contract'

export const activityItems = factory({
  dependencies: { feed: observeService(notificationHistoryService) },
  create: ({ feed }) => {
    function ActivityArea() {
      useSignals()
      const current = feed.current.value?.value
      return current ? createElement(Activity, { history: current }) : null
    }
    return {
      items: [
        contribute(
          workspaceAreasFacet,
          (): AreaContribution => ({
            id: 'activity',
            scope: 'global',
            label: 'Activity',
            icon: 'logs',
            Component: ActivityArea,
          })
        ),
        contribute(
          companionsFacet,
          (): Companion => ({
            id: 'activity.unread',
            areaType: 'activity',
            label: 'Activity',
            scope: 'global',
            launcher: true,
            present: () => {
              const history = feed.current.value?.value
              return {
                icon: 'logs',
                label: 'Activity',
                badge: history?.unread.value,
                detail:
                  history?.entries.value[0]?.message ?? 'No recent activity',
              }
            },
          })
        ),
      ],
    }
  },
})

export default withUserFeature(
  activityItems,
  'zds_project_shell_refactor',
  'activity'
)
