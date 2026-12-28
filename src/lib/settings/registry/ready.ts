import type { SettingsStore } from '@src/lib/settings/store'

/** Run once after the first read, including a fallback to defaults. */
export function onUserSettingsReady(store: SettingsStore, ready: () => void) {
  if (store.ready.peek()) {
    ready()
    return
  }
  const stop = store.ready.subscribe((loaded) => {
    if (loaded) {
      stop()
      ready()
    }
  })
  return stop
}
