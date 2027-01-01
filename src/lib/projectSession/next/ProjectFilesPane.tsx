import type { OpenWorkspaceFile } from '@src/lib/workspaces/registry/contract'
import { FilePreviewRequired } from '@src/lib/editors/textSource'
import {
  isExtensionARelevantExtension,
  toProjectRelativePath,
} from '@src/lib/paths'
import { isPlaywright } from '@src/lib/isPlaywright'
import {
  pendingFileOpen,
  filePreview,
  playwrightFileReads,
} from '@src/lib/projectSession/next/pendingFileOpen'
import type { FileEntry } from '@src/lib/project'
import {
  batch,
  computed,
  effect,
  type ReadonlySignal,
} from '@preact/signals-core'
import type { ProjectHistory } from '@src/lib/projectSession/next/history'
import type { ProjectStorage } from '@src/lib/projectSession/storage'
import { projectPaneData } from '@src/lib/projectSession/next/projectPaneData'
import { useSignals } from '@preact/signals-react/runtime'
import {
  listProjectFiles,
  visibleEntries,
} from '@src/lib/projectSession/next/fileTree'
import { use, useMemo, useRef, useState, useCallback } from 'react'
import { FilesPane } from '@src/lib/projectExplorer/FilesPane'
import {
  ProjectExplorerTree,
  type ProjectExplorerHost,
} from '@src/components/Explorer/ProjectExplorer'
import { withCreationPlaceholders } from '@src/components/Explorer/placeholders'
import { isPathWithinFileExplorerEntry } from '@src/components/Explorer/utils'
import { selectCommand } from '@src/lib/commandUtils'
import {
  DEFAULT_DEFAULT_LENGTH_UNIT,
  FILE_EXT,
  PROJECT_SETTINGS_FILE_NAME,
} from '@src/lib/constants'
import { loadProjectEditor } from '@src/lib/editors/loadProjectEditor'
import type {
  EditorAreaGroup,
  EditorsService,
} from '@src/lib/editors/registry/contract'
import fsZds from '@src/lib/fs-zds'

import type {
  OpenProjectSession,
  ProjectSessionService,
} from '@src/lib/projectSession/next/contract'
import { pendingFileRemovals } from '@src/lib/projectSession/next/pendingFileRemovals'
import { getProjectContents } from '@src/lib/projectSession/next/utils'
import { PROJECT_ARCHIVE_COMMAND } from '@src/lib/projectSession/registry/menuCommands'
import { renameDefaultFile } from '@src/lib/save/renameDefaultFile'
import type { EditorSave } from '@src/lib/save/registry/contract'
import { isErr, report, reportRejection } from '@src/lib/trap'
import toast from 'react-hot-toast'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { CommandSystemService } from '@src/registry/contracts/commands'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import type { KeymapService } from '@src/registry/contracts/keymap'
import type { ProjectExplorerRowContextMenuItem } from '@src/registry/contracts/projectExplorer'
import type { SettingsRegistryService } from '@src/registry/contracts/settings'

type FileOpenIntent = 'open' | 'revealCode' | 'newTab'

