import { ActivityList } from '@src/lib/activity/ActivityList'
import { liveActivitiesFacet } from '@src/lib/activity/registry/contract'
import { appHeaderEndItemsFacet } from '@src/lib/appHeader/registry/contract'
import { Launcher } from '@src/lib/workspaces/Launcher'
import { useSignals } from '@preact/signals-react/runtime'
import { createElement } from 'react'
import { factory, contribute } from 'plankton'
import { observe, observeService } from '@src/registry/inputs'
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
  dependencies: {
    live: observe(liveActivitiesFacet),
    feed: observeService(notificationHistoryService),
  },
  create: ({ live, feed }) => {
    function ActivityArea() {
      useSignals()
      const current = feed.current.value?.value
      return current
        ? createElement(Activity, { history: current, live: live.value })
        : createElement(ActivityList, { items: live.value })
    }
    function present() {
      const history = feed.current.value?.value
      return {
        icon: 'logs' as const,
        label: 'Activity',
        badge: (history?.unread.value ?? 0) + live.value.length,
        detail:
          live.value[0]?.summary ??
          history?.entries.value[0]?.message ??
          'No recent activity',
      }
    }
    function ActivityTray() {
      useSignals()
      return createElement(Launcher, {
        top: true,
        side: 'end',
        value: present(),
        children: createElement(ActivityArea),
      })
    }
    return {
      items: [
        contribute(appHeaderEndItemsFacet, () => ({
          id: 'activity.tray',
          order: 900,
          Component: ActivityTray,
        })),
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
            present,
          })
        ),
      ],
    }
  },
})

export default activityItems
