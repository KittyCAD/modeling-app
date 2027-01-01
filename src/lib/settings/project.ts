import { Setting } from '@src/lib/settings/Setting'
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

/**
 * Settings read before a project becomes active. `applyToSession` applies them
 * to the settings actor and clears them when the project session ends.
 */
export interface PreparedProjectSettings {
  readonly actor?: SettingsActorType
  applyToSession: (sessionLifetime: AbortSignal) => Error | undefined
}

// A loader can switch projects while the outgoing field still has focus.
// Drain its edits through the owning actor before replacing project settings.
const pendingEdits = new WeakMap<ProjectSettingsTarget, Set<() => void>>()

export function trackProjectEdit(
  project: ProjectSettingsTarget,
  flush: () => void
) {
  let edits = pendingEdits.get(project)
  if (!edits) {
    edits = new Set()
    pendingEdits.set(project, edits)
  }
  edits.add(flush)
  return () => edits.delete(flush)
}

function flushProjectEdits(actor: SettingsActorType) {
  const project = actor.getSnapshot().context.currentProject
  if (project) pendingEdits.get(project)?.forEach((flush) => flush())
}

/** Read the next project's settings without changing those used by the currently displayed project. */
export async function prepareProjectSettings(
  actor: SettingsActorType,
  target: ProjectSettingsTarget,
  load: () => Promise<SettingsType>,
  signal: AbortSignal
): Promise<PreparedProjectSettings> {
  signal.throwIfAborted()
  flushProjectEdits(actor)
  let settings: SettingsType
  for (;;) {
    await waitFor(actor, (state) => state.matches('idle'), { signal })
    signal.throwIfAborted()
    const beforeRead = actor.getSnapshot()
    if (beforeRead.status !== 'active')
      return Promise.reject(new Error('The settings actor has been disposed'))
    if (!beforeRead.matches('idle')) continue
    const loaded = await load()
    signal.throwIfAborted()
    flushProjectEdits(actor)
    // A save may start and finish during the read. Waiting for idle afterward
    // would still leave the old file contents in `loaded`; read again instead.
    if (actor.getSnapshot() !== beforeRead) continue
    settings = loaded
    break
  }
  const projectWasActiveAtRead =
    actor.getSnapshot().context.currentProject?.path === target.path
  // Compare project overrides themselves. A change to user defaults can change
  // which overrides saving omits, without changing any project-level values.
  const serializeProjectOverrides = () =>
    JSON.stringify(
      getOnlySettingsFromContext(actor.getSnapshot().context),
      (_key, value: unknown) =>
        value instanceof Setting ? value.project : value
    )
  const projectOverridesAtRead = serializeProjectOverrides()
  let applied = false
  return {
    actor,
    applyToSession(sessionLifetime) {
      if (
        applied ||
        signal.aborted ||
        sessionLifetime.aborted ||
        actor.getSnapshot().status !== 'active' ||
        !actor.getSnapshot().matches('idle')
      )
        return new Error('Prepared project settings are no longer available')
      // Callers may hold a prepared result before applying it. Refuse to
      // overwrite a later edit to the same project, even if that save is now idle.
      if (
        projectWasActiveAtRead &&
        actor.getSnapshot().context.currentProject?.path === target.path &&
        serializeProjectOverrides() !== projectOverridesAtRead
      )
        return new Error(
          'Project settings changed after preparation; prepare them again'
        )
      applied = true
      // Keep the actor's latest user settings, including edits made after the
      // project file was read. Only project-level values come from preparation.
      clearSettingsAtLevel(settings, 'user')
      setSettingsAtLevel(
        settings,
        'user',
        getChangedSettingsAtLevel(
          getOnlySettingsFromContext(actor.getSnapshot().context),
          'user'
        )
      )
      const project = { ...target, signal: sessionLifetime }
      actor.send({ type: 'Apply project settings', project, settings })
      sessionLifetime.addEventListener(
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
