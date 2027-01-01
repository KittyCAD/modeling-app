import { deferOperation } from '@src/lib/commands/operation'
import { attachFileTree } from '@src/lib/projectExplorer/areaAutomation'
import type { KCLError } from '@src/lang/errors'
import type { KclManager } from '@src/lang/KclManager'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import type { CommandSystemService } from '@src/registry/contracts/commands'
import type { KeymapService } from '@src/registry/contracts/keymap'
import type { ProjectExplorerRowContextMenuItem } from '@src/registry/contracts/projectExplorer'
import { useSignals } from '@preact/signals-react/runtime'
import { projectFileIcon } from '@src/lib/projectExplorer/fileIcon'
import {
  FileExplorer,
  StatusDot,
  fileOperationPendingReason,
} from '@src/components/Explorer/FileExplorer'
import type {
  FileExplorerEntry,
  FileExplorerRow,
} from '@src/components/Explorer/utils'
import {
  CONTAINER_IS_SELECTED,
  constructPath,
  copyPasteSourceAndTarget,
  FILE_EXPLORER_DRAG_TYPE,
  FILE_PLACEHOLDER_NAME,
  FOLDER_PLACEHOLDER_NAME,
  flattenProject,
  isExternalFileDrag,
  isPathWithinFileExplorerEntry,
  NOTHING_IS_SELECTED,
  readFileExplorerDropData,
  STARTING_INDEX_TO_SELECT,
} from '@src/components/Explorer/utils'
import { fsFileDeletion, fsMoveFile } from '@src/editor/plugins/fs'
import { kclErrorsByFilename } from '@src/lang/errors'
import { newKclFile } from '@src/lang/project'
import { importFileExtensions } from '@src/lang/wasmFileExtensions'
import type { App } from '@src/lib/app'
import { useApp, useSingletons } from '@src/lib/boot'
import type { Command } from '@src/lib/commandTypes'
import { DEFAULT_DEFAULT_LENGTH_UNIT, FILE_EXT } from '@src/lib/constants'
import { isPathNotFoundError } from '@src/lib/desktop'
import { getNextFileName, sortFilesAndDirectories } from '@src/lib/desktopFS'
import { ensureDirectory } from '@src/lib/fileSystem/ensureDirectory'
import { readDroppedDirectoryEntries } from '@src/lib/fileSystem/readDroppedDirectoryEntries'
import { FileAlreadyExists } from '@src/lib/fileSystem/fileOperations'
import fsZds from '@src/lib/fs-zds'
import {
  desktopSafePathJoin,
  desktopSafePathSplit,
  fileNameHasExtension,
  getParentAbsolutePath,
  getVersionedCreoExtensionWithPeriod,
  joinOSPaths,
  normalizeFilesystemPathForComparison,
  parentPathRelativeToApplicationDirectory,
} from '@src/lib/paths'
import { PATHS } from '@src/lib/navigation/paths'
import type { FileEntry, Project } from '@src/lib/project'
import { isErr, reportRejection, trap } from '@src/lib/trap'
import type { MaybePressOrBlur } from '@src/lib/types'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { PROJECT_EXPLORER_FOCUSED_COMMAND_SCOPE } from '@src/registry/contracts/commands'
import {
  keymapService,
  PROJECT_EXPLORER_RENAMING_KEYMAP_SCOPE,
} from '@src/registry/contracts/keymap'
import {
  type ProjectExplorerRowContextMenuItemContext,
  projectExplorerRowContextMenuItemsFacet,
} from '@src/registry/contracts/projectExplorer'
import { routerService } from '@src/lib/navigation/registry/contract'
import { PROJECT_EXPLORER_COMMAND_IDS } from '@src/registry/extensions/keymap/defaultKeymap'
import type { FocusEvent as ReactFocusEvent } from 'react'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import toast from 'react-hot-toast'

const isFileExplorerEntryOpened = (
  rows: {
    [key: string]: boolean
  },
  entry: FileExplorerEntry
): boolean => {
  return rows[entry.key]
}
const handleExternalDragEvent = (e: React.DragEvent): boolean => {
  if (!isExternalFileDrag(e)) {
    return false
  }
  e.preventDefault()
  e.stopPropagation()
  return true
}
const getDropTargetPath = (
  target: FileExplorerEntry | null,
  projectPath: string
): string => {
  if (!target) {
    // If dropping on the root, use the project root
    return projectPath
  }
  if (target.children !== null) {
    // If dropping on a folder, use that folder
    return target.path
  }
  // If dropping on a file, use its parent directory
  return getParentAbsolutePath(target.path)
}
const rowPathMatchesTreeParent = (
  row: FileExplorerEntry,
  project: Project
): boolean => {
  const [, ...relativeParentParts] = desktopSafePathSplit(row.parentPath)
  const expectedParentPath = joinOSPaths(project.path, ...relativeParentParts)
  return getParentAbsolutePath(row.path) === expectedParentPath
}
const collectDroppedFiles = async (
  entry: FileSystemEntry,
  basePath: string
): Promise<{
  supported: {
    file: File
    relativePath: string
  }[]
}> => {
  const supported: {
    file: File
    relativePath: string
  }[] = []
  if (entry.isFile) {
    const fileEntry = entry as FileSystemFileEntry
    const file = await new Promise<File>((resolve, reject) =>
      fileEntry.file(resolve, reject)
    )
    supported.push({
      file,
      relativePath: basePath,
    })
  } else if (entry.isDirectory) {
    const entries = readDroppedDirectoryEntries(
      entry as FileSystemDirectoryEntry
    )
    const newBasePath = basePath
      ? joinOSPaths(basePath, entry.name)
      : entry.name
    for await (const childEntry of entries) {
      const result = await collectDroppedFiles(childEntry, newBasePath)
      supported.push(...result.supported)
    }
  }
  return {
    supported,
  }
}

// Go Home if the open project's folder is gone. Not every project has a
// watcher that would notice, e.g. browser-local projects on web.
async function refreshOpenProject(app: App) {
  const project = app.project
  try {
    await app.projectSession.refreshProject()
  } catch (error) {
    if (project && app.project === project && isPathNotFoundError(error)) {
      await app.registry.required(routerService).navigate(PATHS.HOME)
    } else {
      return Promise.reject(error)
    }
  }
}

/**
 * Wrap the header and the tree into a single component
 * This is important because the action header buttons need to know
 * the selection logic of the tree since add file will be based on your
 * selection within the tree.
 */
type ProjectExplorerProps = {
  revealHiddenFile?: (path: string) => FileEntry[] | undefined
  wasmInstance: ModuleType
  project: Project
  file: FileEntry | undefined
  createFilePressed: number
  createFolderPressed: number
  refreshExplorerPressed: number
  collapsePressed: number
  onRowClicked: (row: FileExplorerEntry, domIndex: number) => void
  onRowDoubleClicked?: (row: FileExplorerEntry, domIndex: number) => void
  onRowEnter: (row: FileExplorerEntry, domIndex: number) => void
  readOnly: boolean
  canNavigate: boolean
  overrideApplicationProjectDirectory?: string
}

export interface ProjectExplorerHost {
  takeFocusRequest?: (path: string) => boolean
  commands: CommandSystemService
  fileOperations: FileOperationsRegistryService
  keymap?: KeymapService
  rowContextMenuItems: readonly ProjectExplorerRowContextMenuItem[]
  errors: KCLError[]
  defaultUnit: Parameters<typeof newKclFile>[1]
  isCurrent: () => boolean
  canWrite?: () => boolean
  refresh: () => Promise<void>
  rename: (from: string, to: string) => Promise<unknown>
  open: (path: string) => Promise<unknown>
  openCreatedFile?: (path: string) => Promise<unknown>
  reopenAfterMove?: boolean
  remove: (path: string, wasActive: boolean, fallback: string) => Promise<void>
  flush: () => Promise<boolean>
  recordMove?: (
    event: Parameters<KclManager['addGlobalHistoryEvent']>[0]
  ) => void
}

