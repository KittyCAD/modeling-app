import type { UserEvents } from '@src/lib/userEvents/registry/contract'

export function watchProjectEvents(
  events: UserEvents | undefined,
  projectId: string,
  watcher: { checkNow: () => void; setStreamReady: (ready: boolean) => void }
) {
  if (!events) return
  const stopReady = events.ready.subscribe((ready) => {
    watcher.setStreamReady(ready)
  })
  const stopEvents = events.subscribe((event) => {
    if (event.type === 'project_changed' && event.project_id === projectId) {
      watcher.checkNow()
    }
  })
  return () => {
    stopReady()
    stopEvents()
  }
}
