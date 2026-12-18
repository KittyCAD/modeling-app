import { service } from 'plankton'
import type { ReadonlySignal } from '@preact/signals-core'
import type { ActivityHistory } from '@src/lib/activity/history'

export const activityService =
  service<ReadonlySignal<ActivityHistory>>('activity.history')
