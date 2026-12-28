import type { ResolvedExtensionSettings } from '@src/lib/settings/extensionSettings'
import toast from 'react-hot-toast'
import { batch, signal } from '@preact/signals-core'
import {
  createCatalogSettings,
  createSettings,
  type SettingsType,
} from '@src/lib/settings/initialSettings'
import { SettingsValues } from '@src/lib/settings/values'
import { notifyEdit, notifyReset } from '@src/lib/settings/feedback'
import type { ProjectSettingsTarget } from '@src/lib/settings/project'
import type { SettingsLevel } from '@src/lib/settings/settingsTypes'
import {
  readAndValidateSettings,
  loadAndValidateSettings,
  saveSettings,
  type SettingsLoadOptions,
} from '@src/lib/settings/settingsUtils'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'

type SettingsIO = {
  files: FileOperationsRegistryService
  options?: () => SettingsLoadOptions
}
type Work = { run: () => Promise<void> | void; coalesce?: string }

/** Serialize edits and file reads in submission order. A project switch is a
 * boundary between edits, so only adjacent previews may share a write. */
export class SettingsStore {
  private readonly values: SettingsValues
  private catalog?: ResolvedExtensionSettings
  readonly current
  readonly project = signal<ProjectSettingsTarget>()
  readonly ready = signal(false)
  readonly idle = signal(true)
  revision = 0
  catalogRevision = 0
  private readonly unsaved = new Set<SettingsLevel>()

  disposed = false
  private readonly queue: Work[] = []
  private readonly lifetime = new AbortController()

  /** Idle includes failed writes. A restart must wait for a successful retry. */
  async whenSaved() {
    await this.whenIdle()
    if (this.unsaved.size)
      return Promise.reject(
        new Error(
          'Settings could not be saved. Retry the change before restarting.'
        )
      )
  }

  constructor(
    initial = createSettings(),
    private readonly io?: SettingsIO
  ) {
    this.values = new SettingsValues(initial)
    this.current = this.values.current
    this.ready.value = !io
  }

  private enqueue(work: Work) {
    if (this.disposed) return
    this.revision++
    if (work.coalesce && this.queue.at(-1)?.coalesce === work.coalesce)
      this.queue.pop()
    this.queue.push(work)
    if (!this.idle.peek()) return
    this.idle.value = false
    void this.drain()
  }
  private async drain() {
    while (!this.disposed && this.queue.length) {
      const work = this.queue.shift()
      try {
        const operation = work?.run()
        if (operation) await operation
      } catch (error) {
        if (
          !this.disposed &&
          !(error instanceof Error && error.name === 'AbortError')
        )
          console.error('Error updating settings', error)
      }
    }
    this.idle.value = true
  }

