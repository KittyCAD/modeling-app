import { computed, effect } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { createElement } from 'react'
import { factory, provide, contribute } from 'plankton'
import { authService } from '@src/lib/auth/registry/contract'
import { runtimeService } from '@src/registry/contracts/runtime'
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

export const activityItems = factory({
  dependencies: {
    auth: observeService(authService),
    runtime: observeService(runtimeService),
  },
  create: ({ auth, runtime }) => {
    const account = computed(() => {
      const session = auth.current.value
      return session?.isLoggedIn.value ? session.user.value?.id : undefined
    })
    const environment = computed(
      () => runtime.current.value?.current.value.environmentName
    )
    const apiOrigin = computed(() => {
      const url = runtime.current.value?.current.value.apiBaseUrl
      return url ? URL.parse(url)?.origin : undefined
    })
    const history = computed(() => {
      const userId = account.value
      const name = environment.value
      const origin = apiOrigin.value
      return createHistory(
        userId && name
          ? { userId, environment: name, apiOrigin: origin }
          : undefined
      )
    })
    function ActivityArea() {
      useSignals()
      return createElement(Activity, { history: history.value })
    }
    return {
      start: () => effect(() => history.value.listen()),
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
                history.value.entries.value[0]?.message ?? 'No recent activity',
            }),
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