export function ProjectExplorer(props: ProjectExplorerProps) {
  useSignals()
  const app = useApp()
  const { commands, fileOperations, registry, project } = app
  const { kclManager } = useSingletons()
  const host: ProjectExplorerHost = {
    commands,
    fileOperations,
    keymap: registry.optional(keymapService),
    rowContextMenuItems: registry.observe(
      projectExplorerRowContextMenuItemsFacet
    ).value,
    errors: kclManager.errorsSignal.value,
    defaultUnit:
      app.settings.get().modeling.defaultUnit.current ??
      DEFAULT_DEFAULT_LENGTH_UNIT,
    isCurrent: () => app.project === project,
    refresh: () => refreshOpenProject(app),
    rename: (from, to) => app.projectSession.rename(from, to),
    reopenAfterMove: true,
    open: (path) =>
      app.projectSession.openFile(path, { projectPath: props.project.path }),
    remove: async (path, wasActive, fallback) => {
      if (!project || app.project !== project) return
      const deletion = await app.projectSession.deleteEntry(path)
      if (isErr(deletion)) return Promise.reject(deletion)
      if (!deletion || app.project !== project) return
      if (wasActive)
        await app.projectSession.openFile(fallback, {
          projectPath: props.project.path,
        })
      if (app.project === project)
        project.executingEditor
          .peek()
          ?.addGlobalHistoryEvent(fsFileDeletion(deletion))
    },
    flush: () => kclManager.flushWriteToFile(),
    recordMove: (event) => kclManager.addGlobalHistoryEvent(event),
  }
  return <ProjectExplorerTree {...props} host={host} />
}

