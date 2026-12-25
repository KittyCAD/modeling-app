import type { SettingsActorType } from '@src/machines/settingsMachine'

/** Run once after the first user read, including when it falls back to defaults. */
export function onUserSettingsReady(
  actor: SettingsActorType,
  ready: () => void
) {
  if (!actor.getSnapshot().matches('loadingUser')) {
    ready()
    return
  }
  const subscription = actor.subscribe((snapshot) => {
    if (snapshot.matches('loadingUser')) return
    subscription.unsubscribe()
    ready()
  })
  return () => subscription.unsubscribe()
}
