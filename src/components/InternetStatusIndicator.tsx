import { useSyncExternalStore } from 'react'
import type { StatusBarItemType } from '@src/components/StatusBar/statusBarTypes'

const subscribe = (notify: () => void) => {
  window.addEventListener('online', notify)
  window.addEventListener('offline', notify)
  return () => {
    window.removeEventListener('online', notify)
    window.removeEventListener('offline', notify)
  }
}

/** Browser connectivity is app-wide; engine diagnostics belong to the view using the connection. */
export function useInternetStatusItem(): StatusBarItemType {
  const online = useSyncExternalStore(subscribe, () => navigator.onLine)
  return {
    id: 'internet-availability',
    label: `Internet (${online ? 'Online' : 'Offline'})`,
    hideLabel: true,
    element: 'popover',
    icon: online ? 'network' : 'networkCrossedOut',
    popoverContent: (
      <div className="absolute left-2 bottom-full mb-1 w-64 p-3 body-bg rounded shadow-lg border b-3 text-sm">
        <p>Internet: {online ? 'Online' : 'Offline'}</p>
        <p className="text-xs">
          {online
            ? 'The browser reports a network connection. This does not verify access to Zoo services.'
            : 'The browser reports no network connection.'}
        </p>
      </div>
    ),
  }
}
