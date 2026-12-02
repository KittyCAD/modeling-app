import type { SettingsType } from '@src/lib/settings/initialSettings'
import {
  clearSettingsAtLevel,
  getChangedSettingsAtLevel,
  setSettingsAtLevel,
} from '@src/lib/settings/settingsUtils'
import type { SettingsActorType } from '@src/machines/settingsMachine'
import { getOnlySettingsFromContext } from '@src/machines/settingsMachine'
import { waitFor } from 'xstate'

/** A settings file's owning directory and write grant, independent of either project implementation. */
export interface ProjectSettingsTarget {
  readonly name: string
  readonly path: string
  readonly readWriteAccess: boolean
  readonly cloudProjectId?: string
  readonly signal?: AbortSignal
}

/** Prepared values are published together with the project opening that supplies their lifetime. */
export interface PreparedProjectSettings {
  publishForOpening: (lifetime: AbortSignal) => Error | undefined
}

/** Read the next project's settings without changing those used by the currently displayed project. */
export async function prepareProjectSettings(
  actor: SettingsActorType,
  target: ProjectSettingsTarget,
  load: () => Promise<SettingsType>,
  signal: AbortSignal
): Promise<PreparedProjectSettings> {
  signal.throwIfAborted()
  const settings = await load()
  await waitFor(actor, (state) => state.matches('idle'), { signal })
  signal.throwIfAborted()
  let published = false
  return {
    publishForOpening(lifetime) {
      if (
        published ||
        signal.aborted ||
        lifetime.aborted ||
        actor.getSnapshot().status !== 'active' ||
        !actor.getSnapshot().matches('idle')
      )
        return new Error('Prepared project settings are no longer available')
      published = true
      // User edits may have finished saving during the project read. Keep those
      // values instead of restoring the user configuration read at its start.
      clearSettingsAtLevel(settings, 'user')
      setSettingsAtLevel(
        settings,
        'user',
        getChangedSettingsAtLevel(
          getOnlySettingsFromContext(actor.getSnapshot().context),
          'user'
        )
      )
      const project = { ...target, signal: lifetime }
      actor.send({ type: 'Apply project settings', project, settings })
      lifetime.addEventListener(
        'abort',
        () => {
          if (actor.getSnapshot().context.currentProject === project)
            actor.send({ type: 'clear.project' })
        },
        { once: true }
      )
    },
  }
}
