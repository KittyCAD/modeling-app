import type { App } from '@src/lib/app'
import { waitForAuth } from '@src/lib/auth/registry/ready'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { loadHomeProjects } from '@src/lib/home/loadHomeProjects'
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
  loadHomeProjects(app, () => {
    const tabs = app.registry.optional(workspaceTabsService)
    if (!tabs) return app.closeProject()
    app.registry.optional(projectSessionService)?.suspend()
    app.closeLegacyProject()
  })
}
