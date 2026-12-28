import { Setting } from '@src/lib/settings/Setting'
import type { SettingsType } from '@src/lib/settings/initialSettings'
import {
  clearSettingsAtLevel,
  getChangedSettingsAtLevel,
  setSettingsAtLevel,
} from '@src/lib/settings/settingsUtils'
import type { SettingsStore } from '@src/lib/settings/store'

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
 * to the settings store and clears them when the project session ends.
 */
export interface PreparedProjectSettings {
  applyToSession: (sessionLifetime: AbortSignal) => Error | undefined
}

// A loader can switch projects while the outgoing field still has focus.
// Drain its edits through the owning store before replacing project settings.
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

function flushProjectEdits(store: SettingsStore) {
  const project = store.project.peek()
  if (project) pendingEdits.get(project)?.forEach((flush) => flush())
}

/** Read the next project's settings without changing those used by the currently displayed project. */
export async function prepareProjectSettings(
  store: SettingsStore,
  target: ProjectSettingsTarget,
  load: () => Promise<SettingsType>,
  signal: AbortSignal
): Promise<PreparedProjectSettings> {
  signal.throwIfAborted()
  flushProjectEdits(store)
  let settings: SettingsType
  for (;;) {
    await store.whenIdle(signal)
    signal.throwIfAborted()
    const beforeRead = store.revision
    if (store.disposed)
      return Promise.reject(new Error('The settings store has been disposed'))
    if (!store.idle.peek()) continue
    const loaded = await load()
    signal.throwIfAborted()
    flushProjectEdits(store)
    // A save may start and finish during the read. Waiting for idle afterward
    // would still leave the old file contents in `loaded`; read again instead.
    if (store.revision !== beforeRead) continue
    settings = loaded
    break
  }
  const catalogRevision = store.catalogRevision
  const projectWasActiveAtRead = store.project.peek()?.path === target.path
  // Compare project overrides themselves. A change to user defaults can change
  // which overrides saving omits, without changing any project-level values.
  const serializeProjectOverrides = () =>
    JSON.stringify(store.current.peek(), (_key, value: unknown) =>
      value instanceof Setting ? value.project : value
    )
  const projectOverridesAtRead = serializeProjectOverrides()
  let applied = false
  return {
    applyToSession(sessionLifetime) {
      if (
        applied ||
        signal.aborted ||
        sessionLifetime.aborted ||
        store.disposed ||
        store.catalogRevision !== catalogRevision ||
        !store.idle.peek()
      )
        return new Error('Prepared project settings are no longer available')
      // Callers may hold a prepared result before applying it. Refuse to
      // overwrite a later edit to the same project, even if that save is now idle.
      if (
        projectWasActiveAtRead &&
        store.project.peek()?.path === target.path &&
        serializeProjectOverrides() !== projectOverridesAtRead
      )
        return new Error(
          'Project settings changed after preparation; prepare them again'
        )
      applied = true
      // Keep the store's latest user settings, including edits made after the
      // project file was read. Only project-level values come from preparation.
      clearSettingsAtLevel(settings, 'user')
      setSettingsAtLevel(
        settings,
        'user',
        getChangedSettingsAtLevel(store.current.peek(), 'user')
      )
      const project = { ...target, signal: sessionLifetime }
      store.apply(settings, project)
      sessionLifetime.addEventListener(
        'abort',
        () => {
          if (store.project.peek() === project) store.clearProject()
        },
        { once: true }
      )
    },
  }
}
