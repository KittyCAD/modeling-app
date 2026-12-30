import type { SceneExecutionSettings } from '@src/lib/kcl/scene/executionSettings'
import { kclExecutionSettingsService } from '@src/lib/kcl/scene/executionSettingsContract'
import {
  computed,
  type ReadonlySignal,
  type Signal,
  signal,
} from '@preact/signals-core'
import type { ApiFile } from '@rust/kcl-lib/bindings/FrontendApi'
import { KclManager } from '@src/lang/KclManager'
import { lspService } from '@src/lang/lsp/registry/contract'
import type { App } from '@src/lib/app'
import { getAutomaticallyRenderEnabledFromSettings } from '@src/lib/automaticRendering'
import { getProjectInfo, isPathNotFoundError } from '@src/lib/desktop'
import type { ConnectionManager } from '@src/lib/engineConnection'
import {
  type Notifications,
  notificationsService,
} from '@src/lib/notifications/registry/contract'
import { getStringAfterLastSeparator } from '@src/lib/paths'
import { markOnce } from '@src/lib/performance'
import type {
  FileEntry,
  Project,
  LegacyProjectMetadata,
} from '@src/lib/project'
import { File } from '@src/lib/projectSession/file'
import type { TextFileIO } from '@src/lib/projectSession/textFileIO'
import { resetCameraAfterExecution } from '@src/lib/resetCameraPosition'
import type RustContext from '@src/lib/rustContext'
import { getSettingsFromActorContext } from '@src/lib/settings/settingsUtils'
import { reportRejection } from '@src/lib/trap'
import { uuidv4 } from '@src/lib/utils'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { CommandBarActorType } from '@src/machines/commandBarMachine'
import type { SettingsActorType } from '@src/machines/settingsMachine'
import type { UserFeaturesSettleService } from '@src/machines/userFeaturesMachine'
import { type FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import type { KeymapService } from '@src/registry/contracts/keymap'
import {
  type ProjectSessionService,
  projectSession,
} from '@src/registry/contracts/projectSession'

// Each of our singletons has dependencies on _other_ singletons, so importing
// can easily become cyclic. Each will have its own Singletons type.
export interface ProjectSystemDeps {
  /** Live metadata for the editor owning cloud saves and thumbnails. */
  project: ReadonlySignal<
    (LegacyProjectMetadata & Pick<Project, 'cloudProjectId'>) | undefined
  >
  /** Storage access for editor-owned export and thumbnail workflows. */
  fileOperations: FileOperationsRegistryService
  notifications?: () =>
    | Pick<Notifications, 'info' | 'error' | 'scopeSignal'>
    | undefined
  textFileIO: TextFileIO
  modelingReady?: () => Promise<void>
  projectSession?: Pick<
    ProjectSessionService,
    'editorChanged' | 'writeThumbnail' | 'storageFor'
  >
  wasmInstancePromise: Promise<ModuleType>
  settings: SettingsActorType
  kclExecutionSettings: SceneExecutionSettings
  commandBar: CommandBarActorType
  projectPath: Signal<string>
  engineCommandManager: ConnectionManager
  rustContext: RustContext
  userFeatures: UserFeaturesSettleService
  keymap?: KeymapService
}

/**
 * A project contains 0 or more editors, one of which is the "executing" one
 * that connects to the geometry engine.
 */
export class ZDSProject {
  private nextFileId = 0
  files: File[] = []
  get path() {
    return this.projectIORefSignal.value.path
  }
  get name() {
    return this.projectIORefSignal.value.name
  }
  /** Editors are referenced via Signal in case the file name itself is changed. */
  public editors = new Map<Signal<string>, KclManager>()
  #executingPath = signal<Signal<string> | null>(null)
  public executingEditor = computed(() =>
    this.#executingPath.value
      ? this.editors.get(this.#executingPath.value)
      : null
  )
  /** The currently-executing file's info as a FileEntry */
  executingFileEntry = computed<FileEntry>(() => ({
    name: getStringAfterLastSeparator(this.#executingPath.value?.value ?? ''),
    path: this.#executingPath.value?.value ?? '',
    children: [],
  }))

  private modelingPreparation: Promise<void> = Promise.resolve()
  get modelingReady() {
    return this.modelingPreparation
  }
  private fileWatcherId = uuidv4()

  constructor(
    public projectIORefSignal: Signal<Project>,
    private app: App,
    public readonly textFileIO: TextFileIO
  ) {
    this.files = this.collectProjectFiles(projectIORefSignal.value)
    this.textFileIO.watch(
      projectIORefSignal.value.path,
      this.fileWatcherId,
      this.onUpdateFromDisk
    )
  }

  /** Clean up resources and watchers for Project */
  public close() {
    const editor = this.executingEditor.peek()
    this.app.registry
      .optional(lspService)
      ?.onProjectClose(
        editor ? this.executingFileEntry.peek() : null,
        this.path,
        false
      )
    editor?.resetForFileSwitch()
    this.closeAllEditors()
    this.textFileIO.unwatch(
      this.projectIORefSignal.value.path,
      this.fileWatcherId
    )
  }

  /** Open a project, with the option to open an initial editor too */
  static async open(projectRef: Signal<Project>, app: App) {
    return new ZDSProject(
      projectRef,
      app,
      app.registry.required(projectSession).textFileIO
    )
  }

  get executingPath() {
    return this.#executingPath.value?.value ?? null
  }
  set executingPath(newPath: string | null) {
    // TODO: Clear current executing editor's execution status

    if (newPath === null) {
      this.executingEditor.peek()?.setSceneSettingsActive(false)
      this.#executingPath.value = null
      return
    }
    const foundPathSignal = this.findEditor(newPath)
    if (!foundPathSignal) {
      return
    }
    const found = foundPathSignal[1]
    if (found) {
      // TODO: Reconfigure the editor to be an executing one
    }
    const previous = this.executingEditor.peek()
    const changedEditor = previous !== found
    if (changedEditor) previous?.setSceneSettingsActive(false)
    this.#executingPath.value = foundPathSignal[0]
    if (changedEditor) found.setSceneSettingsActive(true)
  }
  get executingPathSignal() {
    return this.#executingPath
  }
  findEditor(path: string) {
    return Array.from(this.editors.entries()).find(([p]) => p.value === path)
  }

  // Saving some keystrokes
  private set = this.editors.set.bind(this.editors)

  async openEditor(
    path: string,
    /** TODO: Remove providedEditor, replace with options about if the editor is the executing one
     * once the app can handle not having a KclManager.
     */
    providedEditor?: KclManager,
    /** TODO: Remove `providedCode` once no tests rely on initializing
     * editor state through localstorage.
     */
    providedCode?: string,
    isExecuting = true,
    assertCurrent: () => void = () => {},
    options: { deferModeling?: boolean } = {}
  ) {
    const foundEditor = this.findEditor(path)
    const found = foundEditor?.[1]
    if (
      found &&
      (!providedEditor || found !== providedEditor || found.path === path)
    ) {
      console.warn(`Attempted to overwrite editor with path "${path}"`)
      return found
    }

    const systemDeps: ProjectSystemDeps = {
      project: this.projectIORefSignal,
      fileOperations: this.app.fileOperations,
      notifications: () => this.app.registry.optional(notificationsService),
      textFileIO: this.textFileIO,
      modelingReady: () => this.modelingPreparation,
      projectSession: this.app.projectSession,
      wasmInstancePromise: this.app.wasmPromise,
      commandBar: this.app.commands.actor,
      settings: this.app.settings.actor,
      kclExecutionSettings: this.app.registry.required(
        kclExecutionSettingsService
      ),
      engineCommandManager: this.app.engineCommandManager,
      rustContext: this.app.rustContext,
      userFeatures: this.app.userFeatures,
      projectPath: computed(() => this.projectIORefSignal.value.path),
    }

    if (providedEditor) {
      providedEditor.systemDeps.project = systemDeps.project
      providedEditor.systemDeps.projectPath = systemDeps.projectPath
      providedEditor.systemDeps.modelingReady = systemDeps.modelingReady
    }

    const foundFileIndex = this.files.findIndex((f) => f.path === path)
    if (providedEditor && providedEditor.path !== path) {
      const previousEditorFileIndex = this.files.findIndex(
        (file) => file === providedEditor
      )
      if (previousEditorFileIndex > -1) {
        this.files[previousEditorFileIndex] = new File(
          providedEditor.path,
          this.textFileIO,
          providedEditor.id
        )
      }
    }
    const newEditor = await KclManager.fromFile(
      foundFileIndex > -1
        ? this.files[foundFileIndex]
        : new File(path, this.textFileIO, this.nextFileId++),
      systemDeps,
      providedEditor,
      providedCode,
      // Project-level file opens refresh Rust with the full project snapshot
      // below. Do not let the reused editor send update_file for a new file ID
      // before that snapshot has registered the file.
      {
        shouldSyncRustOnOpen: !providedEditor,
        backgroundSave: options.deferModeling,
        assertCurrent,
      }
    )
    assertCurrent()

    // Splice our new editor into our files array
    if (foundFileIndex > -1) {
      this.files[foundFileIndex] = newEditor
    } else {
      // We must be opening a new file as an editor
      this.files = [...this.files, newEditor]
    }

    if (newEditor.path !== path) {
      newEditor.path = path
    }

    // A reused editor owns only its current path; older buffers live in its history/save cache.
    for (const [key, editor] of this.editors) {
      if (editor === newEditor && key.peek() !== path) this.editors.delete(key)
    }
    this.set(this.findEditor(path)?.[0] ?? signal(path), newEditor)

    // Initialize a snapshot of the project for Rust
    // to have for executions and code mods
    if (isExecuting) {
      this.executingPath = path
    }

    const assertModelingCurrent = () => {
      assertCurrent()
      if (
        this.app.project !== this ||
        (isExecuting && this.executingPath !== path)
      ) {
        // eslint-disable-next-line suggest-no-throw/suggest-no-throw
        throw new DOMException('Superseded editor preparation', 'AbortError')
      }
    }
    const prepareModeling = async () => {
      assertModelingCurrent()
      markOnce('project/startCollectFiles')
      const apiFiles = await this.getAllKclFiles()
      markOnce('project/endCollectFiles')
      assertModelingCurrent()

      markOnce('project/startSendProjectToWasm')
      await newEditor.rustContext
        .sendOpenProject(path, apiFiles)
        .catch(reportRejection)
      markOnce('project/endSendProjectToWasm')
      assertModelingCurrent()
    }
    const renderModeling = async () => {
      assertModelingCurrent()
      if (
        isExecuting &&
        providedEditor &&
        newEditor.engineCommandManager.connection?.connected
      ) {
        await newEditor.executeCode(newEditor.code, {
          frameScene: async () => {
            assertModelingCurrent()
            await resetCameraAfterExecution({
              sceneInfra: newEditor.sceneInfra,
              settingsActor: this.app.settings.actor,
              respectManualInteraction: true,
            })
          },
        })
      }
    }
    const reportPreparationFailure = (error: unknown) => {
      if (!(error instanceof DOMException && error.name === 'AbortError'))
        reportRejection(error)
    }
    if (options.deferModeling) {
      this.modelingPreparation = this.modelingPreparation
        .catch(() => undefined)
        .then(prepareModeling)
        .catch(reportPreparationFailure)
      void this.modelingPreparation
        .then(renderModeling)
        .catch(reportPreparationFailure)
    } else {
      await prepareModeling()
      await renderModeling()
    }
    return newEditor
  }

  closeEditor(path: string) {
    const foundPathSignal = this.findEditor(path)
    if (!foundPathSignal) {
      console.warn(`Attempted to close nonexistent editor with path "${path}"`)
      return
    }
    if (this.executingEditor.peek() === foundPathSignal[1]) {
      this.executingPath = null
    }
    foundPathSignal[1].close()
    this.editors.delete(foundPathSignal[0])
  }

  closeAllEditors() {
    this.executingPath = null
    for (const editor of this.editors.values()) {
      editor.close()
    }
    this.editors.clear()
  }

  /** Handle updates from the disk representation of the project */
  private onUpdateFromDisk = (eventType: string, path: string) => {
    const foundEditorKey = Array.from(this.editors.keys()).find(
      (pathSignal) => pathSignal.value === path
    )

    // We ignore all currently-opened editors. The project watcher is meant
    // only to notify about the rest of the project's updates, and pass them
    // into the currently-executing editor.
    if (foundEditorKey) {
      return
    }

    const editor = this.executingEditor.value
    const foundFile = this.files.find((f) => f.path === path)

    if (path.endsWith('.kcl')) {
      switch (eventType) {
        case 'add':
          const newFile =
            foundFile ?? new File(path, this.textFileIO, this.nextFileId++)
          if (!foundFile) this.files.push(newFile)
          newFile
            .asRustApiFile()
            .then((file) => editor?.rustContext.sendAddFile(file))
            .catch(reportRejection)
          break
        case 'change':
          if (foundFile && path !== this.executingPath) {
            this.modelingReady
              .then(() => foundFile.read())
              .then((text) => {
                if (
                  this.app.project === this &&
                  this.files.includes(foundFile) &&
                  path !== this.executingPath
                )
                  return editor?.rustContext.sendUpdateFile(foundFile.id, text)
              })
              .catch(reportRejection)
          }
          break
        case 'unlink':
          const foundIndex = this.files.findIndex((f) => f.path === path)
          if (foundIndex >= 0 && path !== this.executingPath && foundFile) {
            this.files = this.files.filter((_, i) => i !== foundIndex)
            editor?.rustContext
              .sendRemoveFile(foundFile.id)
              .catch(reportRejection)
          }
      }
    }
  }

  /** Recursively gather KCL files in this project, without reading in their content */
  private collectProjectFiles = (
    fileOrDir: FileEntry,
    files: File[] = []
  ): File[] => {
    if (fileOrDir.children) {
      for (let entry of fileOrDir.children) {
        if (entry.children === null && entry.name.endsWith('.kcl')) {
          const id = this.nextFileId++
          const path = entry.path
          files.push(new File(path, this.textFileIO, id))
        } else {
          this.collectProjectFiles(entry, files)
        }
      }
    }

    return files
  }

  /** Get all the KCL files in this project as a flat array. */
  private async getAllKclFiles(): Promise<ApiFile[]> {
    const editor = this.executingEditor.peek()
    const missing = new Set<File>()
    const files = await Promise.all(
      this.files.map(async (file) => {
        if (editor?.path === file.path)
          return { id: file.id, path: file.path, text: editor.code }
        const pending = editor?.getPendingFileCode(file.path)
        if (pending !== undefined)
          return { id: file.id, path: file.path, text: pending }
        try {
          return await file.asRustApiFile()
        } catch (error) {
          if (!isPathNotFoundError(error)) return Promise.reject(error)
          // Deletion may precede its watch notification, including in OPFS.
          // A missing dependency belongs to the executor's diagnostics, not a
          // failed snapshot rebuild that leaves the previous file active.
          missing.add(file)
          return undefined
        }
      })
    )
    this.files = this.files.filter((file) => !missing.has(file))
    return files.filter((file) => file !== undefined)
  }

  /** Read through the storage authority before a new sketch/segment is generated. */
  async prepareForSketchInsertion() {
    const editor = this.executingEditor.peek()
    if (!editor)
      return Promise.reject(new Error('No active editor for sketch insertion.'))
    const isCurrent = () =>
      this.app.project === this && this.executingEditor.peek() === editor
    const storage = this.app.projectSession.storageFor(this.path)
    await editor.refreshFileBeforeSketchInsertion(async (isFileCurrent) => {
      const update = await storage.refresh(() => isCurrent() && isFileCurrent())
      if (update?.refreshed)
        await this.reloadFilesFromStorage(() => isCurrent() && isFileCurrent())
    })
    if (!isCurrent())
      return Promise.reject(
        new Error('The project changed before sketch insertion.')
      )
  }

  /** Rebuild the complete Rust snapshot after an authoritative storage refresh. */
  async reloadFilesFromStorage(isCurrent: () => boolean) {
    const editor = this.executingEditor.value
    if (!editor || !isCurrent()) return
    const project = await getProjectInfo(
      this.app.fileOperations,
      this.path,
      await this.app.wasmPromise,
      {
        createMissingEntrypoint: false,
        readOnly: !this.app.projectSession
          .storageFor(this.path)
          .writeAvailability.peek().writable,
      }
    )
    if (!isCurrent()) return
    const existing = new Map(this.files.map((file) => [file.path, file]))
    const files = this.collectProjectFiles(project).map(
      (file) => existing.get(file.path) ?? file
    )
    const apiFiles = await Promise.all(
      files.map((file) => file.asRustApiFile())
    )
    if (!isCurrent() || this.executingEditor.value !== editor) return
    this.files = files
    this.projectIORefSignal.value = {
      ...this.projectIORefSignal.value,
      ...project,
      cloudProjectId: this.projectIORefSignal.value.cloudProjectId,
    }
    for (const [, openEditor] of this.editors)
      if (
        openEditor !== editor &&
        !files.some((file) => file.path === openEditor.path)
      )
        this.closeEditor(openEditor.path)
    // The controller navigates to the default file when the executing file was
    // removed. Never execute the deleted editor's stale buffer.
    const currentFile = apiFiles.find((file) => file.path === editor.path)
    if (!currentFile) return
    if (!editor.hasUnsavedLocalChanges() || editor.code === currentFile.text)
      editor.synchronizeCurrentEditorAfterDirectGlobalReplay({
        filePath: editor.path,
        nextContent: currentFile.text,
        shouldSyncRust: false,
      })
    else currentFile.text = editor.code
    await editor.rustContext.sendOpenProject(editor.path, apiFiles)
    if (!isCurrent() || this.executingEditor.value !== editor) return
    if (editor.engineCommandManager.connection?.connected) {
      if (editor.modelingState?.matches('sketchSolveMode')) {
        // Rebuild the live sketch as well as Rust's file registry. A plain file
        // snapshot leaves handles and tool previews on the previous geometry.
        // Receiving a snapshot must not upload a fresh thumbnail/revision.
        editor.scheduleCurrentCodeExecution(false, { updateThumbnail: false })
        await editor.flushPendingEditorExecution()
      } else if (
        getAutomaticallyRenderEnabledFromSettings(
          getSettingsFromActorContext(this.app.settings.actor)
        )
      )
        void editor
          .executeCode(editor.code, { updateThumbnail: false })
          .catch(reportRejection)
    }
  }

  /**
   * Keep Rust's project file registry aligned while Zookeeper history replay
   * applies create/update/delete changes directly to the browser file system.
   * Normal editor writes only touch the active file, so replay needs this
   * explicit multi-file synchronization path.
   */
  async syncReplayedFilesToRust(
    replayFiles: readonly {
      absolutePath: string
      nextContent: string | null
    }[]
  ) {
    const editor = this.executingEditor.value
    if (!editor) return

    for (const replayFile of replayFiles) {
      const foundIndex = this.files.findIndex(
        (file) => file.path === replayFile.absolutePath
      )
      const foundFile = this.files[foundIndex]

      if (replayFile.nextContent === null) {
        if (!foundFile) continue
        this.files = this.files.filter((_, index) => index !== foundIndex)
        await editor.rustContext
          .sendRemoveFile(foundFile.id)
          .catch(reportRejection)
        continue
      }

      if (foundFile) {
        await editor.rustContext
          .sendUpdateFile(foundFile.id, replayFile.nextContent)
          .catch(reportRejection)
        continue
      }

      const newFile = new File(
        replayFile.absolutePath,
        this.textFileIO,
        this.nextFileId++
      )
      this.files.push(newFile)
      await editor.rustContext
        .sendAddFile({
          id: newFile.id,
          path: newFile.path,
          text: replayFile.nextContent,
        })
        .catch(reportRejection)
    }
  }
}
