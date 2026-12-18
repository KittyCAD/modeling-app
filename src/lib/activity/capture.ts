import type { Toast } from 'react-hot-toast'
import type { ActivityHistory } from '@src/lib/activity/history'

function textOf(toast: Toast) {
  if (typeof toast.message === 'string') return toast.message
  const props = toast.ariaProps
  if ('aria-label' in props && typeof props['aria-label'] === 'string')
    return props['aria-label']
}

/** A loading toast keeps its ID when it completes. Never attribute a toast
 * already in flight when capture starts or the account changes to a new owner. */
export function createCapture(initial: readonly Toast[]) {
  type Seen = { owner?: ActivityHistory; time?: number }
  let active = new Map<string, Seen>(initial.map((t) => [t.id, {}]))
  return (history: ActivityHistory, toasts: readonly Toast[]) => {
    const next = new Map<string, Seen>()
    for (const toast of [...toasts].reverse()) {
      const previous = active.get(toast.id)
      const owner = previous && previous.owner !== history ? undefined : history
      const { type } = toast
      next.set(toast.id, {
        owner,
        time: type === 'loading' ? undefined : toast.createdAt,
      })
      if (
        !owner ||
        !toast.visible ||
        type === 'loading' ||
        previous?.time === toast.createdAt
      )
        continue
      const message = textOf(toast)
      if (!message) continue
      history.add({
        id: JSON.stringify([toast.id, toast.createdAt]),
        time: toast.createdAt,
        message,
        kind: type === 'custom' ? 'blank' : type,
      })
    }
    active = next
  }
}