export function ProjectExplorerTree({
  revealHiddenFile,
  wasmInstance,
  project,
  file,
  createFilePressed,
  createFolderPressed,
  refreshExplorerPressed,
  collapsePressed,
  onRowClicked,
  onRowDoubleClicked,
  onRowEnter,
  readOnly,
  canNavigate,
  overrideApplicationProjectDirectory,
  host,
}: ProjectExplorerProps & { host: ProjectExplorerHost }) {
  const { commands, fileOperations, keymap, rowContextMenuItems, errors } = host
  const importExtensions = useMemo(
    () => importFileExtensions(wasmInstance),
    [wasmInstance]
  )
  const rowContextMenuContext = useMemo<
    Omit<ProjectExplorerRowContextMenuItemContext, 'row'>
  >(
    () => ({
      project,
      file,
      readOnly,
    }),
    [project, file, readOnly]
  )
  const [lastRecursiveMoveTarget, setLastRecursiveMoveTarget] =
    useState<string>()
  const applicationProjectDirectory =
    overrideApplicationProjectDirectory || getParentAbsolutePath(project.path)

  /**
   * Read the file you are loading into and open all of the parent paths to that file
   * If there is no file passed in take the default_file from the project type
   */
  const defaultFileKey = parentPathRelativeToApplicationDirectory(
    file?.path || project.default_file,
    applicationProjectDirectory
  )
  const defaultOpenedRows: {
    [key: string]: boolean
  } = {}
  const pathIterator = desktopSafePathSplit(defaultFileKey)
  while (pathIterator.length > 0) {
    const key = desktopSafePathJoin(pathIterator)
    defaultOpenedRows[key] = true
    pathIterator.pop()
  }

  // cache the state of opened rows to allow nested rows to be opened if a parent one is closed
  // when the parent opens the children will already be opened
  const [openedRows, setOpenedRows] = useState<{
    [key: string]: boolean
  }>(defaultOpenedRows)
  const [selectedRow, setSelectedRow] = useState<FileExplorerEntry | null>(null)
  // -1 is the parent container, -2 is nothing is selected
  const [activeIndex, setActiveIndex] = useState<number>(NOTHING_IS_SELECTED)
  const [rowsToRender, setRowsToRender] = useState<FileExplorerRow[]>([])
  const [contextMenuRow, setContextMenuRow] =
    useState<FileExplorerEntry | null>(null)
  const [isRenaming, setIsRenaming] = useState<boolean>(false)
  const [isDeleting, setIsDeleting] = useState<boolean>(false)
  const [isCopying, setIsCopying] = useState<boolean>(false)
  const [isFileTreeMutationPending, setIsFileTreeMutationPending] =
    useState<boolean>(false)
  // Store a path to copy and paste! Works for folders and files
  const copyToClipBoard = useRef<FileEntry | null>(null)

  const [isRootDragOver, setIsRootDragOver] = useState(false)
  // External file drag and drop state
  const [isExternalDragOver, setIsExternalDragOver] = useState<boolean>(false)
  const [dragOverTarget, setDragOverTarget] =
    useState<FileExplorerEntry | null>(null)
  const externalDragCounter = useRef<number>(0)
  const fileExplorerContainer = useRef<HTMLDivElement | null>(null)
  const projectExplorerRef = useRef<HTMLDivElement | null>(null)
  const openedRowsRef = useRef(openedRows)
  const rowsToRenderRef = useRef(rowsToRender)
  const activeIndexRef = useRef(activeIndex)
  const selectedRowRef = useRef(selectedRow)
  const onRowEnterRef = useRef(onRowEnter)
  const isFileTreeInteractionDisabledRef = useRef(false)
  const projectExplorerCommandHandlersRef = useRef({
    arrowLeft: () => {},
    arrowRight: () => {},
    arrowUp: () => {},
    arrowDown: () => {},
    enter: () => {},
    rename: () => {},
    delete: () => {},
    copy: () => {},
    paste: () => {},
  })
  const previousProject = useRef(project)
  const lastSyncedFilePathRef = useRef<string | undefined>(undefined)
  const lastRevealedRecursiveMoveTargetRef = useRef<string | undefined>(
    undefined
  )
  onRowEnterRef.current = onRowEnter
  const explorerId = useId()
  const [treeFocused, setTreeFocused] = useState(false)
  const pendingFileOperationId = useId()
  const isFileTreeInteractionDisabled = isFileTreeMutationPending
  isFileTreeInteractionDisabledRef.current = isFileTreeInteractionDisabled
  const setFileTreeMutationPending = useCallback((isPending: boolean) => {
    isFileTreeInteractionDisabledRef.current = isPending
    setIsFileTreeMutationPending(isPending)
  }, [])
  const canWrite = () =>
    !readOnly && host.isCurrent() && (host.canWrite?.() ?? true)
  async function runFileTreeMutation(run: () => Promise<unknown>) {
    if (!canWrite()) return
    setFileTreeMutationPending(true)
    try {
      await run()
      await host.refresh()
    } catch (error) {
      if (
        error instanceof FileAlreadyExists &&
        error.operation === 'rename' &&
        error.destination &&
        fsZds.dirname(error.path) === fsZds.dirname(error.destination)
      ) {
        trap(error, { suppress: true })
        toast.error(
          `“${fsZds.basename(error.destination)}” already exists here. Choose a different name.`,
          { id: 'error' }
        )
      } else {
        trap(error)
      }
    } finally {
      setFileTreeMutationPending(false)
    }
  }

  function moveEntryToTarget(
    src: FileEntry,
    target: FileEntry,
    parent?: FileEntry
  ) {
    const result = copyPasteSourceAndTarget(
      target.children?.map((child) => child.path) || [],
      parent?.children?.map((child) => child.path) || [],
      src,
      target,
      '-copy-'
    )
    if (!result) {
      toast.error('Failed to determine where to move the entry.')
      return
    }
    const { src: sourcePath, target: targetPath } = result
    void runFileTreeMutation(async () => {
      const activePath = file?.path
      await host.rename(sourcePath, targetPath)
      setLastRecursiveMoveTarget(targetPath)
      if (
        host.reopenAfterMove &&
        activePath &&
        isPathWithinFileExplorerEntry(activePath, sourcePath) &&
        canNavigate &&
        host.isCurrent()
      ) {
        await host.open(
          fsZds.join(targetPath, fsZds.relative(sourcePath, activePath))
        )
      }
      toast.success('Moved successfully')
    })
    host.recordMove?.(
      fsMoveFile({
        src: sourcePath,
        target: targetPath,
        requestedProjectName: project.name,
      })
    )
  }

  // fake row is used for new files or folders, you should not be able to have multiple fake rows for creation
  const [fakeRow, setFakeRow] = useState<{
    entry: FileExplorerEntry | null
    isFile: boolean
  } | null>(null)
  const startCreatingEntry = useCallback(
    (entry: FileExplorerEntry | null, isFile: boolean) => {
      setFakeRow({
        entry,
        isFile,
      })
      if (entry && entry.children !== null) {
        const newOpenedRows = {
          ...openedRowsRef.current,
        }
        newOpenedRows[entry.key] = true
        setOpenedRows(newOpenedRows)
      }
    },
    []
  )
  const lastCreateFileRequest = useRef(0)
  const lastCreateFolderRequest = useRef(0)

  // A request made during a mutation runs once that mutation has finished.
  useEffect(() => {
    if (
      createFilePressed <= lastCreateFileRequest.current ||
      readOnly ||
      isFileTreeInteractionDisabled
    ) {
      return
    }
    lastCreateFileRequest.current = createFilePressed
    startCreatingEntry(selectedRowRef.current, true)
  }, [
    createFilePressed,
    readOnly,
    isFileTreeInteractionDisabled,
    startCreatingEntry,
  ])
  useEffect(() => {
    if (
      createFolderPressed <= lastCreateFolderRequest.current ||
      readOnly ||
      isFileTreeInteractionDisabled
    ) {
      return
    }
    lastCreateFolderRequest.current = createFolderPressed
    startCreatingEntry(selectedRowRef.current, false)
  }, [
    createFolderPressed,
    readOnly,
    isFileTreeInteractionDisabled,
    startCreatingEntry,
  ])
  const lastRefreshRequest = useRef(refreshExplorerPressed)
  useEffect(() => {
    if (lastRefreshRequest.current === refreshExplorerPressed) return
    lastRefreshRequest.current = refreshExplorerPressed
    host.refresh().catch(reportRejection)
  }, [refreshExplorerPressed, host])
  useEffect(() => {
    if (collapsePressed <= 0) {
      return
    }
    setOpenedRows({})
  }, [collapsePressed])
  const setSelectedRowWrapper = useCallback((row: FileExplorerEntry | null) => {
    setSelectedRow(row)
    selectedRowRef.current = row
  }, [])
  const setActiveIndexWrapper = useCallback((index: number) => {
    setActiveIndex(index)
    activeIndexRef.current = index
  }, [])
  const setOpenedRowsWrapper = useCallback(
    (rows: { [key: string]: boolean }) => {
      setOpenedRows(rows)
      openedRowsRef.current = rows
    },
    []
  )
  useEffect(() => {
    const tree = fileExplorerContainer.current
    if (!tree) return
    return attachFileTree(tree, (path) => {
      if (isFileTreeInteractionDisabled || isRenaming || isDeleting || fakeRow)
        return new Error('Finish the current file operation first.')
      const findRow = (entries: FileEntry[]) =>
        flattenProject(entries, project.name).find(
          (item) =>
            fsZds.relative(project.path, item.path).replaceAll('\\', '/') ===
            path
        )
      const row =
        findRow(project.children ?? []) ??
        findRow(revealHiddenFile?.(path) ?? [])
      if (!row) return new Error('Choose an existing project file.')
      const expanded = { ...openedRowsRef.current }
      const parts = desktopSafePathSplit(row.parentPath)
      while (parts.length) {
        expanded[desktopSafePathJoin(parts)] = true
        parts.pop()
      }
      setOpenedRowsWrapper(expanded)
      setSelectedRowWrapper(row)
      requestAnimationFrame(() => {
        if (!tree.isConnected || selectedRowRef.current !== row) return
        const index = rowsToRenderRef.current.findIndex(
          (item) => item.path === row.path
        )
        if (index < 0) return
        setActiveIndexWrapper(index)
        tree
          .querySelectorAll('[role="treeitem"]')
          [index]?.scrollIntoView({ block: 'nearest' })
      })
    })
  }, [
    project,
    revealHiddenFile,
    isFileTreeInteractionDisabled,
    isRenaming,
    isDeleting,
    fakeRow,
    setActiveIndexWrapper,
    setOpenedRowsWrapper,
    setSelectedRowWrapper,
  ])
  const focusProjectExplorer = useCallback(() => {
    keymap?.applyScope(PROJECT_EXPLORER_FOCUSED_COMMAND_SCOPE)
    fileExplorerContainer.current?.focus()
  }, [keymap])

  /**
   * Gotcha: closure
   * Needs a reference to openedRows since it is a callback
   */
  const onRowClickCallback = useCallback(
    (file: FileExplorerEntry, domIndex: number) => {
      focusProjectExplorer()
      const newOpenedRows = {
        ...openedRowsRef.current,
      }
      const key = file.key
      const value = openedRowsRef.current[key]
      newOpenedRows[key] = !value
      setOpenedRowsWrapper(newOpenedRows)
      setSelectedRowWrapper(file)
      setActiveIndexWrapper(domIndex)
    },
    [
      focusProjectExplorer,
      setActiveIndexWrapper,
      setOpenedRowsWrapper,
      setSelectedRowWrapper,
    ]
  )
  const handleArrowLeftCommand = useCallback(() => {
    if (
      isFileTreeInteractionDisabledRef.current ||
      activeIndexRef.current === CONTAINER_IS_SELECTED
    ) {
      return
    }
    const focusedEntry = rowsToRenderRef.current[activeIndexRef.current]
    const isEntryOpened =
      focusedEntry &&
      isFileExplorerEntryOpened(openedRowsRef.current, focusedEntry)
    if (!(focusedEntry && isEntryOpened)) {
      return
    }
    const newOpenedRows = {
      ...openedRowsRef.current,
    }
    const key = focusedEntry.key
    const value = openedRowsRef.current[key]
    newOpenedRows[key] = !value
    setOpenedRowsWrapper(newOpenedRows)

    // Only a first-child file should also close its parent.
    if (
      !focusedEntry.isFolder &&
      focusedEntry.positionInSet === 1 &&
      focusedEntry.level !== 0 &&
      activeIndexRef.current > 0
    ) {
      onRowClickCallback(
        rowsToRenderRef.current[activeIndexRef.current - 1],
        activeIndexRef.current - 1
      )
    }
  }, [onRowClickCallback, setOpenedRowsWrapper])
  const handleArrowRightCommand = useCallback(() => {
    if (
      isFileTreeInteractionDisabledRef.current ||
      activeIndexRef.current === CONTAINER_IS_SELECTED
    ) {
      return
    }
    const focusedEntry = rowsToRenderRef.current[activeIndexRef.current]
    const isEntryOpened =
      focusedEntry &&
      isFileExplorerEntryOpened(openedRowsRef.current, focusedEntry)
    if (!(focusedEntry && !isEntryOpened)) {
      return
    }
    const newOpenedRows = {
      ...openedRowsRef.current,
    }
    const key = focusedEntry.key
    const value = openedRowsRef.current[key]
    newOpenedRows[key] = !value
    setOpenedRowsWrapper(newOpenedRows)
  }, [setOpenedRowsWrapper])
  useEffect(() => {
    const tree = fileExplorerContainer.current
    if (!tree || tree !== document.activeElement) return
    if (activeIndex < STARTING_INDEX_TO_SELECT) return
    tree
      .querySelector(`[role="treeitem"][data-index="${activeIndex}"]`)
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [activeIndex])
  const handleArrowUpCommand = useCallback(() => {
    if (isFileTreeInteractionDisabledRef.current) {
      return
    }
    const lastRowIndex = rowsToRenderRef.current.length - 1
    if (lastRowIndex < STARTING_INDEX_TO_SELECT) {
      return
    }
    setActiveIndex((previous) => {
      const next =
        previous === NOTHING_IS_SELECTED
          ? STARTING_INDEX_TO_SELECT
          : Math.min(
              lastRowIndex,
              Math.max(STARTING_INDEX_TO_SELECT, previous - 1)
            )
      activeIndexRef.current = next
      return next
    })
  }, [])
  const handleArrowDownCommand = useCallback(() => {
    if (isFileTreeInteractionDisabledRef.current) {
      return
    }
    const lastRowIndex = rowsToRenderRef.current.length - 1
    if (lastRowIndex < STARTING_INDEX_TO_SELECT) {
      return
    }
    setActiveIndex((previous) => {
      const next =
        previous === NOTHING_IS_SELECTED
          ? STARTING_INDEX_TO_SELECT
          : Math.min(lastRowIndex, previous + 1)
      activeIndexRef.current = next
      return next
    })
  }, [])
  const handleEnterCommand = useCallback(() => {
    if (
      isFileTreeInteractionDisabledRef.current ||
      activeIndexRef.current < STARTING_INDEX_TO_SELECT
    ) {
      return
    }
    const focusedEntry = rowsToRenderRef.current[activeIndexRef.current]
    if (!focusedEntry) {
      return
    }
    setSelectedRowWrapper(focusedEntry)
    const newOpenedRows = {
      ...openedRowsRef.current,
    }
    const key = focusedEntry.key
    const value = openedRowsRef.current[key]
    newOpenedRows[key] = !value
    setOpenedRowsWrapper(newOpenedRows)
    onRowEnterRef.current(focusedEntry, activeIndexRef.current)
  }, [setOpenedRowsWrapper, setSelectedRowWrapper])
  const handleRenameCommand = useCallback(() => {
    if (
      readOnly ||
      isFileTreeInteractionDisabledRef.current ||
      activeIndexRef.current < STARTING_INDEX_TO_SELECT
    ) {
      return
    }
    const focusedEntry = rowsToRenderRef.current[activeIndexRef.current]
    if (!focusedEntry || focusedEntry.isFake) {
      return
    }
    setContextMenuRow(focusedEntry)
    setIsRenaming(true)
  }, [readOnly])
  const handleDeleteCommand = useCallback(() => {
    if (
      readOnly ||
      isFileTreeInteractionDisabledRef.current ||
      activeIndexRef.current < STARTING_INDEX_TO_SELECT
    ) {
      return
    }
    const focusedEntry = rowsToRenderRef.current[activeIndexRef.current]
    if (!focusedEntry || focusedEntry.isFake) {
      return
    }
    setContextMenuRow(focusedEntry)
    setIsDeleting(true)
  }, [readOnly])
  const handleCopyCommand = useCallback(() => {
    if (
      isFileTreeInteractionDisabledRef.current ||
      activeIndexRef.current < STARTING_INDEX_TO_SELECT
    ) {
      return
    }
    const focusedEntry = rowsToRenderRef.current[activeIndexRef.current]
    if (!focusedEntry || focusedEntry.isFake) {
      return
    }
    focusedEntry.onCopy()
  }, [])
  const handlePasteCommand = useCallback(() => {
    if (
      readOnly ||
      isFileTreeInteractionDisabledRef.current ||
      activeIndexRef.current < STARTING_INDEX_TO_SELECT
    ) {
      return
    }
    const focusedEntry = rowsToRenderRef.current[activeIndexRef.current]
    if (!focusedEntry || focusedEntry.isFake) {
      return
    }
    focusedEntry.onPaste()
  }, [readOnly])
  projectExplorerCommandHandlersRef.current.arrowLeft = handleArrowLeftCommand
  projectExplorerCommandHandlersRef.current.arrowRight = handleArrowRightCommand
  projectExplorerCommandHandlersRef.current.arrowUp = handleArrowUpCommand
  projectExplorerCommandHandlersRef.current.arrowDown = handleArrowDownCommand
  projectExplorerCommandHandlersRef.current.enter = handleEnterCommand
  projectExplorerCommandHandlersRef.current.rename = handleRenameCommand
  projectExplorerCommandHandlersRef.current.delete = handleDeleteCommand
  projectExplorerCommandHandlersRef.current.copy = handleCopyCommand
  projectExplorerCommandHandlersRef.current.paste = handlePasteCommand
  const projectExplorerCommands = useMemo<Command[]>(
    () => [
      {
        id: PROJECT_EXPLORER_COMMAND_IDS.arrowLeft,
        scopes: [PROJECT_EXPLORER_FOCUSED_COMMAND_SCOPE],
        name: 'arrow-left',
        groupId: 'project-explorer',
        displayName: 'Close selected project explorer row',
        needsReview: false,
        hideFromSearch: true,
        operation: deferOperation(() =>
          projectExplorerCommandHandlersRef.current.arrowLeft()
        ),
      },
      {
        id: PROJECT_EXPLORER_COMMAND_IDS.arrowRight,
        scopes: [PROJECT_EXPLORER_FOCUSED_COMMAND_SCOPE],
        name: 'arrow-right',
        groupId: 'project-explorer',
        displayName: 'Open selected project explorer row',
        needsReview: false,
        hideFromSearch: true,
        operation: deferOperation(() =>
          projectExplorerCommandHandlersRef.current.arrowRight()
        ),
      },
      {
        id: PROJECT_EXPLORER_COMMAND_IDS.arrowUp,
        scopes: [PROJECT_EXPLORER_FOCUSED_COMMAND_SCOPE],
        name: 'arrow-up',
        groupId: 'project-explorer',
        displayName: 'Select previous project explorer row',
        needsReview: false,
        hideFromSearch: true,
        operation: deferOperation(() =>
          projectExplorerCommandHandlersRef.current.arrowUp()
        ),
      },
      {
        id: PROJECT_EXPLORER_COMMAND_IDS.arrowDown,
        scopes: [PROJECT_EXPLORER_FOCUSED_COMMAND_SCOPE],
        name: 'arrow-down',
        groupId: 'project-explorer',
        displayName: 'Select next project explorer row',
        needsReview: false,
        hideFromSearch: true,
        operation: deferOperation(() =>
          projectExplorerCommandHandlersRef.current.arrowDown()
        ),
      },
      {
        id: PROJECT_EXPLORER_COMMAND_IDS.enter,
        scopes: [PROJECT_EXPLORER_FOCUSED_COMMAND_SCOPE],
        name: 'enter',
        groupId: 'project-explorer',
        displayName: 'Open selected project explorer file',
        needsReview: false,
        hideFromSearch: true,
        operation: deferOperation(() =>
          projectExplorerCommandHandlersRef.current.enter()
        ),
      },
      {
        id: PROJECT_EXPLORER_COMMAND_IDS.rename,
        scopes: [PROJECT_EXPLORER_FOCUSED_COMMAND_SCOPE],
        name: 'rename',
        groupId: 'project-explorer',
        displayName: 'Rename selected project explorer row',
        needsReview: false,
        hideFromSearch: true,
        operation: deferOperation(() =>
          projectExplorerCommandHandlersRef.current.rename()
        ),
      },
      {
        id: PROJECT_EXPLORER_COMMAND_IDS.delete,
        scopes: [PROJECT_EXPLORER_FOCUSED_COMMAND_SCOPE],
        name: 'delete',
        groupId: 'project-explorer',
        displayName: 'Delete selected project explorer row',
        needsReview: false,
        hideFromSearch: true,
        operation: deferOperation(() =>
          projectExplorerCommandHandlersRef.current.delete()
        ),
      },
      {
        id: PROJECT_EXPLORER_COMMAND_IDS.copy,
        scopes: [PROJECT_EXPLORER_FOCUSED_COMMAND_SCOPE],
        name: 'copy',
        groupId: 'project-explorer',
        displayName: 'Copy selected project explorer row',
        needsReview: false,
        hideFromSearch: true,
        operation: deferOperation(() =>
          projectExplorerCommandHandlersRef.current.copy()
        ),
      },
      {
        id: PROJECT_EXPLORER_COMMAND_IDS.paste,
        scopes: [PROJECT_EXPLORER_FOCUSED_COMMAND_SCOPE],
        name: 'paste',
        groupId: 'project-explorer',
        displayName: 'Paste into selected project explorer row',
        needsReview: false,
        hideFromSearch: true,
        operation: deferOperation(() =>
          projectExplorerCommandHandlersRef.current.paste()
        ),
      },
    ],
    []
  )
  useEffect(() => {
    commands.send({
      type: 'Add commands',
      data: {
        commands: projectExplorerCommands,
      },
    })
    return () => {
      commands.send({
        type: 'Remove commands',
        data: {
          commands: projectExplorerCommands,
        },
      })
    }
  }, [commands, projectExplorerCommands])
  useEffect(() => {
    return () => {
      keymap?.removeScope(PROJECT_EXPLORER_FOCUSED_COMMAND_SCOPE)
      keymap?.removeScope(PROJECT_EXPLORER_RENAMING_KEYMAP_SCOPE)
    }
  }, [keymap])
  async function handleExternalFileDrop(
    dataTransfer: DataTransfer,
    target: FileExplorerEntry | null
  ) {
    if (readOnly || isFileTreeInteractionDisabledRef.current) {
      return
    }
    const supportedFiles: {
      file: File
      relativePath: string
    }[] = []
    // Collect all entries/files synchronously first
    // DataTransferItemList becomes invalid after async operations
    const entries: FileSystemEntry[] = []
    const fallbackFiles: File[] = []
    const failedEntryNames: string[] = []
    const items = Array.from(dataTransfer.items)
    for (const item of items) {
      if (item.kind !== 'file') {
        continue
      }
      const entry = item.webkitGetAsEntry?.()
      if (entry) {
        entries.push(entry)
      } else {
        const file = item.getAsFile()
        if (file) {
          fallbackFiles.push(file)
        }
      }
    }

    // Now process entries asynchronously
    for (const entry of entries) {
      try {
        const result = await collectDroppedFiles(entry, '')
        supportedFiles.push(...result.supported)
      } catch (e) {
        console.error('Failed to collect dropped files:', entry?.name, e)
        failedEntryNames.push(entry?.name || 'dropped item')
      }
    }
    if (failedEntryNames.length > 0) {
      const maxToShow = 3
      const shown = failedEntryNames.slice(0, maxToShow).join(', ')
      const remaining = failedEntryNames.length - maxToShow
      const message =
        remaining > 0
          ? `Failed to import ${failedEntryNames.length} items (${shown}, and ${remaining} more).`
          : `Failed to import ${failedEntryNames.length} items (${shown}).`
      toast.error(message)
    }

    // Process fallback files (browsers without webkitGetAsEntry support)
    for (const file of fallbackFiles) {
      supportedFiles.push({
        file,
        relativePath: '',
      })
    }

    // Copy supported files to the target directory
    if (supportedFiles.length > 0) {
      await runFileTreeMutation(async () => {
        const targetPath = getDropTargetPath(target, project.path)
        const createdDirs = new Set<string>()
        let imported = 0
        for (const { file, relativePath } of supportedFiles) {
          if (!canWrite()) return
          try {
            const destinationDirPath = relativePath
              ? joinOSPaths(targetPath, relativePath)
              : targetPath
            if (relativePath && !createdDirs.has(destinationDirPath)) {
              await ensureDirectory(fileOperations, destinationDirPath)
              createdDirs.add(destinationDirPath)
            }
            const { path: destinationPath } = await getNextFileName({
              fileOperations,
              entryName: file.name,
              baseDir: destinationDirPath,
              wasmInstance,
              preserveUnknownExtension: true,
            })
            const arrayBuffer = await file.arrayBuffer()
            if (!canWrite()) return
            await fileOperations.writeFile(
              destinationPath,
              new Uint8Array(arrayBuffer)
            )
            imported++
          } catch (e) {
            console.error('Failed to copy file:', file.name, e)
            toast.error(`Failed to import ${file.name}.`)
          }
        }

        if (imported === 0) return

        // Open the target folder so the user can see the imported files
        if (target?.children) {
          const newOpenedRows = {
            ...openedRowsRef.current,
          }
          newOpenedRows[target.key] = true
          setOpenedRows(newOpenedRows)
        }
        toast.success(`Imported ${imported} file${imported > 1 ? 's' : ''}.`)
      })
    }
  }
  const handleDragOverTarget = useCallback(
    (entry: FileExplorerEntry | null) => {
      setDragOverTarget(entry)
    },
    []
  )
  useEffect(() => {
    /**
     * You are loading a new project, clear the internal state!
     */
    const didProjectChange = previousProject.current.name !== project.name
    if (didProjectChange) {
      setOpenedRows({})
      setSelectedRowWrapper(null)
      setActiveIndexWrapper(NOTHING_IS_SELECTED)
      setRowsToRender([])
      setContextMenuRow(null)
      setIsRenaming(false)
      setIsDeleting(false)
      lastSyncedFilePathRef.current = undefined
      keymap?.removeScope(PROJECT_EXPLORER_FOCUSED_COMMAND_SCOPE)
      keymap?.removeScope(PROJECT_EXPLORER_RENAMING_KEYMAP_SCOPE)
    }

    // gotcha: sync state
    openedRowsRef.current = openedRows
    activeIndexRef.current = activeIndex
    const runtimeErrors = kclErrorsByFilename(errors)

    // Wrap the FileEntry in a FileExplorerEntry to keep track for more metadata
    let flattenedData: FileExplorerEntry[] = []
    if (project && project.children) {
      // moves all folders up and files down, files are sorted within folders
      // gotcha: this only sorts the current level, not recursive for all children!

      const sortedData = sortFilesAndDirectories(project.children)
      flattenedData = flattenProject(sortedData, project.name)
      // insert fake row if one is present
    }
    const copied = copyToClipBoard.current
    if (copied && !flattenedData.some((entry) => entry.path === copied.path)) {
      copyToClipBoard.current = null
      setIsCopying(false)
    }
    const openedRowsForRender = {
      ...openedRows,
    }
    if (!file?.path) {
      lastSyncedFilePathRef.current = undefined
    }
    const currentFileRow = file?.path
      ? flattenedData.find(
          (child) =>
            child.path === file.path && rowPathMatchesTreeParent(child, project)
        )
      : undefined
    const shouldRevealCurrentFile =
      !!currentFileRow &&
      (didProjectChange || lastSyncedFilePathRef.current !== file?.path)
    let openedRowsChanged = false
    if (shouldRevealCurrentFile) {
      const pathIterator = desktopSafePathSplit(currentFileRow.parentPath)
      while (pathIterator.length > 0) {
        const key = desktopSafePathJoin(pathIterator)
        openedRowsChanged = openedRowsChanged || !openedRowsForRender[key]
        openedRowsForRender[key] = true
        pathIterator.pop()
      }
    }
    const recursiveMoveTargetRow = lastRecursiveMoveTarget
      ? flattenedData.find(
          (child) =>
            child.path === lastRecursiveMoveTarget &&
            rowPathMatchesTreeParent(child, project)
        )
      : undefined
    const shouldRevealRecursiveMoveTarget =
      !!recursiveMoveTargetRow &&
      lastRecursiveMoveTarget !== lastRevealedRecursiveMoveTargetRef.current
    if (shouldRevealRecursiveMoveTarget) {
      const moveTargetKey =
        recursiveMoveTargetRow.children === null
          ? recursiveMoveTargetRow.parentPath
          : recursiveMoveTargetRow.key
      const pathIterator = desktopSafePathSplit(moveTargetKey)
      while (pathIterator.length > 0) {
        const key = desktopSafePathJoin(pathIterator)
        openedRowsChanged = openedRowsChanged || !openedRowsForRender[key]
        openedRowsForRender[key] = true
        pathIterator.pop()
      }
      lastRevealedRecursiveMoveTargetRef.current = lastRecursiveMoveTarget
    }
    const copyEntryToTarget = (src: FileEntry, target: FileEntry) => {
      const absoluteParentPath = getParentAbsolutePath(target.path)
      const parentIndex = flattenedData.findIndex((entry) => {
        return entry.path === absoluteParentPath
      })
      const parent = parentIndex >= 0 ? flattenedData[parentIndex] : project
      const result = copyPasteSourceAndTarget(
        target.children?.map((child) => child.path) || [],
        parent.children?.map((child) => child.path) || [],
        src,
        target,
        '-copy-'
      )
      if (result && result.src && result.target) {
        void runFileTreeMutation(() =>
          fileOperations.copy(result.src, result.target, {
            overwrite: false,
          })
        )
      } else {
        toast.error('Failed to copy and paste the result is null.')
      }
    }
    const requestedRows: FileExplorerRow[] =
      flattenedData.map((child) => {
        const isFile = child.children === null

        /**
         * If any parent is closed, keep the history of open children
         */
        let isAnyParentClosed = false
        const pathIterator = desktopSafePathSplit(child.parentPath)
        while (pathIterator.length > 0) {
          const key = desktopSafePathJoin(pathIterator)
          const isOpened = openedRowsForRender[key] || project.name === key
          isAnyParentClosed = isAnyParentClosed || !isOpened
          pathIterator.pop()
        }
        const isOpen = openedRowsForRender[child.key] ?? false
        const render =
          (openedRowsForRender[child.parentPath] ||
            project.name === child.parentPath) &&
          !isAnyParentClosed
        const icon = isFile
          ? projectFileIcon(child.name, importExtensions)
          : isOpen
            ? 'folderOpen'
            : 'folder'
        const errorsAsKeyValue = Array.from(runtimeErrors, ([key, value]) => ({
          key,
          value,
        }))
        const anyParentFolderHasError = errorsAsKeyValue.some(
          ({ key, value }) => {
            return key.indexOf(child.path) >= 0
          }
        )
        const hasRuntimeError =
          runtimeErrors.has(child.path) || anyParentFolderHasError
        const row: FileExplorerRow = {
          // copy over all the other data that was built up to the DOM render row
          ...child,
          treeItemId: `${explorerId}-item-${child.index}`,
          icon,
          isFolder: !isFile,
          status: hasRuntimeError ? StatusDot() : <></>,
          isOpen,
          render: render,
          onClick: (domIndex: number) => {
            onRowClickCallback(child, domIndex)
            onRowClicked(child, domIndex)
          },
          onDoubleClick: onRowDoubleClicked
            ? (domIndex: number) => {
                onRowDoubleClicked(child, domIndex)
              }
            : undefined,
          onOpen: () => {
            const newOpenedRows = {
              ...openedRowsRef.current,
            }
            const key = child.key
            newOpenedRows[key] = true
            setOpenedRows(newOpenedRows)
          },
          onContextMenuOpen: (domIndex: number) => {
            focusProjectExplorer()
            setActiveIndexWrapper(domIndex)
            setContextMenuRow(child)
          },
          onCreateFile: () => {
            if (
              readOnly ||
              isFileTreeInteractionDisabledRef.current ||
              child.children === null
            ) {
              return
            }
            setSelectedRowWrapper(child)
            startCreatingEntry(child, true)
          },
          isFake: false,
          activeIndex: activeIndex,
          onDelete: () => {
            if (readOnly || isFileTreeInteractionDisabledRef.current) {
              return
            }
            const shouldWeNavigate =
              isPathWithinFileExplorerEntry(file?.path, child.path) &&
              canNavigate
            void runFileTreeMutation(async () => {
              await host.remove(
                child.path,
                shouldWeNavigate,
                project.default_file
              )
              if (host.isCurrent()) toast.success('Deleted successfully')
            })
          },
          onCopy: () => {
            copyToClipBoard.current = {
              path: row.path,
              name: row.name,
              children: row.children,
            }
            setIsCopying(true)
          },
          onPaste: () => {
            if (copyToClipBoard.current) {
              copyEntryToTarget(copyToClipBoard.current, {
                path: row.path,
                name: row.name,
                children: row.children,
              })
            }

            // clear the path
            copyToClipBoard.current = null
            setIsCopying(false)
          },
          onDrop: ({ src }) => {
            const parentPath = getParentAbsolutePath(row.path)
            const parent = flattenedData.find(
              (entry) => entry.path === parentPath
            )
            moveEntryToTarget(src, row, parent ?? project)
          },
          onRenameStart: () => {
            if (readOnly) {
              return
            }
            setIsRenaming(true)
          },
          onRenameEnd: (event: MaybePressOrBlur) => {
            // TODO: Implement renameFolder and renameFile to navigate
            setIsRenaming(false)
            setFakeRow(null)
            const requestedName = String(
              (event?.target &&
                'value' in event.target &&
                event.target.value) ||
                ''
            )
            if (!event || (row.isFake && 'key' in event && !requestedName)) {
              // Unmount the temporary row in this update so focus can return after the commit.
              if (row.isFake) {
                const rows = rowsToRenderRef.current.filter(
                  (item) => !item.isFake
                )
                rowsToRenderRef.current = rows
                setRowsToRender(rows)
                setActiveIndexWrapper(
                  rows.findIndex(
                    (item) => item.path === selectedRowRef.current?.path
                  )
                )
              }
              queueMicrotask(() => {
                if (document.activeElement === document.body) {
                  fileExplorerContainer.current?.focus()
                }
              })
              return
            }
            if (!requestedName) {
              return
            }
            const name = row.name
            // Rename a folder
            if (row.isFolder) {
              if (requestedName !== name) {
                if (row.isFake) {
                  // create
                  void runFileTreeMutation(() =>
                    fileOperations.createDirectory(
                      joinOSPaths(
                        getParentAbsolutePath(row.path),
                        requestedName
                      )
                    )
                  )
                } else {
                  const absolutePathToParentDirectory = getParentAbsolutePath(
                    row.path
                  )
                  const oldPath = fsZds.join(
                    absolutePathToParentDirectory,
                    name
                  )
                  const newPath = fsZds.join(
                    absolutePathToParentDirectory,
                    requestedName
                  )
                  const shouldWeNavigate =
                    host.reopenAfterMove &&
                    isPathWithinFileExplorerEntry(file?.path, oldPath) &&
                    canNavigate
                  if (shouldWeNavigate && file && file.path) {
                    void runFileTreeMutation(async () => {
                      await host.rename(oldPath, newPath)
                      if (host.isCurrent())
                        await host.open(file.path.replace(oldPath, newPath))
                    })
                  } else {
                    void runFileTreeMutation(() =>
                      host.rename(oldPath, newPath)
                    )
                  }

                  // TODO: Gotcha... Set new string open even if it fails?
                  if (openedRowsRef.current[child.key]) {
                    // If the file tree had the folder opened make the new one open.
                    const newOpenedRows = {
                      ...openedRowsRef.current,
                    }
                    const key = constructPath({
                      parentPath: child.parentPath,
                      name: requestedName,
                    })
                    newOpenedRows[key] = true
                    setOpenedRows(newOpenedRows)
                  }
                }
              }
            } else if (row.isFake) {
              // create a new file. Respect a user-typed extension, otherwise
              // assume the file is KCL.
              const fileName = fileNameHasExtension(requestedName)
                ? requestedName
                : requestedName + FILE_EXT
              const requestedAbsolutePath = joinOSPaths(
                getParentAbsolutePath(row.path),
                fileName
              )
              const contents = fileName.endsWith(FILE_EXT)
                ? newKclFile(undefined, host.defaultUnit, wasmInstance)
                : ''
              if (isErr(contents)) {
                trap(contents)
                return
              }
              if (fileName.endsWith(FILE_EXT) && file && canNavigate) {
                // Create the KCL file and navigate to (open) it in the editor.
                void host
                  .flush()
                  .then((saved) => {
                    if (!saved) return
                    void runFileTreeMutation(async () => {
                      const extension = fsZds.extname(fileName)
                      const createdPath = await fileOperations.createUniqueFile(
                        getParentAbsolutePath(requestedAbsolutePath),
                        {
                          stem: fileName.slice(0, -extension.length),
                          extension,
                        },
                        contents
                      )
                      toast.success('Successfully created file.')
                      if (host.isCurrent())
                        await (host.openCreatedFile ?? host.open)(createdPath)
                    })
                  })
                  .catch(reportRejection)
              } else {
                // Non-KCL files stay empty; the KCL caller supplies its own settings.
                void runFileTreeMutation(() =>
                  fileOperations.createFile(requestedAbsolutePath, contents)
                )
              }
            } else {
              // Keep the original extension when the user omits it.
              const fileName =
                fileNameHasExtension(requestedName) ||
                requestedName.startsWith('.')
                  ? requestedName
                  : requestedName +
                    (getVersionedCreoExtensionWithPeriod(name) ||
                      fsZds.extname(name) ||
                      FILE_EXT)
              const requestedAbsoluteFilePathWithExtension = joinOSPaths(
                getParentAbsolutePath(row.path),
                name
              )
              // If your router loader is within the file you are renaming then reroute to the new path on disk
              // If you are renaming a file you are not loaded into, do not reload!
              const shouldWeNavigate =
                host.reopenAfterMove &&
                requestedAbsoluteFilePathWithExtension === file?.path &&
                canNavigate
              void runFileTreeMutation(async () => {
                const destination = joinOSPaths(
                  getParentAbsolutePath(row.path),
                  fileName
                )
                await host.rename(row.path, destination)
                if (shouldWeNavigate && host.isCurrent())
                  await host.open(destination)
              })
            }
          },
        }
        return row
      }) || []
    const requestedRowsToRender = requestedRows.filter((row) => {
      let showPlaceHolder = false
      if (fakeRow?.isFile) {
        // fake row is a file
        const showFileAtSameLevel =
          fakeRow?.entry?.parentPath === row.parentPath &&
          !row.isFolder === (fakeRow?.entry?.children === null) &&
          row.name === FILE_PLACEHOLDER_NAME
        const showFileWithinFolder =
          !row.isFolder &&
          !!fakeRow?.entry?.children &&
          fakeRow?.entry?.key === row.parentPath &&
          row.name === FILE_PLACEHOLDER_NAME
        const fakeRowIsNullShowRootFile =
          fakeRow.entry === null &&
          row.parentPath === project.name &&
          row.name === FILE_PLACEHOLDER_NAME
        showPlaceHolder =
          showFileAtSameLevel ||
          showFileWithinFolder ||
          fakeRowIsNullShowRootFile
      } else if (fakeRow?.isFile === false) {
        // fake row is a folder
        const showFolderAtSameLevel =
          fakeRow?.entry?.parentPath === row.parentPath &&
          !row.isFolder === !!fakeRow?.entry?.children &&
          row.name === FOLDER_PLACEHOLDER_NAME
        const showFolderWithinFolder =
          row.isFolder &&
          !!fakeRow?.entry?.children &&
          fakeRow?.entry?.key === row.parentPath &&
          row.name === FOLDER_PLACEHOLDER_NAME
        const fakeRowIsNullShowRootFolder =
          fakeRow.entry === null &&
          row.parentPath === project.name &&
          row.name === FOLDER_PLACEHOLDER_NAME
        showPlaceHolder =
          showFolderAtSameLevel ||
          showFolderWithinFolder ||
          fakeRowIsNullShowRootFolder
      }
      const skipPlaceHolder =
        !(
          row.name === FILE_PLACEHOLDER_NAME ||
          row.name === FOLDER_PLACEHOLDER_NAME
        ) || showPlaceHolder
      row.isFake = showPlaceHolder
      return row.render && skipPlaceHolder
    })
    const currentFileRowIndex = requestedRowsToRender.findIndex(
      (row) => row.path === file?.path
    )
    const shouldSyncCurrentFileSelection =
      currentFileRowIndex >= 0 && !!shouldRevealCurrentFile
    if (shouldSyncCurrentFileSelection) {
      setSelectedRowWrapper(requestedRowsToRender[currentFileRowIndex])
      setActiveIndexWrapper(currentFileRowIndex)
      if (
        host.takeFocusRequest?.(currentFileRow.path) &&
        document.activeElement === document.body
      ) {
        fileExplorerContainer.current?.focus({ preventScroll: true })
      }
      lastSyncedFilePathRef.current = file?.path
    }
    if (openedRowsChanged) {
      setOpenedRowsWrapper(openedRowsForRender)
    }
    setRowsToRender(requestedRowsToRender)
    rowsToRenderRef.current = requestedRowsToRender
    previousProject.current = project
    // eslint-disable-next-line react-hooks/exhaustive-deps -- TODO: blanket-ignored fix me!
  }, [
    project,
    openedRows,
    fakeRow,
    activeIndex,
    errors,
    file?.path,
    importExtensions,
    explorerId,
  ])
  useEffect(() => {
    if (isRenaming) {
      const fileExplorerContainerElement = fileExplorerContainer.current
      keymap?.removeScope(PROJECT_EXPLORER_FOCUSED_COMMAND_SCOPE)
      keymap?.applyScope(PROJECT_EXPLORER_RENAMING_KEYMAP_SCOPE)
      return () => {
        keymap?.removeScope(PROJECT_EXPLORER_RENAMING_KEYMAP_SCOPE)
        if (fileExplorerContainerElement?.contains(document.activeElement)) {
          keymap?.applyScope(PROJECT_EXPLORER_FOCUSED_COMMAND_SCOPE)
        }
      }
    }
    keymap?.removeScope(PROJECT_EXPLORER_RENAMING_KEYMAP_SCOPE)
  }, [isRenaming, keymap])

  // Handle clicks outside of the explorer at the global DOM level.
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        event.target instanceof Element &&
        event.target.closest('[role="tree"]')?.isConnected === false
      )
        return
      const path = event.composedPath ? event.composedPath() : []
      if (
        projectExplorerRef.current &&
        !path.includes(projectExplorerRef.current)
      ) {
        keymap?.removeScope(PROJECT_EXPLORER_FOCUSED_COMMAND_SCOPE)
        keymap?.removeScope(PROJECT_EXPLORER_RENAMING_KEYMAP_SCOPE)
        setActiveIndexWrapper(NOTHING_IS_SELECTED)
      }
    }
    document.addEventListener('click', handleClickOutside)
    return () => {
      document.removeEventListener('click', handleClickOutside)
    }
  }, [keymap, setActiveIndexWrapper])

  // Compute which entry should be highlighted for external drag
  const getHighlightedEntry = useCallback((): FileExplorerEntry | null => {
    if (!isExternalDragOver || !dragOverTarget) return null
    // If dragging over a folder, highlight that folder
    if (dragOverTarget.children !== null) {
      return dragOverTarget
    }
    // If dragging over a file, highlight its parent folder
    const parentPath = dragOverTarget.parentPath
    const parentEntry = rowsToRender.find(
      (row) => row.key === parentPath && row.children !== null
    )
    return parentEntry || null
  }, [isExternalDragOver, dragOverTarget, rowsToRender])
  const highlightedEntry = getHighlightedEntry()
  const handleExplorerFocus = useCallback(
    (event: ReactFocusEvent<HTMLDivElement>) => {
      setTreeFocused(event.target === event.currentTarget)
      keymap?.applyScope(PROJECT_EXPLORER_FOCUSED_COMMAND_SCOPE)
      if (
        event.target === fileExplorerContainer.current &&
        activeIndexRef.current === NOTHING_IS_SELECTED
      ) {
        setActiveIndexWrapper(CONTAINER_IS_SELECTED)
      }
    },
    [keymap, setActiveIndexWrapper]
  )
  const handleExplorerBlur = useCallback(
    (event: ReactFocusEvent<HTMLDivElement>) => {
      setTreeFocused(false)
      const nextTarget = event.relatedTarget
      if (
        nextTarget instanceof Node &&
        projectExplorerRef.current?.contains(nextTarget)
      ) {
        return
      }
      keymap?.removeScope(PROJECT_EXPLORER_FOCUSED_COMMAND_SCOPE)
      keymap?.removeScope(PROJECT_EXPLORER_RENAMING_KEYMAP_SCOPE)
      setActiveIndexWrapper(NOTHING_IS_SELECTED)
    },
    [keymap, setActiveIndexWrapper]
  )
  return (
    <div
      className="h-full relative overflow-y-auto overflow-x-hidden mr-[6px]"
      ref={projectExplorerRef}
    >
      <div
        className={`group/files overflow-auto absolute pb-12 inset-0 ${activeIndex === -1 ? 'border-primary' : ''} ${isRootDragOver ? 'ring-2 ring-inset ring-primary bg-primary/10' : ''} ${isExternalDragOver && !highlightedEntry ? 'ring-2 ring-inset ring-primary bg-primary/5' : ''}`}
        data-testid="file-pane-scroll-container"
        tabIndex={0}
        role="tree"
        aria-label="Files Explorer"
        aria-activedescendant={
          treeFocused && !isRenaming
            ? rowsToRender[activeIndex]?.treeItemId
            : undefined
        }
        aria-describedby={
          isFileTreeInteractionDisabled ? pendingFileOperationId : undefined
        }
        ref={fileExplorerContainer}
        onFocus={handleExplorerFocus}
        onBlur={handleExplorerBlur}
        onClick={(event) => {
          if (isFileTreeInteractionDisabled) {
            return
          }
          if (event.target === fileExplorerContainer.current) {
            focusProjectExplorer()
            setActiveIndexWrapper(CONTAINER_IS_SELECTED)
            setSelectedRowWrapper(null)
          }
        }}
        onDragEnter={(e) => {
          if (isFileTreeInteractionDisabled) {
            return
          }
          if (handleExternalDragEvent(e) && !readOnly) {
            externalDragCounter.current++
            setIsExternalDragOver(true)
          }
        }}
        onDragOver={(e) => {
          if (isFileTreeInteractionDisabled) {
            return
          }
          // Rows handle dragover first. The background targets the project root.
          const isOverBackground = !e.defaultPrevented
          if (handleExternalDragEvent(e)) {
            if (isOverBackground) setDragOverTarget(null)
            e.dataTransfer.dropEffect = readOnly ? 'none' : 'copy'
          } else if (
            !readOnly &&
            e.dataTransfer.types.includes(FILE_EXPLORER_DRAG_TYPE)
          ) {
            setIsRootDragOver(isOverBackground)
            if (isOverBackground) {
              e.preventDefault()
              e.dataTransfer.dropEffect = 'move'
            }
          }
        }}
        onDragLeave={(e) => {
          if (
            !(e.relatedTarget instanceof Node) ||
            !e.currentTarget.contains(e.relatedTarget)
          ) {
            setIsRootDragOver(false)
          }
          if (isFileTreeInteractionDisabled) {
            return
          }
          if (handleExternalDragEvent(e)) {
            externalDragCounter.current--
            if (externalDragCounter.current <= 0) {
              externalDragCounter.current = 0
              setIsExternalDragOver(false)
              setDragOverTarget(null)
            }
          }
        }}
        onDragEnd={() => setIsRootDragOver(false)}
        onDrop={(e) => {
          setIsRootDragOver(false)
          if (isFileTreeInteractionDisabled) {
            return
          }
          if (handleExternalDragEvent(e)) {
            externalDragCounter.current = 0
            setIsExternalDragOver(false)
            if (!readOnly && e.dataTransfer.items.length > 0) {
              void handleExternalFileDrop(e.dataTransfer, dragOverTarget)
            }
            setDragOverTarget(null)
          } else if (!readOnly && !e.defaultPrevented) {
            const src = readFileExplorerDropData(e.dataTransfer)
            if (!src) {
              return
            }
            e.preventDefault()
            const parentPath = getParentAbsolutePath(src.path)
            if (
              isPathWithinFileExplorerEntry(parentPath, project.path) &&
              normalizeFilesystemPathForComparison(parentPath) !==
                normalizeFilesystemPathForComparison(project.path)
            ) {
              moveEntryToTarget(src, project)
            }
          }
        }}
      >
        {isFileTreeInteractionDisabled && (
          <span id={pendingFileOperationId} hidden>
            {fileOperationPendingReason}
          </span>
        )}
        {project && (
          <FileExplorer
            rowsToRender={rowsToRender}
            selectedRow={selectedRow}
            contextMenuRow={contextMenuRow}
            isRenaming={isRenaming}
            isDeleting={isDeleting}
            isCopying={isCopying}
            isInteractionDisabled={isFileTreeInteractionDisabled}
            isExternalDragOver={isExternalDragOver}
            highlightedEntry={highlightedEntry}
            rowContextMenuItems={rowContextMenuItems}
            rowContextMenuContext={rowContextMenuContext}
            onDeleteEnd={() => {
              setIsDeleting(false)
            }}
            onExternalDragOverRow={handleDragOverTarget}
          />
        )}
      </div>
    </div>
  )
}
