import { useEffect, useRef } from 'react'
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
  const seen = useRef(new Set<string>())
  useEffect(() => {
    const active = new Set<string>()
    for (const toast of [...toasts].reverse()) {
      if (
        toast.type === 'loading' ||
        toast.type === 'custom' ||
        typeof toast.message !== 'string'
      )
        continue
      const id = JSON.stringify([toast.id, toast.createdAt])
      active.add(id)
      if (!toast.visible || seen.current.has(id)) continue
      history.add({
        id,
        time: toast.createdAt,
        message: toast.message,
        kind: toast.type,
      })
    }
    seen.current = active
  }, [toasts, history])
  return null
}
