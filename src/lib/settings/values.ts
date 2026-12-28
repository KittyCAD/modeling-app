import { batch, signal, type ReadonlySignal } from '@preact/signals-core'
import type { SettingsType } from '@src/lib/settings/initialSettings'
import { Setting } from '@src/lib/settings/Setting'
import type { SettingsLevel } from '@src/lib/settings/settingsTypes'
import type { ProjectSettingsTarget } from '@src/lib/settings/project'

type Preview = {
  path: string
  level: SettingsLevel
  value: unknown
  token: object
  accepted: unknown
}

export function lookup(settings: SettingsType, path: string) {
  const separator = path.indexOf('.')
  const category = path.slice(0, separator)
  const name = path.slice(separator + 1)
  if (separator < 1 || !Object.hasOwn(settings, category)) return
  const group = settings[category as keyof SettingsType]
  if (!Object.hasOwn(group, name)) return
  const setting: unknown = (group as Record<string, unknown>)[name]
  if (setting instanceof Setting) return { category, name, group, setting }
}

/** One live set of signals per application. A pending preview is visible immediately
 * but only accepted edits may enter a write, even across resets and reloads. */
export class SettingsValues {
  private readonly state
  readonly current: ReadonlySignal<SettingsType>
  private readonly previews = new Map<string, Preview>()
  private pending?: Promise<undefined>

  constructor(initial: SettingsType) {
    this.state = signal(initial)
    this.current = this.state
  }

  replace(settings: SettingsType, changed?: ReadonlySet<string>) {
    const previous = this.state.peek()
    if (changed) {
      for (const [category, group] of Object.entries(settings)) {
        for (const name of Object.keys(group)) {
          const path = category + '.' + name
          if (changed.has(path)) continue
          const field = lookup(previous, path)
          if (field) Object.assign(group, { [name]: field.setting })
        }
      }
    }
    return batch(() => {
      for (const preview of this.previews.values()) {
        const field = lookup(settings, preview.path)
        if (!field || field.setting === lookup(previous, preview.path)?.setting)
          continue
        preview.accepted = field.setting[preview.level]
        field.setting[preview.level] = preview.value
      }
      return (this.state.value = settings)
    })
  }

  reset(level: SettingsLevel) {
    return batch(() => {
      const settings = this.state.peek()
      for (const group of Object.values(settings)) {
        for (const field of Object.values(group)) {
          if (field instanceof Setting) field[level] = undefined
        }
      }
      for (const preview of this.previews.values()) {
        if (preview.level !== level) continue
        preview.accepted = undefined
        const field = lookup(settings, preview.path)
        if (field) field.setting[level] = preview.value
      }
      return (this.state.value = { ...settings })
    })
  }

  accepts(path: string, value: unknown) {
    return lookup(this.state.peek(), path)?.setting.accepts(value)
  }

  canPreview(path: string, value: unknown) {
    const field = lookup(this.state.peek(), path)
    return field?.setting.preview && field.setting.accepts(value)
  }

  preview(path: string, level: SettingsLevel, value: unknown, token: object) {
    const field = lookup(this.state.peek(), path)
    if (!field) return
    const key = level + '.' + path
    const previous = this.previews.get(key)
    const accepted = previous ? previous.accepted : field.setting[level]
    this.previews.set(key, { path, level, value, token, accepted })
    field.setting[level] = value
  }

  set(path: string, level: SettingsLevel, value: unknown, token?: object) {
    const settings = this.state.peek()
    const field = lookup(settings, path)
    if (!field) return settings
    const key = level + '.' + path
    const preview = this.previews.get(key)
    if (preview && preview.token !== token) {
      preview.accepted = value
      return settings
    }
    this.previews.delete(key)
    return batch(() => {
      field.setting[level] = value
      return (this.state.value = {
        ...settings,
        [field.category]: { ...field.group },
      })
    })
  }

  /** Capture the target and accepted values before joining the write queue. */
  async persist(
    project: ProjectSettingsTarget | undefined,
    write: (
      settings: SettingsType,
      project?: ProjectSettingsTarget
    ) => Promise<void>
  ) {
    if (project && !project.readWriteAccess) return
    const snapshot = Object.fromEntries(
      Object.entries(this.state.peek()).map(([category, group]) => [
        category,
        Object.fromEntries(
          Object.entries(group).map(([name, setting]) => [
            name,
            setting.snapshot(),
          ])
        ),
      ])
    ) as SettingsType
    for (const preview of this.previews.values()) {
      const field = lookup(snapshot, preview.path)
      if (field) field.setting[preview.level] = preview.accepted
    }
    const previous = this.pending
    const completion = Promise.withResolvers<undefined>()
    this.pending = completion.promise
    try {
      if (previous) await previous
      project?.signal?.throwIfAborted()
      await write(snapshot, project)
    } finally {
      if (this.pending === completion.promise) this.pending = undefined
      completion.resolve(undefined)
    }
  }
}