  whenIdle(signal?: AbortSignal): Promise<void> {
    const cancellation = signal
      ? AbortSignal.any([signal, this.lifetime.signal])
      : this.lifetime.signal
    if (cancellation.aborted) return Promise.reject(cancellation.reason)
    if (this.idle.peek()) return Promise.resolve()
    return new Promise((resolve, reject) => {
      const abort = () => {
        unsubscribe()
        reject(cancellation.reason)
      }
      const unsubscribe = this.idle.subscribe((idle) => {
        if (!idle) return
        unsubscribe()
        cancellation.removeEventListener('abort', abort)
        resolve()
      })
      cancellation.addEventListener('abort', abort, { once: true })
    })
  }
  dispose() {
    this.disposed = true
    this.lifetime.abort()
    this.queue.length = 0
  }
  async read(target?: ProjectSettingsTarget, legacy = false) {
    if (!this.io) return this.current.peek()
    const read = legacy ? loadAndValidateSettings : readAndValidateSettings
    const result = await read(this.io.files, {
      ...this.io.options?.(),
      onUserReadFailure: this.ready.peek() ? 'reject' : 'defaults',
      projectPath: target?.path,
      projectReadOnly: target?.readWriteAccess === false,
      projectSignal: target?.signal,
    })
    return result.settings
  }
  /** Registry changes can add and withdraw plugin fields while a project is open.
   * Only newly installed definitions should take their values from disk. */
  configure(catalog: ResolvedExtensionSettings) {
    if (this.disposed) return
    const previous = this.catalog
    this.catalog = catalog
    if (!previous) {
      this.catalogRevision++
      this.values.replace(createCatalogSettings(catalog))
      this.reload()
      return
    }
    const changed = new Set<string>()
    for (const category of new Set([
      ...Object.keys(previous),
      ...Object.keys(catalog),
    ])) {
      const before = previous[category] ?? {}
      const after = catalog[category] ?? {}
      for (const name of new Set([
        ...Object.keys(before),
        ...Object.keys(after),
      ])) {
        if (before[name] !== after[name]) changed.add(category + '.' + name)
      }
    }
    if (changed.size) {
      this.catalogRevision++
      this.refresh(changed)
    }
  }
  reload() {
    this.refresh()
  }
  private refresh(changed?: ReadonlySet<string>) {
    this.enqueue({
      run: async () => {
        const target = this.project.peek()
        try {
          const settings = await this.read(target)
          if (!this.disposed && !target?.signal?.aborted) {
            this.values.replace(settings, changed)
            // A full reload replaces pending in-memory edits with saved values.
            if (!changed) this.unsaved.clear()
          }
        } catch (error) {
          // A failed read must not leave withdrawn fields active or prevent new
          // plugins from finding their defaults.
          if (changed && !this.disposed && !target?.signal?.aborted)
            this.values.replace(
              createCatalogSettings(this.catalog ?? {}),
              changed
            )
          if (!this.disposed && !target?.signal?.aborted)
            toast.error(
              'Could not reload settings. Check the settings file and try again.'
            )
          return Promise.reject(error)
        } finally {
          if (!this.disposed) this.ready.value = true
        }
      },
    })
  }
  open(project: ProjectSettingsTarget) {
    this.enqueue({
      run: async () => {
        try {
          const settings = await this.read(project, true)
          if (!this.disposed && !project.signal?.aborted)
            this.install(settings, project)
        } catch (error) {
          if (
            !this.disposed &&
            !project.signal?.aborted &&
            !(error instanceof Error && error.name === 'AbortError')
          )
            console.error('Error loading project settings')
        }
      },
    })
  }
  private install(settings: SettingsType, project?: ProjectSettingsTarget) {
    batch(() => {
      this.unsaved.delete('project')
      this.project.value = project
      this.values.replace(settings)
    })
  }
  apply(settings: SettingsType, project?: ProjectSettingsTarget) {
    this.enqueue({ run: () => this.install(settings, project) })
  }
  clearProject() {
    this.enqueue({
      run: () =>
        batch(() => {
          this.unsaved.delete('project')
          this.project.value = undefined
          this.values.reset('project')
        }),
    })
  }
  private persist(level: SettingsLevel) {
    const io = this.io
    if (!io) return
    const project = level === 'project' ? this.project.peek() : undefined
    const definitions = io.options?.().extensionSettings
    return this.values
      .persist(project, (settings, target) =>
        saveSettings(
          io.files,
          settings,
          definitions,
          target?.path,
          target?.signal
        )
      )
      .then(
        () => {
          this.unsaved.delete(level)
        },
        (error: unknown) => {
          if (!this.disposed && !project?.signal?.aborted) {
            this.unsaved.add(level)
            toast.error(
              `Could not save ${level} settings. Check file access and retry the change.`
            )
          }
          return Promise.reject(error)
        }
      )
  }
  reset(level: SettingsLevel) {
    this.enqueue({
      run: () => {
        if (!this.writable(level)) return
        this.values.reset(level)
        const save = this.persist(level)
        if (save)
          return save.then(() => {
            if (!this.disposed) notifyReset(level)
          })
        notifyReset(level)
      },
    })
  }
  private writable(level: SettingsLevel) {
    const project = this.project.peek()
    return (
      level === 'user' ||
      !project ||
      (project.readWriteAccess && !project.signal?.aborted)
    )
  }
  edit = (
    path: string,
    level: SettingsLevel,
    value: unknown,
    persist = true,
    afterSave?: () => void
  ) => {
    if (this.disposed) return
    const token = {}
    const preview = !this.idle.peek() && this.values.canPreview(path, value)
    if (preview && this.writable(level))
      this.values.preview(path, level, value, token)
    this.enqueue({
      coalesce: preview ? `${path}.${level}.${persist}` : undefined,
      run: () => {
        if (!this.writable(level) || !this.values.accepts(path, value)) return
        const settings = this.values.set(path, level, value, token)
        const save = persist && this.persist(level)
        if (save)
          return save.then(() => {
            if (this.disposed) return
            notifyEdit(settings, path, level, value)
            afterSave?.()
          })
        notifyEdit(settings, path, level, value)
      },
    })
  }
}