/** File membership, writes and undo belong to this opening even when another tab has focus. */
export function createProjectPaneFiles(
  session: OpenProjectSession,
  projects: ProjectSessionService,
  editors: EditorsService,
  files: FileOperationsRegistryService,
  save?: EditorSave,
  history?: ProjectHistory,
  storage?: ProjectStorage,
  navigateFile?: OpenWorkspaceFile,
  activeTab?: ReadonlySignal<string | undefined>
) {
  const root = session.project.peek().contents.path
  const isLive = () => !session.signal.aborted
  const entries = computed(() =>
    listProjectFiles(session.project.value.contents.children)
  )
  const canPresent = () =>
    isLive() && projects.currentSession.peek() === session
  const readOnly = computed(
    () =>
      !isLive() ||
      !session.project.value.metadata.readWriteAccess ||
      storage?.readOnly?.value === true ||
      storage?.writeAvailability.value.writable === false
  )
  const openRequest = pendingFileOpen(session.signal)
  let latestRefresh = 0
  const refresh = async () => {
    if (!isLive()) return
    const request = ++latestRefresh
    const previous = session.project.peek().contents
    const contents = await getProjectContents(files, root, session.signal)
    // A newer scan or a file mutation can supersede this directory read.
    if (
      !isLive() ||
      request !== latestRefresh ||
      session.project.peek().contents !== previous
    )
      return
    const error = projects.updateProject(session, {
      ...session.project.peek(),
      contents,
    })
    if (isErr(error)) return Promise.reject(error)
  }
  const codeOrSelectedArea = (view: EditorAreaGroup) => {
    const { available, selected } = editors.areaState(view).peek()
    return available.some((area) => area.id === 'editors.code')
      ? 'editors.code'
      : selected?.id
  }
  const open = async (
    path: string,
    {
      intent,
      approvedBytes,
      active,
    }: {
      intent?: FileOpenIntent
      active?: EditorAreaGroup
      approvedBytes?: number
    } = {}
  ) => {
    if (!canPresent()) return
    openRequest.peek()?.abort()
    // Reopening the same URL won't remount the Workspace. Reveal the Area in
    // this Tab's presentation, even if another Tab shares the Editor.
    if (
      intent !== 'newTab' &&
      active?.editor.src.peek() === path &&
      (intent === 'revealCode' ||
        active.editor.classification.peek()?.languageId !== 'kcl')
    ) {
      editors.revealArea(active.id, codeOrSelectedArea(active))
      return active
    }
    const controller = new AbortController()
    const tab = activeTab?.peek()
    const stop = effect(() => {
      if (activeTab?.value !== tab) controller.abort()
    })
    openRequest.value = controller
    try {
      const signal = AbortSignal.any([session.signal, controller.signal])
      if (isPlaywright()) await playwrightFileReads(session.signal).get(path)
      if (!canPresent() || signal.aborted) return
      const editor = await loadProjectEditor(
        path,
        editors,
        () => projects,
        () => files,
        {
          reuseExisting: true,
          approvedBytes,
          signal,
        }
      )
      if (signal.aborted || !canPresent()) return
      if (editor instanceof FilePreviewRequired) return editor
      if (isErr(editor)) return Promise.reject(editor)
      const view =
        editors.areaGroups.peek().find((view) => view.editor === editor) ??
        editors.createAreaGroup(editor)
      if (isErr(view)) return Promise.reject(view)
      // The route loader reuses this editor once the preview has been approved.
      if (navigateFile) {
        navigateFile(path, intent === 'newTab' ? 'newTab' : undefined)
        return view
      }
      editors.revealArea(
        view.id,
        intent === 'revealCode' ||
          editor.classification.peek()?.languageId !== 'kcl'
          ? codeOrSelectedArea(view)
          : undefined
      )
      return view
    } finally {
      stop()
      if (openRequest.peek() === controller) openRequest.value = undefined
    }
  }
  const openCreatedFile = async (path: string) => {
    if (!isLive()) return
    const error = projects.applyFileMutation(session, { type: 'created', path })
    if (isErr(error)) return Promise.reject(error)
    await open(path)
  }
  const flush = async (
    editor: Parameters<EditorSave['save']>[0] | undefined
  ) => {
    if (!isLive() || (editor && editors.openingFor(editor) !== session))
      return false
    if (!editor || !save || !save.state(editor).peek().dirty) return true
    const error = await save.save(editor)
    if (isErr(error)) return Promise.reject(error)
    return isLive()
  }
  const safeMutation = (path: string) => {
    if (!isLive()) return false
    if (readOnly.peek()) return new Error('The project is read-only.')
    if (path === root || !isPathWithinFileExplorerEntry(path, root))
      return new Error('This path is outside the open project.')
    return true
  }

  const move = async (from: string, to: string) => {
    const source = safeMutation(from)
    const destination = safeMutation(to)
    if (isErr(source)) return Promise.reject(source)
    if (isErr(destination)) return Promise.reject(destination)
    if (!source || !destination || from === to) return false
    const related = () =>
      editors.editors
        .peek()
        .filter(
          (editor) =>
            editors.openingFor(editor) === session &&
            isPathWithinFileExplorerEntry(editor.src.peek(), from)
        )
    for (const editor of related()) if (!(await flush(editor))) return false
    if (!isLive()) return false

    const configured = session.project.peek().metadata.defaultFile
    const entrypoint = configured && fsZds.resolve(root, configured)
    const settings = fsZds.join(root, PROJECT_SETTINGS_FILE_NAME)
    const movedEntrypoint =
      entrypoint &&
      entrypoint !== settings &&
      isPathWithinFileExplorerEntry(entrypoint, from)
        ? entrypoint
        : undefined
    const mutate = async () => {
      if (!isLive()) return false
      if (readOnly.peek()) return new Error('The project is read-only.')
      await files.rename(from, to)
      if (movedEntrypoint && save) {
        const error = await renameDefaultFile({
          session,
          projects,
          files,
          editors,
          saving: save,
          source: movedEntrypoint,
          destination: fsZds.join(to, fsZds.relative(from, movedEntrypoint)),
        }).catch(reportRejection)
        if (isErr(error)) reportRejection(error)
      }
      if (!isLive()) return false
      return batch(() => {
        const treeError = projects.applyFileMutation(session, {
          type: 'renamed',
          source: from,
          destination: to,
        })
        for (const editor of related()) {
          const src = editor.src.peek()
          if (!src || editor.signal.aborted) continue
          const error = editors.setSource(
            editor.id,
            fsZds.join(to, fsZds.relative(from, src))
          )
          if (isErr(error)) return error
        }
        return treeError ?? true
      })
    }
    // Include unopened files in case an in-flight open finishes during the move.
    const sources = [
      from,
      ...(movedEntrypoint ? [settings] : []),
      ...entries
        .peek()
        .map(({ path }) => path)
        .filter((path) => isPathWithinFileExplorerEntry(path, from)),
      ...related().flatMap((editor) => editor.src.peek() ?? []),
    ]
    const result = save
      ? await save.withSourceLock(sources, mutate)
      : await mutate()
    if (isErr(result)) return Promise.reject(result)
    return result
  }
  const rename: ProjectExplorerHost['rename'] = async (from, to) => {
    if (!(await move(from, to))) return
    history?.record({
      undo: () => move(to, from),
      redo: () => move(from, to),
    })
  }

  const removeWhileReadOnly = async <T,>(
    path: string,
    removeFromStorage: () => Promise<T>
  ) => {
    const allowed = safeMutation(path)
    if (isErr(allowed)) {
      return Promise.reject(allowed)
    }
    if (!allowed) {
      return
    }

    const pending = pendingFileRemovals(session)
    const removal = { path }
    pending.value = [...pending.peek(), removal]
    const related = () =>
      editors.editors
        .peek()
        .filter(
          (editor) =>
            editors.openingFor(editor) === session &&
            isPathWithinFileExplorerEntry(editor.src.peek(), path)
        )
    try {
      for (const editor of related()) {
        if (!(await flush(editor))) {
          return
        }
      }
      if (!isLive()) {
        return
      }
      if (readOnly.peek())
        return Promise.reject(new Error('The project is read-only.'))
      const result = await removeFromStorage()
      if (!isLive()) {
        return
      }
      // Publish the deletion and close its Editors together. Otherwise the
      // Workspace can try to reopen a deleted entrypoint before the next scan.
      batch(() => {
        const error = projects.applyFileMutation(session, {
          type: 'deleted',
          path,
        })
        if (isErr(error)) reportRejection(error)
        for (const editor of related()) {
          editors.closeEditor(editor.id)
        }
      })
      return { result }
    } finally {
      pending.value = pending.peek().filter((entry) => entry !== removal)
    }
  }
  const remove: ProjectExplorerHost['remove'] = async (
    path,
    wasActive,
    fallback
  ) => {
    const removed = await removeWhileReadOnly(path, async () => {
      if (!history) {
        return files.remove(path)
      }
      return storage
        ? storage.removeWithHistory(path)
        : files.removeWithSnapshot(path).then((snapshot) => ({
            undo: () => files.replayDeletion(snapshot, true),
            redo: () => files.replayDeletion(snapshot, false),
          }))
    })
    if (!removed || !isLive()) {
      return
    }
    const deletion = removed.result
    if (deletion) {
      history?.record({
        undo: async () => {
          if (!isLive()) {
            return false
          }
          if (readOnly.peek()) return false
          await deletion.undo()
          if (!isLive()) return false
          await refresh().catch(reportRejection)
          return isLive()
        },
        redo: async () => {
          if (!(await removeWhileReadOnly(path, () => deletion.redo()))) {
            return false
          }
          await refresh().catch(reportRejection)
          return isLive()
        },
      })
    }
    await refresh()
    if (!wasActive || !isLive()) return
    const next =
      entries.peek().find(({ path }) => path === fallback) ??
      entries
        .peek()
        .find(
          ({ path, children }) => children === null && path.endsWith(FILE_EXT)
        )
    if (next) await open(next.path)
  }
  return {
    readOnly,
    refresh,
    open,
    openCreatedFile,
    rename,
    remove,
    flush,
    entries,
    isCurrent: canPresent,
    canWrite: () => isLive() && !readOnly.peek(),
  }
}

