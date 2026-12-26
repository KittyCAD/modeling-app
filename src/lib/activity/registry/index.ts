import { appHeaderEndItemsFacet } from '@src/lib/appHeader/registry/contract'
import { Launcher } from '@src/lib/workspaces/Launcher'
import { useSignals } from '@preact/signals-react/runtime'
import { createElement } from 'react'
import { factory, contribute } from 'plankton'
import { observeService } from '@src/registry/inputs'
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
    function present() {
      const history = feed.current.value?.value
      return {
        icon: 'logs' as const,
        label: 'Activity',
        badge: history?.unread.value,
        detail: history?.entries.value[0]?.message ?? 'No recent activity',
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
