import type { App } from '@src/lib/app'
import { waitForAuth } from '@src/lib/auth/registry/ready'
import { waitForUserFeaturesSettled } from '@src/machines/userFeaturesMachine'

export async function loadGlobal(
  app: App,
  signal: AbortSignal
): Promise<undefined> {
  const state = await waitForAuth(app.registry, signal)
  signal.throwIfAborted()
  if (state?.matches('loggedIn')) {
    await waitForUserFeaturesSettled(app.userFeatures.actor, undefined, signal)
    signal.throwIfAborted()
  }
  app.closeProject()
  app.settings.actor.send({ type: 'clear.project' })
}