// The selected file may open in a different workspace with a new tree.
const pendingTreeFocus = new WeakMap<AbortSignal, string | undefined>()

export type ProjectFileInputs = {
  activeTab?: ReadonlySignal<string | undefined>
  active?: EditorAreaGroup
  session: OpenProjectSession
  editors: EditorsService
  projects: ProjectSessionService
  files: FileOperationsRegistryService
  settings: SettingsRegistryService
  wasm: Promise<ModuleType>
  save?: EditorSave
  history?: ProjectHistory
  storage?: ProjectStorage
  getImportAction: (
    target: EditorAreaGroup
  ) => ((path: string) => void) | undefined
  openFile?: OpenWorkspaceFile
}

/** Both the tree and switcher use the same preview, approval and import lifetime. */
function createFileSelection(
  {
    session,
    editors,
    projects,
    active,
    activeTab,
    openFile,
    getImportAction,
  }: ProjectFileInputs,
  actions: ReturnType<typeof createProjectPaneFiles>,
  wasmInstance: ModuleType
) {
  return function open(path: string, intent: FileOpenIntent = 'open') {
    const tab = activeTab?.peek()
    const preview = filePreview(session.signal)
    preview.value = undefined
    const target =
      active?.editor.classification.peek()?.languageId === 'kcl'
        ? active
        : editors
            .areaGroupsForProject(session)
            .findLast(
              (view) => view.editor.classification.peek()?.languageId === 'kcl'
            )
    async function importFromPreview(target: EditorAreaGroup) {
      const selectedPreview = preview.peek()
      const isCurrent = () =>
        activeTab?.value === tab &&
        !session.signal.aborted &&
        !target.editor.signal.aborted &&
        projects.currentSession.value === session &&
        preview.value === selectedPreview &&
        !actions.readOnly.value &&
        !target.editor.readOnly.value &&
        editors.areaGroups.value.includes(target)
      if (!selectedPreview || !isCurrent()) return

      const source = target.editor.src.peek()
      if (source && selectedPreview.owner !== target.id) openFile?.(source)
      editors.revealArea(target.id)
      const isStillRevealing = () =>
        editors.areaToReveal.value?.id === target.id && isCurrent()
      const lifetime = AbortSignal.any([
        session.signal,
        target.editor.signal,
        AbortSignal.timeout(30_000),
      ])
      const ready = Promise.withResolvers<ReturnType<typeof getImportAction>>()
      const cancel = () => ready.resolve(undefined)
      lifetime.addEventListener('abort', cancel, { once: true })
      // Revealing the KCL editor can precede its Modeling Area mounting.
      const stop = effect(() => {
        if (lifetime.aborted || !isStillRevealing()) return cancel()
        const startImport = getImportAction(target)
        if (startImport) ready.resolve(startImport)
      })
      try {
        const startImport = await ready.promise
        if (!isStillRevealing()) return
        if (!startImport) {
          report(
            'Modeling did not become ready. Open the file preview and try importing again.',
            { showToast: true }
          )
          return
        }
        preview.value = undefined
        startImport(
          toProjectRelativePath(session.project.peek().contents.path, path)
        )
      } finally {
        stop()
        lifetime.removeEventListener('abort', cancel)
      }
    }
    const importFile =
      target &&
      !actions.readOnly.peek() &&
      isExtensionARelevantExtension(path, wasmInstance.import_file_extensions())
        ? () => {
            importFromPreview(target).catch(reportRejection)
          }
        : undefined
    const load = async (approvedBytes?: number) => {
      if (activeTab?.peek() !== tab) return
      const result = await actions.open(path, { intent, approvedBytes, active })
      if (!result || activeTab?.peek() !== tab || !actions.isCurrent()) return
      if (result instanceof FilePreviewRequired) {
        if (intent === 'newTab' && result.size === undefined) {
          toast.error(
            `Cannot open "${fsZds.basename(path)}" in a new tab. ${result.message}`,
            { id: 'binary-file-new-tab' }
          )
          return
        }
        if (!active) return Promise.reject(result)
        const approve = () => {
          if (
            activeTab?.peek() !== tab ||
            preview.peek()?.openAnyway !== approve
          )
            return
          preview.value = undefined
          load(result.size).catch(reportRejection)
        }
        preview.value = {
          owner: active.id,
          hiddenDocument: active.editor,
          message: result.message,
          openAnyway: result.size === undefined ? undefined : approve,
          importFile,
        }
        editors.revealArea(active.id, 'editors.code')
      } else if (importFile) {
        preview.value = { owner: result.id, importFile }
      }
    }
    load().catch(reportRejection)
  }
}

