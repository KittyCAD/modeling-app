import { createCapture } from '@src/lib/activity/capture'
import { useEffect, useState } from 'react'
import { useToasterStore } from 'react-hot-toast'
import { useSignals } from '@preact/signals-react/runtime'
import type { Registry } from 'plankton'
import { activityService } from '@src/lib/activity/registry/contract'
import type { ActivityHistory } from '@src/lib/activity/history'

export function ActivityCapture({ registry }: { registry: Registry }) {
  useSignals()
  const history = registry.optional(activityService)?.value
  return history ? <Capture history={history} /> : null
}

function Capture({ history }: { history: ActivityHistory }) {
  const { toasts } = useToasterStore()
  const [capture] = useState(() => createCapture(toasts))
  useEffect(() => {
    capture(history, toasts)
  }, [capture, history, toasts])
  return null
}
