import { createCapture } from '@src/lib/notifications/capture'
import { useEffect, useState } from 'react'
import { useToasterStore } from 'react-hot-toast'
import { useSignals } from '@preact/signals-react/runtime'
import type { Registry } from 'plankton'
import { notificationHistoryService } from '@src/lib/notifications/registry/contract'
import type { NotificationHistory } from '@src/lib/notifications/history'

export function LegacyToastCapture({ registry }: { registry: Registry }) {
  useSignals()
  const history = registry.optional(notificationHistoryService)?.value
  return history ? <Capture history={history} /> : null
}

function Capture({ history }: { history: NotificationHistory }) {
  const { toasts } = useToasterStore()
  const [capture] = useState(() => createCapture(toasts))
  useEffect(() => {
    capture(history, toasts)
  }, [capture, history, toasts])
  return null
}
