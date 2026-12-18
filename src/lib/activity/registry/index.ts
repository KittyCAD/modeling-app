import { computed } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { createElement } from 'react'
import { factory, provide, contribute } from 'plankton'
import { authService } from '@src/lib/auth/registry/contract'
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
import { createHistory } from '@src/lib/activity/history'
import { Activity } from '@src/lib/activity/Activity'
import { activityService } from '@src/lib/activity/registry/contract'

export default withUserFeature(
  factory({
    dependencies: { auth: observeService(authService) },
    create: ({ auth }) => {
      const account = computed(() => auth.current.value?.user.value?.id)
      const history = computed(() => createHistory(account.value))
      function ActivityArea() {
        useSignals()
        return createElement(Activity, { history: history.value })
      }
      return {
        items: [
          provide(activityService, history),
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
              present: () => ({
                icon: 'logs',
                label: 'Activity',
                badge: history.value.unread.value,
                detail:
                  history.value.entries.value[0]?.message ??
                  'No recent activity',
              }),
            })
          ),
        ],
      }
    },
  }),
  'zds_project_shell_refactor',
  'activity'
)