export function useProjectFiles(inputs: ProjectFileInputs) {
  const {
    session,
    editors,
    projects,
    files,
    settings,
    wasm,
    save,
    history,
    storage,
    openFile,
    activeTab,
  } = inputs
  const wasmInstance = use(wasm)
  const snapshot = session.project.value
  const actions = useMemo(
    () =>
      createProjectPaneFiles(
        session,
        projects,
        editors,
        files,
        save,
        history,
        storage,
        openFile,
        activeTab
      ),
    [
      session,
      projects,
      editors,
      files,
      save,
      history,
      storage,
      openFile,
      activeTab,
    ]
  )
  const readOnly = actions.readOnly.value
  const showAllFiles =
    settings.current.value.app.showAllFiles.currentSignal.value
  const children = useMemo(
    () =>
      showAllFiles
        ? snapshot.contents.children
        : visibleEntries(snapshot.contents.children),
    [snapshot.contents.children, showAllFiles]
  )
  const open = createFileSelection(inputs, actions, wasmInstance)
  return { actions, open, children, snapshot, wasmInstance, readOnly }
}

export function ProjectFilesPane(
  props: ProjectFileInputs & {
    commands: CommandSystemService
    keymap?: KeymapService
    rowItems: readonly ProjectExplorerRowContextMenuItem[]
  }
) {
  useSignals()
  const { active, commands, keymap, rowItems, files, settings, openFile } =
    props
  const { actions, open, children, snapshot, wasmInstance, readOnly } =
    useProjectFiles(props)
  const visible = useRef(active)
  visible.current = active
  const activeSrc = active?.editor.src.value
  const entries = actions.entries.value
  const [revealed, setRevealed] = useState<string>()
  const revealHiddenFile = useCallback(
    (relative: string) => {
      if (
        !activeSrc ||
        toProjectRelativePath(snapshot.contents.path, activeSrc) !== relative ||
        !entries.some((entry) => entry.path === activeSrc)
      )
        return
      setRevealed(activeSrc)
      return visibleEntries(snapshot.contents.children, activeSrc)
    },
    [activeSrc, snapshot.contents, entries]
  )
  const includeHidden =
    revealed &&
    revealed === activeSrc &&
    children !== snapshot.contents.children
  const project = useMemo(
    () =>
      withCreationPlaceholders({
        ...projectPaneData(snapshot, entries),
        children: includeHidden
          ? visibleEntries(snapshot.contents.children, revealed)
          : children,
      }),
    [snapshot, entries, children, includeHidden, revealed]
  )
  const openEntry = (entry: FileEntry, intent: FileOpenIntent = 'open') => {
    pendingTreeFocus.set(
      props.session.signal,
      intent === 'open' && entry.children === null ? entry.path : undefined
    )
    if (entry.children === null) open(entry.path, intent)
  }
  return (
    <FilesPane
      readOnly={readOnly}
      version={snapshot.version}
      downloadProject={() =>
        selectCommand(commands.actor, PROJECT_ARCHIVE_COMMAND)
      }
      renderTree={(requests) => (
        <div
          className="flex h-full w-full flex-col"
          onBlurCapture={() => pendingTreeFocus.delete(props.session.signal)}
        >
          <ProjectExplorerTree
            {...requests}
            revealHiddenFile={revealHiddenFile}
            wasmInstance={wasmInstance}
            project={project}
            file={entries.find(({ path }) => path === activeSrc)}
            onRowClicked={(entry) => openEntry(entry)}
            onRowDoubleClicked={(entry) => openEntry(entry, 'revealCode')}
            onRowEnter={(entry) => openEntry(entry)}
            canNavigate
            readOnly={readOnly}
            host={{
              ...actions,
              takeFocusRequest: (path) =>
                pendingTreeFocus.get(props.session.signal) === path &&
                pendingTreeFocus.delete(props.session.signal),
              commands,
              keymap,
              fileOperations: files,
              rowContextMenuItems: [
                ...rowItems.filter(({ id }) => id !== 'import-in-current-file'),
                ...(openFile && window.electron?.openInNewWindow
                  ? [
                      {
                        id: 'workspace.open-new-window',
                        label: 'Open in new window',
                        dataTestId: 'context-menu-open-in-new-window',
                        isVisible: ({ row }) => !row.isFake && !row.isFolder,
                        onSelect: ({ row }) => openFile(row.path, 'newWindow'),
                      } satisfies ProjectExplorerRowContextMenuItem,
                    ]
                  : []),
                ...(openFile
                  ? [
                      {
                        id: 'workspace.open-new-tab',
                        label: 'Open in new Tab',
                        isVisible: ({ row }) => !row.isFake && !row.isFolder,
                        onSelect: ({ row }) => open(row.path, 'newTab'),
                      } satisfies ProjectExplorerRowContextMenuItem,
                    ]
                  : []),
              ],
              defaultUnit:
                settings.current.value.modeling.defaultUnit.currentSignal
                  .value ?? DEFAULT_DEFAULT_LENGTH_UNIT,
              errors: [],
              flush: () => actions.flush(visible.current?.editor),
            }}
          />
        </div>
      )}
    />
  )
}
