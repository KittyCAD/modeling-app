import {
  FileSceneCache,
  fingerprintFileScene,
  type CachedViewport,
} from '@src/lib/kcl/scene/fileSceneCache'
import { applySceneOverlayTheme } from '@src/lib/kcl/scene/applyPreferences'
import {
  type FileSceneRevision,
  persistFileScene,
  readPersistedFileScene,
  touchPersistedFileScene,
} from '@src/lib/kcl/scene/persistedRevision'
import type { ModelingDocumentAdapter } from '@src/lib/kcl/machine/document'
import { observeLegacySceneExecutionSettings } from '@src/lib/kcl/scene/legacyExecutionSettings'
import {
  SceneExecutionEvents as KclManagerEvents,
  type SceneExecutionDoneDetail as KclExecutionDoneDetail,
} from '@src/lib/kcl/scene/execution'
export {
  SceneExecutionEvents as KclManagerEvents,
  type SceneExecutionDoneDetail as KclExecutionDoneDetail,
} from '@src/lib/kcl/scene/execution'
import { buildMinimalDocumentChange } from '@src/lib/minimalDocumentChange'
import type { EntityType } from '@kittycad/lib'
import type { KclVersion } from '@rust/kcl-lib/bindings/KclVersion'
import type { Node } from '@rust/kcl-lib/bindings/Node'
import { SceneInfra } from '@src/clientSideScene/sceneInfra'
import {
  artifactAnnotationsEvent,
  setArtifactGraphEffect,
} from '@src/editor/plugins/artifacts'
import type { KCLError } from '@src/lang/errors'
import {
  compilationIssuesToDiagnostics,
  kclErrorsToDiagnostics,
} from '@src/lang/errors'
import { executeAst, executeAstMock, lintAst } from '@src/lang/langHelpers'
import { refactorZ0006Unified } from '@src/lang/modifyAst/edges'
import {
  ensureDefaultKclVersionOnBlankMain,
  isMainKclPath,
} from '@src/lang/project'
import {
  getNodeFromPath,
  getSettingsAnnotation,
  traverse,
} from '@src/lang/queryAst'
import { CommandLogType } from '@src/lang/std/commandLog'
import { isSketchBlock, isTopLevelModule, topLevelRange } from '@src/lang/util'
import type {
  ArtifactGraph,
  ExecCallbacks,
  ExecState,
  OperationCallbackArgs,
  OperationsByModule,
  PathToNode,
  Program,
  VariableMap,
} from '@src/lang/wasm'
import {
  applyOperationCallbackToOperationsByModule,
  emptyExecState,
  emptyOperationsByModule,
  execStateFromRust,
  getKclVersion,
  getOperationsForCurrentFile,
  getSketchCheckpointLimit,
  parse,
  recast,
  resultIsOk,
} from '@src/lang/wasm'
import type { ArtifactIndex } from '@src/lib/artifactIndex'
import { buildArtifactIndex } from '@src/lib/artifactIndex'
import {
  DEFAULT_DEFAULT_LENGTH_UNIT,
  EDITOR_SAVE_DEBOUNCE_MS,
  DEFAULT_EXPERIMENTAL_FEATURES,
  EXECUTE_AST_INTERRUPT_ERROR_MESSAGE,
} from '@src/lib/constants'
import { getOperationKey } from '@src/lib/featureTree/featureTreeOperationTree'
import { DEFAULT_KCL_VERSION } from '@src/lib/kclVersion'
import { markdownMessageElement } from '@src/lib/markdown'
import { markOnce } from '@src/lib/performance'
import type RustContext from '@src/lib/rustContext'
import type {
  BaseUnit,
  KclSettingsAnnotation,
} from '@src/lib/settings/settingsTypes'
import {
  getSettingsFromActorContext,
  jsAppSettings,
} from '@src/lib/settings/settingsUtils'

import {
  FALLBACK_SKETCH_CHECKPOINT_LIMIT,
  createHistoryExtension,
} from '@src/editor/historyConfig'
import { EngineDebugger } from '@src/lib/debugger'
import {
  type handleSelectionBatch as handleSelectionBatchFn,
  processCodeMirrorRanges,
  type processCodeMirrorRanges as processCodeMirrorRangesFn,
} from '@src/lib/selections'
import { err, reportRejection } from '@src/lib/trap'
import { deferredCallback } from '@src/lib/utils'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { reportFileOperationError } from '@src/lib/fileSystem/operationErrors'
import type {
  PlaneVisibilityMap,
  Selection,
  Selections,
} from '@src/machines/modelingSharedTypes'
import type { ConnectionManager } from '@src/lib/engineConnection/connectionManager'

import {
  invertedEffects,
  isolateHistory,
  redoDepth,
  undoDepth,
} from '@codemirror/commands'
import type { Diagnostic } from '@codemirror/lint'
import { forEachDiagnostic, setDiagnosticsEffect } from '@codemirror/lint'
import {
  Annotation,
  ChangeSet,
  Compartment,
  EditorSelection,
  EditorState,
  type Extension,
  Prec,
  StateEffect,
  Transaction,
  type TransactionSpec,
} from '@codemirror/state'
import type { KeyBinding, ViewUpdate } from '@codemirror/view'
import { EditorView, drawSelection, keymap } from '@codemirror/view'
import {
  clearSceneSelection,
  defaultSelectionFilter,
  setSelectionFilter,
  setSelectionFilterToDefault,
} from '@src/lib/selectionFilterUtils'
import type { StateFrom } from 'xstate'

import {
  addLineHighlight,
  addLineHighlightEvent,
} from '@src/editor/highlightextension'

import {
  computed,
  effect,
  signal,
  untracked,
  type ReadonlySignal,
} from '@preact/signals-core'
import type {
  ApiFile,
  SceneGraphDelta,
  SourceDelta,
} from '@rust/kcl-lib/bindings/FrontendApi'
import { SceneEntities } from '@src/clientSideScene/sceneEntities'
import {
  baseEditorExtensions,
  cursorBlinkingCompartment,
  lineWrappingCompartment,
} from '@src/editor'
import {
  HistoryView,
  type TransactionSpecNoChanges,
} from '@src/editor/HistoryView'
import { historyCompartment } from '@src/editor/compartments'
import {
  createEmptyAst,
  setAstEffect,
  updateAstAnnotation,
} from '@src/editor/plugins/ast'
import {
  requestCameraReset,
  requestSkipExecution,
} from '@src/editor/plugins/execution'
import { fsHistoryExtension } from '@src/editor/plugins/fs'
import { sketchCheckpointHistoryEffect } from '@src/editor/plugins/sketchCheckpoints'
import {
  appSettingsThemeEffect,
  editorTheme,
  settingsUpdateAnnotation,
  themeCompartment,
} from '@src/editor/plugins/theme'
import { requestWriteToFile } from '@src/editor/plugins/write'
import { zookeeperHistoryExtension } from '@src/lib/zookeeper/editorPlugin'
import { getAutomaticallyRenderEnabledFromSettings } from '@src/lib/automaticRendering'
import { isCodeTheSame, normalizeLineEndings } from '@src/lib/codeEditor'
import { isPathNotFoundError } from '@src/lib/desktop'
import { bracket } from '@src/lib/exampleKcl'
import { setKclVersion } from '@src/lib/kclVersion'
import { resetCameraAfterExecution } from '@src/lib/resetCameraPosition'
import { createProjectThumbnail } from '@src/lib/screenshot'
import { getSelectionTypeDisplayText } from '@src/lib/selections'
import { type Themes, getResolvedTheme } from '@src/lib/theme'
import { getViewportPostEffect } from '@src/lib/settings/viewportRendering'
import type {
  ModelingMachineEvent,
  modelingMachine,
} from '@src/machines/modelingMachine'
import { waitForUserFeaturesSettled } from '@src/machines/userFeaturesMachine'
import type { ExecutingEditor } from '@src/registry/contracts/projectSession'
import {
  CODE_EDITOR_FOCUSED_KEYMAP_SCOPE,
  CODE_EDITOR_NOT_FOCUSED_KEYMAP_SCOPE,
} from '@src/registry/contracts/keymap'
import toast from 'react-hot-toast'
import type { ProjectSystemDeps } from '@src/lib/projectSession/project'
import { File } from '@src/lib/projectSession/file'
import { createLatestFileSaveQueue } from '@src/lib/projectSession/latestFileSaveQueue'

interface EditorExecutionRequest {
  newCode: string
  shouldResetCamera: boolean
  requestedUserDocumentVersion: number
  forceExecution?: boolean
  executionOptions?: Pick<ExecuteArgs, 'updateThumbnail'>
}

interface DeferredEditorExecution extends EditorExecutionRequest {
  requestedOwnershipVersion: number
  requestedPath: string
  requestedProjectPath: string | undefined
}

interface ExecuteArgs {
  connectionSetup?: boolean
  ast?: Node<Program>
  executionId?: number
  updateThumbnail?: boolean
  frameScene?: () => Promise<void>
}

interface EditorFileSave {
  newCode: string
  requestedDocumentVersion: number
  requestedPath: string
  options: { suppressConflictToast?: boolean }
}

interface EditorFileSaveSnapshot extends EditorFileSave {
  mode: 'current' | 'outgoing'
  baseline: string
  previousWrites: readonly { newCode: string }[]
  fileSelectionGeneration: number
  cloudSnapshotGeneration: number
}

type UpdateCodeEditorOptions = {
  shouldExecute: boolean
  shouldSyncRust: boolean
  shouldClearHistory: boolean
  /** Only has an effect if `shouldClearHistory` is `false`.
  if it is `true` then this will act as `false`. */
  shouldAddToHistory: boolean
  shouldWriteToDisk: boolean
  /** Only has an effect if `shouldExecute` is also `true`. */
  shouldResetCamera: boolean
}

type UpdateCodeEditorAdditionalSpec = {
  annotations?: Annotation<unknown>[]
  effects?: StateEffect<unknown>[]
  sketchCheckpointId?: number | null
}

type FromFileOptions = {
  shouldSyncRustOnOpen: boolean
  assertCurrent?: () => void
  backgroundSave?: boolean
}

const requestSkipRustUpdate = StateEffect.define<boolean>()

type SyntheticHistoryCommit = {
  undoCode: string
  redoCode: string
  undoCheckpointId: number | null
  redoCheckpointId: number | null
  options: Pick<
    UpdateCodeEditorOptions,
    'shouldExecute' | 'shouldResetCamera' | 'shouldWriteToDisk'
  >
  undoAdditionalSpec?: UpdateCodeEditorAdditionalSpec
  redoAdditionalSpec?: UpdateCodeEditorAdditionalSpec
}

type DirectSketchHistoryMarker = {
  entryId: number
}

const syntheticHistoryCommitEffect =
  StateEffect.define<SyntheticHistoryCommit>()
const directSketchHistoryMarkerEffect =
  StateEffect.define<DirectSketchHistoryMarker>()

type ExecutionCompletionStatus = 'completed' | 'cancelled' | 'cleanup'

type ExecutionCompletionResult = {
  generation: number
  status: ExecutionCompletionStatus
}

declare global {
  interface Window {
    EditorSelection: typeof EditorSelection
    EditorView: typeof EditorView
  }
}

// We need to be able to create these during tests dynamically (via
// page.evaluate) So that's why this exists.
window.EditorSelection = EditorSelection
window.EditorView = EditorView

const PERSIST_CODE_KEY = 'persistCode'

const keymapCompartment = new Compartment()
const executionCompartment = new Compartment()

const updateOutsideEditorAnnotation = Annotation.define<boolean>()
export const updateOutsideEditorEvent = updateOutsideEditorAnnotation.of(true)

function notifyDefaultKclVersionSeeded() {
  toast.success(
    `Set project to use the default version (KCL ${DEFAULT_KCL_VERSION}).`,
    { duration: 5_000 }
  )
}

const modelingMachineAnnotation = Annotation.define<boolean>()
export const modelingMachineEvent = modelingMachineAnnotation.of(true)

const setDiagnosticsAnnotation = Annotation.define<boolean>()
export const setDiagnosticsEvent = setDiagnosticsAnnotation.of(true)

export const hotkeyRegisteredAnnotation = Annotation.define<string>()

export interface PendingFeatureTreeSourceSelection {
  path: string
  range: [number, number, number]
}

/** A Modeling view lends its document and scene; the legacy file route continues to allocate them. */
export interface KclManagerViewHost {
  document: ModelingDocumentAdapter
  sceneInfra: SceneInfra
  publishState: (state: ExecState) => void
  requestRender: () => Promise<void>
  hasPendingOnlineExecution?: () => boolean
}

export class KclManager extends File {
  // SYSTEM DEPENDENCIES

  private _wasmInstance: ModuleType | null = null
  /** in the case of WASM crash, we should ensure the new refreshed WASM module is held here. */
  get wasmInstancePromise() {
    return this.systemDeps.wasmInstancePromise
  }
  set wasmInstancePromise(newInstancePromise: Promise<ModuleType>) {
    this.systemDeps.wasmInstancePromise = newInstancePromise
    void newInstancePromise
      .then((instance) => {
        if (
          !this.closed &&
          this.systemDeps.wasmInstancePromise === newInstancePromise
        ) {
          this._wasmInstance = instance
        }
      })
      .catch(reportRejection)
  }
  /**
   * You probably should use `wasmInstancePromise` instead.
   *
   * This is for when you need the wasm instance in synchronous time,
   * you can't make it asynchronous,
   * and for some reason you can absolutely guarantee WASM will be done initializing.
   */
  get wasmInstance(): ModuleType {
    if (this._wasmInstance === null) {
      // eslint-disable-next-line  suggest-no-throw/suggest-no-throw
      throw new Error('Attempted to get wasmInstance before initialization')
    }
    return this._wasmInstance
  }
  private closed = false
  private fileSelectionGeneration = 0
  get hasDocumentHost() {
    return this.viewHost !== undefined
  }
  readonly systemDeps: ProjectSystemDeps
  private _modelingSend: (eventInfo: ModelingMachineEvent) => void = () => {}
  /** React publishes modeling snapshots for consumers such as Named Views. */
  private readonly _modelingState = signal<StateFrom<
    typeof modelingMachine
  > | null>(null)

  get modelingStateSignal(): ReadonlySignal<StateFrom<
    typeof modelingMachine
  > | null> {
    return this._modelingState
  }

  // CORE STATE

  private readonly _editorView: EditorView
  private readonly _globalHistoryView: HistoryView
  private readonly editorStatesByPath = new Map<string, EditorState>()
  private restoredEditorHistoryOnLastFileSwitch = false
  private disposeGlobalHistorySubscription: (() => boolean) | undefined

  /**
   * The core state in KclManager are the code and the selection.
   * all other state should be derived from the code or selection in some way.
   */
  private _code = signal(bracket)
  private _hasEditsSinceLastExecution = signal(false)
  private pendingOnlineExecution = signal<DeferredEditorExecution | undefined>(
    undefined
  )
  private hasPendingOnlineExecutionSignal = computed(
    () => this.hasPendingOnlineExecution
  )
  private _documentVersion = 0
  private _userDocumentVersion = 0
  private lastCommittedCode = ''
  private lastCommittedAdditionalSpec:
    | UpdateCodeEditorAdditionalSpec
    | undefined
  private lastCommittedSketchCheckpointId: number | null = null
  private readonly directSketchHistoryCheckpointsByEntryId = new Map<
    number,
    {
      undoCheckpointId: number | null
      redoCheckpointId: number | null
    }
  >()
  private pendingDirectSketchHistoryEntries: Array<{
    entryId: number
    undoCheckpointId: number | null
  }> = []
  private nextDirectSketchHistoryEntryId = 0
  private lastSketchCheckpointRestoreRequestId = 0
  private sketchCheckpointLimit = FALLBACK_SKETCH_CHECKPOINT_LIMIT
  private lastExecutedCode: string = ''
  private sketchSourceNeedsRefresh = false
  lastSuccessfulCode: string = ''
  captureProjectThumbnail?: (renderedCanvas?: HTMLCanvasElement) => void
  get code(): string {
    return this.editorView.state.doc.toString()
  }

  /** Present active editor data to Rust after Zookeeper has already deleted the file on disk. */
  async asRustApiFile(): Promise<ApiFile> {
    try {
      return await super.asRustApiFile()
    } catch (error: unknown) {
      if (!isPathNotFoundError(error)) {
        return Promise.reject(error)
      }

      return {
        id: this.id,
        path: this.path,
        text: this.code,
      }
    }
  }

  get currentSketchCheckpointId(): number | null {
    return this.lastCommittedSketchCheckpointId
  }
  get codeSignal() {
    return this._code
  }
  get hasEditsSinceLastExecutionSignal() {
    return this._hasEditsSinceLastExecution
  }
  get execution(): ExecutingEditor {
    return {
      code: this._code,
      hasEditsSinceLastExecution: this._hasEditsSinceLastExecution,
      hasPendingOnlineExecution: this.hasPendingOnlineExecutionSignal,
      isExecuting: this._isExecuting,
      executionElapsedMs: this._executionElapsedMs,
      selectionStatusLabel: this._selectionStatusLabel,
      showExperimentalFeaturesStatusBarItem:
        this._showExperimentalFeaturesStatusBarItem,
      getPendingCommandCount: () =>
        Object.keys(this.engineCommandManager.pendingCommands).length,
      executeCode: (code) => this.executeCode(code),
      updateCode: (code, options) => this.updateCodeEditor(code, options),
    }
  }
  private markCodeAsExecuted(code: string) {
    this.lastExecutedCode = code
    const isCurrent = isCodeTheSame(this.code, code)
    if (isCurrent) {
      this.sketchSourceNeedsRefresh = false
      this.pendingOnlineExecution.value = undefined
    }
    this._hasEditsSinceLastExecution.value = !isCurrent
  }

  // Derived state
  sceneEntitiesManager: SceneEntities
  sceneInfra: SceneInfra
  rustContext: RustContext
  engineCommandManager: ConnectionManager

  /** The Abstract Syntax Tree generated from parsing the KCL code */
  private _ast = signal<Node<Program>>(createEmptyAst())
  /** Effective language version from the last safeParse; null until parsed or on failure. */
  private _kclProgramVersion = signal<KclVersion | null>(null)
  _lastAst: Node<Program> = createEmptyAst()
  get ast() {
    return this._ast.value
  }
  get astSignal() {
    return this._ast
  }
  get kclProgramVersionSignal() {
    return this._kclProgramVersion
  }
  get lastGoodAst() {
    return this._lastAst
  }
  set ast(ast) {
    if (this._ast.value.body.length !== 0) {
      // last intact ast, if the user makes a typo with a syntax error, we want to keep the one before they made that mistake
      this._lastAst = structuredClone(this._ast.value)
    }
    this._ast.value = ast
    this.dispatchUpdateAst(ast)
  }
  livePathsToWatch = signal<string[]>([])

  private _execState = signal<ExecState>(emptyExecState())
  private stopNamedViewInvalidation: (() => void) | undefined
  /**
   * The engine scene generation from the last execution: the number of runs
   * that changed the engine scene. Runs answered from the cache leave it
   * unchanged.
   *
   * Sketch-solve syncs and mock executions replace `execState` without sending
   * an engine command.  A consumer that must act only on a rebuilt scene
   * subscribes here rather than to `execStateSignal`.
   */
  private _engineSceneGeneration = signal(0)
  /**
   * Incremented on every execution completion (success, failure, or cancel),
   * even if cached.
   * Used so callers can wait for "next" run.
   */
  private _executionGeneration = 0
  private _lastExecutionCompletion: ExecutionCompletionResult = {
    generation: 0,
    status: 'completed',
  }
  private _executionCompletionWaiters: {
    afterGeneration: number
    resolve: (result: ExecutionCompletionResult) => void
  }[] = []
  private _liveOperationsByModule = signal<OperationsByModule>(
    emptyOperationsByModule()
  )
  private _showLiveOperationsByModule = signal(false)
  /** The module that received the most recent live operation callback. */
  private _liveActiveModuleId = signal<number | null>(null)
  /** Operation key (from getOperationKey) of the most recent live operation. */
  private _liveLatestOperationKey = signal<string | null>(null)
  private activeLiveOperationExecutionId: number | null = null
  private executionGeneration = 0

  private _variables = signal<VariableMap>({})
  lastSuccessfulVariables: VariableMap = {}
  lastSuccessfulOperations: OperationsByModule = emptyOperationsByModule()
  private _pendingFeatureTreeSourceSelection =
    signal<PendingFeatureTreeSourceSelection | null>(null)
  private _logs = signal<string[]>([])
  private _errors = signal<KCLError[]>([])
  private _diagnostics = signal<Diagnostic[]>([])
  private _sketchSolveDiagnostics = signal<Diagnostic[]>([])
  private _allDiagnostics = computed(() =>
    this.makeUniqueDiagnostics([
      ...this._diagnostics.value,
      ...this._sketchSolveDiagnostics.value,
    ])
  )
  private _lastEvent: { event: string; time: number } | null = null
  private _highlightRange: Array<[number, number]> = [[0, 0]]
  static emptySelectionRanges: Selections = {
    otherSelections: [],
    graphSelections: [],
  }
  /** a representation of selections used by modelingMachine */
  private _selectionRanges: Selections = KclManager.emptySelectionRanges
  private _selectionRangesSignal = signal<Selections>(this._selectionRanges)
  selectionFilter = signal<EntityType[]>(defaultSelectionFilter)
  private _selectionStatusLabel = computed(
    () =>
      getSelectionTypeDisplayText(
        this._ast.value,
        this._selectionRangesSignal.value
      ) ?? 'No selection'
  )
  undoDepth = signal(0)
  redoDepth = signal(0)
  historyOperationInProgress = signal(false)
  private updateHistoryDepth = (state = this._editorView.state) => {
    const localUndo = undoDepth(this.viewHost?.document.state ?? state)
    const localRedo = redoDepth(this.viewHost?.document.state ?? state)
    const globalUndo = this._globalHistoryView.undoDepth
    const globalRedo = this._globalHistoryView.redoDepth

    this.undoDepth.value = localUndo || globalUndo
    this.redoDepth.value = localRedo || globalRedo
    this.historyOperationInProgress.value =
      this._globalHistoryView.isOperationInProgress
  }
  undoListenerEffect = EditorView.updateListener.of((vu) => {
    this.updateHistoryDepth(vu.state)
  })
  get operations() {
    return getOperationsForCurrentFile({
      operationsByModule: this.execState.operations,
      filenames: this.execState.filenames,
      currentPath: this.path,
    })
  }
  get operationsByModule() {
    return this._showLiveOperationsByModule.value
      ? this._liveOperationsByModule.value
      : this.execState.operations
  }
  get liveActiveModuleId() {
    return this._liveActiveModuleId.value
  }
  get liveLatestOperationKey() {
    return this._liveLatestOperationKey.value
  }
  /**
   * A client-side representation of the commands that have been sent,
   * the geometry they represent, and the connections between them.
   *
   * see: src/lang/std/artifactGraph-README.md for a full explanation.
   */
  artifactGraph: ArtifactGraph = new Map()
  artifactIndex: ArtifactIndex = []
  private artifactGraphPublicationVersion = 0

  // INTERNAL BOOKKEEPING STATE

  /**
   * Watching the file system for updates and reacting to them.
   * TODO: might need to watch for deletions here or in the project eventually.
   *
   * NOTE: This listener is in *addition* to the base File class one, so it must have a distinct name and
   * In future, event listeners like `onWatchEvent` should be Facets in the CodeMirror sense.
   */
  #onWatchEvent = (_eventType: string, path: string) => {
    // TODO: We can remove this once we make it impossible to have
    // a KclManager without a ZDSProject.
    if (
      path !== this.path ||
      !this.systemDeps.projectPath.value ||
      this.path.length < 1
    ) {
      return
    }
    // Your current file is changed, read it from disk and write it into the code manager and execute the AST,
    // unless the change was initiated by us (the currently running instance).
    const requestedDocumentVersion = this._documentVersion
    const ownPendingCode =
      this.fileSwitchSaves.get(path)?.newCode ??
      this.inFlightFileWrites.get(path)?.newCode
    this.textFileIO
      .read(path)
      .then((code) => {
        if (requestedDocumentVersion !== this._documentVersion) {
          return
        }
        const isInSketchMode =
          this.modelingState?.matches('Sketch') ||
          this.modelingState?.matches('sketchSolveMode')

        if (isCodeTheSame(code, this.code)) {
          this.markFileCodeAsSynced(code)
          return
        }

        if (
          ownPendingCode !== undefined &&
          isCodeTheSame(code, ownPendingCode)
        ) {
          // A background save may finish after this file was selected and edited again.
          this.markFileCodeAsSynced(code)
          return
        }

        // A delayed watcher notification can describe our last acknowledged
        // save while the editor already contains a newer committed edit or preview.
        if (isCodeTheSame(code, this._lastKnownFileCode.peek())) return

        // Zookeeper history needs to record the active-file edit against the
        // editor's pre-write text, so don't let the watcher preemptively reload
        // it or report its intermediate editor state as an unsaved local edit.
        if (
          this.zookeeperManagerMachineBulkManipulatingFileSystem ||
          this.zookeeperHistoryRecordingInProgress
        ) {
          return
        }

        if (this.hasUnsavedLocalChanges()) {
          console.warn(
            'External file change detected while local edits are unsaved. Skipping automatic reload to avoid overwriting the editor buffer.'
          )
          toast.error(
            'File changed on disk while this editor has unsaved changes. Reload was skipped to protect your work.'
          )
          return
        }

        if (!isCodeTheSame(code, this.code)) {
          // Nothing written out yet by ourselves, or it's not the same as the current file content
          // -> this must be an external change -> re-execute.
          this.updateCodeEditor(code, {
            // Snapshot backings rebuild the full Rust project and execute once there.
            shouldExecute: this.storage?.externalChanges !== 'snapshot',
            shouldResetCamera: !isInSketchMode,
            shouldAddToHistory: true,
            // We explicitly do not write to the file here since we are loading from
            // the file system and not the editor.
            shouldWriteToDisk: false,
          })
          this.markFileCodeAsSynced(code)
          this.sketchSourceNeedsRefresh = Boolean(isInSketchMode)

          toast('Reloading file from disk.', { icon: '📁' })
        }
      })
      .catch(reportRejection)
  }
  private _wasmInitFailed = signal<boolean | undefined>(undefined)
  private _astParseFailed = false
  private _fileSettings: KclSettingsAnnotation = {}
  private _fileSettingsSignal = signal<KclSettingsAnnotation>(
    this._fileSettings
  )
  private _showExperimentalFeaturesStatusBarItem = computed(
    () =>
      (
        this._fileSettingsSignal.value.experimentalFeatures ??
        DEFAULT_EXPERIMENTAL_FEATURES
      ).type !== 'Deny'
  )
  private _cancelTokens: Map<number, boolean> = new Map()
  private _executeIsStale: ExecuteArgs | null = null
  private _isExecuting = signal(false)
  private _executionElapsedMs = signal<number | null>(null)
  private executionStartedAtMs: number | null = null
  private executionTimerIntervalId: ReturnType<typeof setInterval> | undefined =
    undefined
  get isExecuting() {
    return this._isExecuting.value
  }
  get isExecutingSignal() {
    return this._isExecuting
  }
  private _isAllTextSelected: boolean = false
  private _isShiftDown: boolean = false
  private _kclVersion: string = ''
  // Written contents identify our own watcher events; retained buffers survive failed navigation saves.
  private inFlightFileWrites = new Map<string, { newCode: string }>()
  private fileSwitchSaves = new Map<string, EditorFileSaveSnapshot>()
  private readonly fileSaveQueue = createLatestFileSaveQueue(
    (request: EditorFileSaveSnapshot) => this.persistFileSnapshot(request)
  )
  private timeoutWriter: ReturnType<typeof setTimeout> | undefined = undefined
  private timeoutRewatch: ReturnType<typeof setTimeout> | undefined = undefined
  private get storage() {
    return this.systemDeps.projectSession?.storageFor(
      this.systemDeps.project.peek()?.path ?? this.path
    )
  }

  readonly storageReadOnlyCompartment = new Compartment()
  private executionTimeoutId: ReturnType<typeof setTimeout> | undefined =
    undefined
  /** Only the executing editor may change the shared engine scene. */
  private sceneSettingsActive = signal(false)
  private disposeSettings: (() => void) | undefined
  private _automaticallyRenderEnabled = true
  private readonly _lastKnownFileCode = signal('')
  public writeCausedByAppCheckedInFileTreeFileSystemWatcher = false
  public zookeeperManagerMachineBulkManipulatingFileSystem = false
  /**
   * Zookeeper needs to record history against the editor state captured before
   * its file writes land, so file watchers must not reload the active editor
   * while the pending history entry is being assembled.
   */
  public zookeeperHistoryRecordingInProgress = false
  /**
    Indicator Promise that is pending while a live write is happening.
    If this value isn't `null`, don't watch for file system writes it was probably us!
   */
  public writingPromise = signal<Promise<unknown> | null>(null)
  sceneInfraBaseUnitMultiplierSetter: (unit: BaseUnit) => void = () => {}
  /** Values merged in from former EditorManager and CodeManager classes */
  private _convertToVariableEnabled: boolean = false
  private _convertToVariableCallback: () => void = () => {}

  // CONFIGURATION

  /** In the future this could be a setting. */
  public longExecutionTimeMs = 1000 * 60 * 5
  private _hotkeys: { [key: string]: () => void } = {}

  private readonly fileSceneCache = new FileSceneCache<
    FileSceneRevision & { storedSketch?: Uint8Array<ArrayBuffer> }
  >()
  private restoredSceneGeneration = 0
  private fileSceneCapture:
    | { key: string; generation: number; code: string }
    | undefined
  private localSketchSource: string | undefined

  get canStartLocalSketch() {
    return (
      this.engineCommandManager.localSceneDisconnected.peek() &&
      this.localSketchSource !== undefined &&
      this.localSketchSource === this.code &&
      !this.isExecuting
    )
  }

  private restoredViewport: CachedViewport | undefined

  get restoredFileViewport() {
    return this.restoredViewport
  }

  cacheFileViewport(generation: number | null, viewport: CachedViewport) {
    const capture = this.fileSceneCapture
    if (
      !capture ||
      capture.generation !== generation ||
      this.execState.engineSceneGeneration !== generation ||
      this.code !== capture.code ||
      this.closed ||
      this.hasErrors()
    )
      return

    const entry: FileSceneRevision = {
      viewport,
      state: this.execState,
      ast: this.ast,
      fileSettings: this.fileSettings,
      programVersion: this._kclProgramVersion.peek(),
      logs: this.logs,
      diagnostics: this._diagnostics.peek(),
    }
    this.fileSceneCache.set(capture.key, entry)
    if (generation !== null) {
      const sketch = this.rustContext
        .cacheLocalSketchScene(capture.key, generation)
        .then(async (size) =>
          size
            ? new Uint8Array(
                await this.rustContext.exportLocalSketchScene(
                  capture.key,
                  capture.code
                )
              )
            : new Uint8Array()
        )
      void persistFileScene(capture.key, entry, sketch)
    }
  }

  async restoreCachedFileScene(
    assertCurrent: () => void,
    coldLocalScene = false
  ) {
    if (
      this.viewHost ||
      (!coldLocalScene && !this.engineCommandManager.geometryOnly) ||
      this.modelingState?.matches('sketchSolveMode')
    )
      return false

    const path = this.path
    const code = this.code
    const generation = this.executionGeneration
    const unchanged = () =>
      !this.closed &&
      this.path === path &&
      this.code === code &&
      this.executionGeneration === generation &&
      !this.isExecuting
    const key = await fingerprintFileScene(this).catch(() => undefined)
    assertCurrent()
    if (!key || !unchanged()) return false
    const memoryEntry = this.fileSceneCache.get(key)
    const stored = memoryEntry ? undefined : await readPersistedFileScene(key)
    const entry = memoryEntry ?? stored?.entry
    assertCurrent()
    if (!entry || !unchanged()) return false

    const engine = this.engineCommandManager
    if (!coldLocalScene) {
      engine.disconnectLocalSceneIfIdle()
      if (!engine.localSceneDisconnected.peek()) return false
    }
    const storedSketch = stored?.sketch ?? memoryEntry?.storedSketch
    let ready = storedSketch
      ? await this.rustContext
          .restoreStoredSketchScene(
            storedSketch,
            code,
            entry.state.defaultPlanes
          )
          .catch(() => false)
      : await this.rustContext
          .restoreLocalSketchScene(key, entry.state.defaultPlanes)
          .catch(() => false)
    if (storedSketch && !ready) return false
    if (!ready && memoryEntry) {
      const persisted = await readPersistedFileScene(key)
      assertCurrent()
      if (!unchanged()) return false
      if (persisted) {
        ready = await this.rustContext
          .restoreStoredSketchScene(
            persisted.sketch,
            code,
            entry.state.defaultPlanes
          )
          .catch(() => false)
        if (!ready) return false
      }
    }
    assertCurrent()
    if (!unchanged()) return false
    if (coldLocalScene && !engine.adoptCachedLocalScene()) return false
    if (!engine.localSceneDisconnected.peek()) return false
    if (memoryEntry) void touchPersistedFileScene(key)
    if (stored && ready) {
      this.fileSceneCache.set(key, { ...entry, storedSketch: stored.sketch })
    }
    this.errors = []
    this._astParseFailed = false
    this.pendingOnlineExecution.value = undefined
    this.fileSceneCapture = undefined
    this.localSketchSource = ready ? code : undefined
    this.restoredViewport = entry.viewport
    this.ast = entry.ast
    this._kclProgramVersion.value = entry.programVersion
    this.fileSettings = entry.fileSettings
    const restoredGeneration = --this.restoredSceneGeneration
    this.execState = {
      ...entry.state,
      engineSceneGeneration: restoredGeneration,
    }
    this.lastSuccessfulCode = code
    this.lastSuccessfulOperations = entry.state.operations
    this.lastSuccessfulVariables = entry.state.variables
    this.markCodeAsExecuted(code)
    this.logs = entry.logs
    this.diagnostics = entry.diagnostics
    this.livePathsToWatch.value = Object.values(entry.state.filenames).flatMap(
      (file) => (file?.type === 'Local' ? [file.value] : [])
    )
    void this.updateArtifactGraph(entry.state.artifactGraph)
    this._engineSceneGeneration.value = restoredGeneration
    this.dispatchEvent(
      new CustomEvent<KclExecutionDoneDetail>(KclManagerEvents.ExecutionDone, {
        detail: {
          successful: true,
          isInterrupted: false,
          hasErrors: false,
          restored: true,
        },
      })
    )
    return true
  }

  resetForFileSwitch() {
    this.localSketchSource = undefined
    this.restoredViewport = undefined
    this.fileSceneCapture = undefined
    // These belonged to the previous file
    const emptyState = emptyExecState()
    this.execState = emptyState
    this.lastSuccessfulOperations = emptyState.operations
    this.endLiveOperationUpdates()
    this.setArtifactGraphState(emptyState.artifactGraph)
    this.lastExecutedCode = ''
    this.lastSuccessfulCode = ''
    this._hasEditsSinceLastExecution.value = false
    this.pendingOnlineExecution.value = undefined
    this.lastSuccessfulVariables = emptyState.variables

    // Without this, when leaving a project which has errors and opening another project which doesn't,
    // you'd see the errors from the previous project for a short time until the new code is executed.
    this.errors = []
    this.setSketchSolveDiagnostics([])
  }

  get variables() {
    return this._variables.value
  }
  /** get entire signal for use in React. A plugin transforms its use there */
  get variablesSignal() {
    return this._variables
  }
  // This is private because callers should be setting the entire execState.
  private set variables(variables) {
    this._variables.value = variables
  }

  private set execState(execState) {
    this._execState.value = execState
    this.variables = execState.variables
    if (!this.closed) this.viewHost?.publishState(execState)
  }

  /** Adopt the executor's completed model before the view's machine starts handling it. */
  adoptExecution(code: string, ast: Node<Program>, state: ExecState) {
    if (this.closed) return
    this.ast = ast
    this.execState = state
    this.lastSuccessfulVariables = state.variables
    this.lastSuccessfulOperations = state.operations
    this.lastSuccessfulCode = code
    this.markCodeAsExecuted(code)
    this.setArtifactGraphState(state.artifactGraph)
    this.rustContext
      .adoptExecutedProject(state.defaultPlanes, state.engineSceneGeneration)
      .catch(reportRejection)
  }

  private clearNamedViews() {
    this.execState = { ...this._execState.peek(), namedViews: null }
  }

  private watchNamedViewInvalidation() {
    if (this.stopNamedViewInvalidation) return
    this.stopNamedViewInvalidation = this.rustContext.namedViewsInvalidated.add(
      () => this.clearNamedViews()
    )
  }

  private beginLiveOperationUpdates(executionId: number) {
    this.activeLiveOperationExecutionId = executionId
    this._liveOperationsByModule.value = emptyOperationsByModule()
    this._liveActiveModuleId.value = null
    this._liveLatestOperationKey.value = null
    this._showLiveOperationsByModule.value = true
  }

  private endLiveOperationUpdates() {
    this.activeLiveOperationExecutionId = null
    this._showLiveOperationsByModule.value = false
    this._liveActiveModuleId.value = null
    this._liveLatestOperationKey.value = null
    this._liveOperationsByModule.value = emptyOperationsByModule()
  }

  private createExecutionCallbacks(executionId: number): ExecCallbacks {
    let liveOperationUpdatesFailed = false

    return {
      onOperation: (callback: OperationCallbackArgs) => {
        try {
          if (
            liveOperationUpdatesFailed ||
            this.activeLiveOperationExecutionId !== executionId ||
            this._cancelTokens.get(executionId)
          ) {
            return
          }

          this._liveActiveModuleId.value = callback.moduleId
          this._liveLatestOperationKey.value = getOperationKey(
            callback.operation
          )

          const operationsByModule = applyOperationCallbackToOperationsByModule(
            {
              operationsByModule: this._liveOperationsByModule.value,
              callback,
            }
          )
          this._liveOperationsByModule.value = operationsByModule
        } catch (error) {
          // An exception escaping into WASM can strand its async execution.
          // Stop progressive updates for this run and let finalization continue.
          liveOperationUpdatesFailed = true
          const message =
            error instanceof Error
              ? (error.stack ?? error.message)
              : String(error)
          queueMicrotask(() =>
            reportRejection(`Live operation updates failed: ${message}`)
          )
        }
      },
    }
  }

  get execState() {
    return this._execState.value
  }
  get execStateSignal() {
    return this._execState
  }
  get engineSceneGenerationSignal() {
    return this._engineSceneGeneration
  }
  get pendingFeatureTreeSourceSelection() {
    return this._pendingFeatureTreeSourceSelection.value
  }
  set pendingFeatureTreeSourceSelection(pendingFeatureTreeSourceSelection: PendingFeatureTreeSourceSelection | null) {
    this._pendingFeatureTreeSourceSelection.value =
      pendingFeatureTreeSourceSelection
  }

  /**
   * If the current code has fillet/chamfer calls with deprecated tags and we have
   * execution metadata, apply the Z0006 fix (convert to edges), update the
   * editor, and wait for the next run to complete. Used before opening the edit
   * flow so P&C works (artifact graph no longer has sweepEdges).
   * @returns Promise<true> if fix was applied and we waited for run; Promise<false> otherwise.
   */
  async applyZ0006FixBeforeEdit(): Promise<boolean> {
    const execState = this.execState
    const hasMeta =
      (execState.edgeRefactorMetadata?.length ?? 0) > 0 ||
      (execState.directTagFilletMetadata?.length ?? 0) > 0
    if (!hasMeta) return false
    if (!this.artifactGraph?.size) return false

    const instance = await this.wasmInstancePromise
    const newSource = refactorZ0006Unified(
      this.ast,
      execState.edgeRefactorMetadata ?? [],
      execState.directTagFilletMetadata ?? [],
      this.artifactGraph,
      instance
    )
    if (err(newSource)) return false
    const trimmed = newSource.trim()
    if (!trimmed) return false
    if (trimmed === this.code.trim()) return false

    // Feature-tree edits must wait for the refactored code to execute cleanly
    // so the operation graph is not stale. Cancel/cleanup still release the
    // waiter, but return false below.
    const generationBeforeDispatch = this._executionGeneration
    this._editorView.dispatch({
      changes: {
        from: 0,
        to: this._editorView.state.doc.length,
        insert: trimmed,
      },
    })
    const completion = await this.waitForExecutionGenerationAfter(
      generationBeforeDispatch
    )
    return (
      completion.status === 'completed' &&
      this.lastSuccessfulCode.trim() === trimmed
    )
  }

  /**
   * Returns a promise that resolves when an execution has completed after the given generation.
   * Used by applyZ0006FixBeforeEdit to wait for the re-run after dispatching refactored code.
   */
  private waitForExecutionGenerationAfter(
    afterGeneration: number
  ): Promise<ExecutionCompletionResult> {
    if (this._executionGeneration > afterGeneration) {
      return Promise.resolve(this._lastExecutionCompletion)
    }
    return new Promise((resolve) => {
      this._executionCompletionWaiters.push({ afterGeneration, resolve })
    })
  }

  private async waitForExecutionQueueToIdle(): Promise<void> {
    while (!this.closed && (this.isExecuting || this.executeIsStale)) {
      const generationBeforeWait = this._executionGeneration
      await this.waitForExecutionGenerationAfter(generationBeforeWait)
    }
  }

  private notifyExecutionCompletion(status: ExecutionCompletionStatus): void {
    this._executionGeneration += 1
    const generation = this._executionGeneration
    const completion = { generation, status }
    this._lastExecutionCompletion = completion
    this._executionCompletionWaiters = this._executionCompletionWaiters.filter(
      (waiter) => {
        if (waiter.afterGeneration < generation) {
          waiter.resolve(completion)
          return false
        }
        return true
      }
    )
  }

  // Get the kcl version from the wasm module
  // and store it in the singleton
  // so we don't waste time getting it multiple times
  get kclVersion() {
    if (this._kclVersion === undefined) {
      this._kclVersion = getKclVersion(this.wasmInstance)
      setKclVersion(this.kclVersion)
    }
    return this._kclVersion
  }

  get errors() {
    return this._errors.value
  }
  /** get entire signal for use in React. A plugin transforms its use there */
  get errorsSignal() {
    return this._errors
  }
  set errors(errors) {
    this._errors.value = errors
  }
  get logs() {
    return this._logs.value
  }
  /** get entire signal for use in React. A plugin transforms its use there */
  get logsSignal() {
    return this._logs
  }
  set logs(logs) {
    this._logs.value = logs
  }

  get diagnostics() {
    return this._allDiagnostics.value
  }
  /** get entire signal for use in React. A plugin transforms its use there */
  get diagnosticsSignal() {
    return this._allDiagnostics
  }

  set diagnostics(ds) {
    if (ds === this._diagnostics.value) return
    this._diagnostics.value = ds
    this.setDiagnosticsForCurrentErrors()
  }

  addDiagnostics(ds: Diagnostic[]) {
    if (ds.length === 0) return
    this.diagnostics = this._diagnostics.value.concat(ds)
  }

  setSketchSolveDiagnostics(ds: Diagnostic[]) {
    if (ds === this._sketchSolveDiagnostics.value) return
    this._sketchSolveDiagnostics.value = ds
    this.setDiagnosticsForCurrentErrors()
  }

  syncSketchSolveOutcome(
    code: string,
    sceneGraphDelta: SceneGraphDelta,
    options: { refreshLintDiagnostics?: boolean } = {}
  ): void {
    if (this.closed) return
    const execState = execStateFromRust(sceneGraphDelta.exec_outcome)

    this.diagnostics = []
    this.refreshSketchSolveAst(code, execState, options).catch(reportRejection)

    this.execState = {
      ...execState,
      namedViews: execState.namedViews ?? this.execState.namedViews,
    }
    this.lastSuccessfulVariables = execState.variables
    this.lastSuccessfulOperations = execState.operations
    this.lastSuccessfulCode = code
    this.markCodeAsExecuted(code)
    void this.updateArtifactGraph(execState.artifactGraph)
  }

  private async refreshSketchSolveAst(
    code: string,
    execState: ExecState,
    options: { refreshLintDiagnostics?: boolean }
  ): Promise<void> {
    const instance = await this.systemDeps.wasmInstancePromise
    if (this.code !== code) {
      return
    }
    const parseResult = parse(code, instance)
    if (err(parseResult) || !resultIsOk(parseResult)) {
      return
    }

    // Sketch tools skip normal execution, so keep the AST used by the feature
    // tree aligned with the source and operations returned by the sketch API.
    this.ast = parseResult.program
    this._kclProgramVersion.value = parseResult.kclVersion
    this._astParseFailed = false

    if (options.refreshLintDiagnostics === false) {
      return
    }

    const diagnostics = await lintAst({
      ast: parseResult.program,
      sourceCode: code,
      instance,
      legacyAngleRefactorMetadata: execState.legacyAngleRefactorMetadata,
      edgeRefactorMetadata: execState.edgeRefactorMetadata,
      directTagFilletMetadata: execState.directTagFilletMetadata,
      artifactGraph: execState.artifactGraph,
    })

    if (this.code !== code) {
      return
    }
    this.addDiagnostics(diagnostics)
  }

  hasErrors(): boolean {
    return this._astParseFailed || this.errors.length > 0
  }

  hasParseErrors(): boolean {
    return this._astParseFailed
  }

  setDiagnosticsForCurrentErrors() {
    this.setDiagnostics([
      ...this._diagnostics.value,
      ...this._sketchSolveDiagnostics.value,
    ])
  }

  set isExecuting(isExecuting) {
    this._isExecuting.value = isExecuting
    this.updateExecutionTimer(isExecuting)
    // If we have finished executing and reconnect is not pending,
    // but the execute is stale, we should execute again.
    if (
      !isExecuting &&
      this.executeIsStale &&
      this.sceneEntitiesManager &&
      !this.engineCommandManager.isReconnectPending
    ) {
      const args = this.executeIsStale
      this.executeIsStale = null
      // eslint-disable-next-line @typescript-eslint/no-floating-promises
      this.executeAst(args)
    }
  }

  private updateExecutionTimer(isExecuting: boolean) {
    if (isExecuting) {
      if (this.executionStartedAtMs !== null) {
        return
      }

      this.executionStartedAtMs = Date.now()
      this._executionElapsedMs.value = 0
      this.executionTimerIntervalId = setInterval(() => {
        if (this.executionStartedAtMs === null) {
          return
        }

        this._executionElapsedMs.value = Date.now() - this.executionStartedAtMs
      }, 100)
      return
    }

    if (this.executionTimerIntervalId !== undefined) {
      clearInterval(this.executionTimerIntervalId)
      this.executionTimerIntervalId = undefined
    }

    if (this.executionStartedAtMs !== null) {
      this._executionElapsedMs.value = Date.now() - this.executionStartedAtMs
      this.executionStartedAtMs = null
    }
  }

  get executeIsStale() {
    return this._executeIsStale
  }

  set executeIsStale(executeIsStale) {
    this._executeIsStale = executeIsStale
    // During reconnect, queue edits without interrupting the current execution.
    this.systemDeps.engineCommandManager.executionIsStale =
      executeIsStale !== null && !this.engineCommandManager.isReconnectPending
  }

  get wasmInitFailed() {
    return this._wasmInitFailed.value
  }
  /** get entire signal for use in React. A plugin transforms its use there */
  get wasmInitFailedSignal() {
    return this._wasmInitFailed
  }
  set wasmInitFailed(wasmInitFailed) {
    this._wasmInitFailed.value = wasmInitFailed
  }

  /**
   * This is a CodeMirror extension that listens for selection events
   * and fires off engine commands to highlight the corresponding engine entities.
   * It is not debounced.
   */
  private highlightEngineEntitiesEffect = EditorView.updateListener.of(
    (update: ViewUpdate) => {
      if (update.transactions.some((tr) => tr.isUserEvent('select'))) {
        this.wasmInstancePromise
          .then((wasmInstance) =>
            this.handleOnViewUpdate(
              update,
              processCodeMirrorRanges,
              wasmInstance
            )
          )
          .catch(reportRejection)
      }
    }
  )

  private syncCodeSignalToDoc = EditorView.updateListener.of((update) => {
    if (update.docChanged) {
      const newCode = update.view.state.doc.toString()
      this._documentVersion += 1
      const isProgrammaticUpdate = update.transactions.some((tr) => {
        const ignoredEvents = [
          tr.annotation(updateOutsideEditorEvent.type),
          tr.annotation(hotkeyRegisteredAnnotation),
        ]

        return ignoredEvents.some((value) => Boolean(value))
      })
      if (!isProgrammaticUpdate) {
        this._userDocumentVersion += 1
      }
      this._code.value = newCode
      this._hasEditsSinceLastExecution.value = !isCodeTheSame(
        newCode,
        this.lastExecutedCode
      )
      const shouldSkipRustUpdate = update.transactions.some((tr) =>
        tr.effects.some((e) => e.is(requestSkipRustUpdate) && e.value)
      )
      if (!shouldSkipRustUpdate) {
        this.syncCurrentFileToRust(newCode).catch(reportRejection)
      }
    }
  })

  /**
   * code mirror extension that clears modeling selection state when the document is empty
   */
  private clearSelectionsOnEmptyDoc = EditorView.updateListener.of((update) => {
    // The doc changed and the new code is the empty string
    if (update.docChanged) {
      const newCode = update.view.state.doc.toString()
      if (newCode === '') {
        this.sendModelingEvent({
          type: 'Set selection',
          data: { selection: {}, selectionType: 'singleCodeCursor' },
        })
      }
    }
  })

  private getAutomaticallyRenderSetting() {
    return getAutomaticallyRenderEnabledFromSettings(
      getSettingsFromActorContext(this.systemDeps.settings)
    )
  }

  private getExecutionExtension(
    shouldAutomaticallyRender = this.getAutomaticallyRenderSetting()
  ): Extension {
    return shouldAutomaticallyRender ? this.executeKclEffect : []
  }

  setEditorAutomaticallyRender(shouldAutomaticallyRender: boolean) {
    if (this.viewHost) return
    if (this._automaticallyRenderEnabled === shouldAutomaticallyRender) {
      return
    }

    this._automaticallyRenderEnabled = shouldAutomaticallyRender
    this._editorView.dispatch({
      effects: [
        executionCompartment.reconfigure(
          this.getExecutionExtension(shouldAutomaticallyRender)
        ),
      ],
      annotations: [
        settingsUpdateAnnotation.of(null),
        Transaction.addToHistory.of(false),
      ],
    })
  }

  /**
   * This is a CodeMirror extension that watches for updates to the document,
   * discerns if the change is a kind that we want to re-execute on,
   * then fires (and forgets) an execution with a debounce.
   */
  private async syncCurrentFileToRust(code: string) {
    const path = this.path
    const id = this.id
    await this.systemDeps.modelingReady?.()
    if (
      this.closed ||
      this.path !== path ||
      this.id !== id ||
      this.code !== code
    )
      return
    await this.rustContext.sendUpdateFile(id, code)
  }

  private executeKclEffect = EditorView.updateListener.of((update) => {
    const notIgnoredUpdate =
      update.docChanged &&
      (this.engineCommandManager.connection?.connected ||
        this.engineCommandManager.localSceneDisconnected.peek() ||
        !navigator.onLine)

    const shouldResetCamera = update.transactions.some((tr) =>
      tr.effects.some((e) => e.is(requestCameraReset) && e.value)
    )

    if (notIgnoredUpdate) {
      const newCode = update.state.doc.toString()

      const hasSkipExecutionAnnotation = update.transactions.some((tr) =>
        tr.effects.some((e) => e.is(requestSkipExecution) && e.value)
      )
      const isUndoRedoHistoryReplay = update.transactions.some(
        (tr) => tr.isUserEvent('undo') || tr.isUserEvent('redo')
      )
      const isSketchSolveMode = this.modelingState?.matches('sketchSolveMode')
      const isDirectSketchHistoryReplay =
        isSketchSolveMode &&
        update.transactions.some(
          (tr) =>
            (tr.isUserEvent('undo') || tr.isUserEvent('redo')) &&
            tr.effects.some(
              (effect) =>
                effect.is(directSketchHistoryMarkerEffect) &&
                this.directSketchHistoryCheckpointsByEntryId.has(
                  effect.value.entryId
                )
            )
        )
      const isNonSketchHistoryReplay =
        isUndoRedoHistoryReplay && !isSketchSolveMode
      const shouldSkipExecutionForAnnotation =
        hasSkipExecutionAnnotation && !isNonSketchHistoryReplay

      if (isDirectSketchHistoryReplay) return
      if (shouldSkipExecutionForAnnotation) return

      this.scheduleEditorExecution({
        newCode,
        shouldResetCamera,
        requestedUserDocumentVersion: this._userDocumentVersion,
      })
    }
  })

  private editorOwnershipVersion = 0
  private cancelThumbnailCapture: (() => void) | undefined
  private scenePreferencesChangedDuringExecution = false
  private scheduleEditorExecution(request: EditorExecutionRequest) {
    if (this.closed) return
    const pending = this.pendingOnlineExecution.peek()
    const forceExecution =
      request.forceExecution ||
      (pending?.forceExecution && this.ownsEditorExecution(pending))
    if (
      (this._automaticallyRenderEnabled || forceExecution) &&
      this.isExecuting &&
      !this.engineCommandManager.isReconnectPending
    ) {
      // Stop the old run now, but let it unwind before parsing the latest edit.
      // Replaying a queued AST here would execute the superseded document.
      this.executeIsStale = null
      this.cancelAllExecutions()
      this.engineCommandManager.executionIsStale = true
      this.engineCommandManager.rejectAllModelingCommands(
        EXECUTE_AST_INTERRUPT_ERROR_MESSAGE
      )
    }
    // Capture ownership before the delay, not when the callback starts.
    this.deferredExecution({
      ...request,
      forceExecution,
      requestedOwnershipVersion: this.editorOwnershipVersion,
      requestedPath: this.path,
      requestedProjectPath: this.systemDeps.projectPath.peek(),
    })
  }

  private deferredExecution = deferredCallback(
    (request: DeferredEditorExecution) => this.runEditorExecution(request),
    1000
  )

  private async runEditorExecution(request: DeferredEditorExecution) {
    const {
      newCode,
      shouldResetCamera,
      requestedUserDocumentVersion,
      forceExecution = false,
      executionOptions = {},
    } = request
    if (this.isExecuting || this.executeIsStale) {
      await this.waitForExecutionQueueToIdle()
    }
    const isCurrent = () =>
      this.ownsEditorExecution(request) &&
      requestedUserDocumentVersion === this._userDocumentVersion &&
      this.code === newCode
    if (!isCurrent()) return
    if (!forceExecution && !this._automaticallyRenderEnabled) {
      this.pendingOnlineExecution.value = undefined
      return
    }
    if (!navigator.onLine) {
      if (await this.restoreCachedFileScene(() => undefined)) return
      if (isCurrent()) this.pendingOnlineExecution.value = request
      return
    }

    // If we're in sketchSolveMode, update Rust state with the latest AST
    // This handles the case where the user directly edits in the CodeMirror editor
    // these are short term hacks while in rapid development for sketch revamp
    // should be clean up.
    try {
      if (this.modelingState?.matches('sketchSolveMode')) {
        const isCurrentDirectEditorExecution = isCurrent

        /*
         * Direct CodeMirror edits are already present in the editor before this
         * async work starts. `newCode` is the snapshot we executed, not an
         * authoritative edit we can replay later. If the user keeps typing while
         * executeCode or hackSetProgram awaits, the finished result belongs to an
         * older document and must not update scene checkpoints or be forwarded to
         * updateSketchOutcome. That event is also used by sketch tools, where
         * sourceDelta is real generated KCL; letting this stale editor snapshot
         * take that path is what overwrote freshly typed sketch lines.
         */
        await this.executeCode(newCode, executionOptions)
        // Incomplete syntax does not prove that the running sketch was deleted.
        if (!isCurrentDirectEditorExecution() || this.hasParseErrors()) return

        const setProgramOutcome = await this.rustContext.hackSetProgram(
          this.ast,
          jsAppSettings(this.systemDeps.settings)
        )
        if (!isCurrentDirectEditorExecution()) return

        if (
          setProgramOutcome.type === 'ExecFailure' &&
          !this.hasParseErrors()
        ) {
          // Removing a sketch can leave references that fail execution. The
          // parsed source still proves which named sketches were removed.
          const sketchNames: string[] = []
          traverse(this.ast, {
            enter: (node) => {
              if (
                node.type === 'VariableDeclaration' &&
                isSketchBlock(node.declaration.init)
              )
                sketchNames.push(node.declaration.id.name)
            },
          })
          this.sendModelingEvent({
            type: 'sketch source changed',
            data: { sketchNames },
          })
        }
        if (setProgramOutcome.type === 'Success') {
          // Convert SceneGraph to SceneGraphDelta and send to sketch solve machine
          // Always invalidate IDs for direct edits since we don't know what the user changed
          const sceneGraphDelta: SceneGraphDelta = {
            new_graph: setProgramOutcome.sceneGraph,
            new_objects: [],
            invalidates_ids: true,
            exec_outcome: setProgramOutcome.execOutcome,
          }

          const kclSource: SourceDelta = {
            text: newCode,
          }

          const directEditCheckpointId = setProgramOutcome.checkpointId ?? null
          if (
            directEditCheckpointId != null &&
            this.pendingDirectSketchHistoryEntries.length
          ) {
            for (const pendingEntry of this.pendingDirectSketchHistoryEntries) {
              this.directSketchHistoryCheckpointsByEntryId.set(
                pendingEntry.entryId,
                {
                  undoCheckpointId: pendingEntry.undoCheckpointId,
                  redoCheckpointId: directEditCheckpointId,
                }
              )
            }
            this.pruneDirectSketchHistoryCheckpoints()
          }
          this.pendingDirectSketchHistoryEntries = []

          this.lastCommittedCode = newCode
          this.lastCommittedAdditionalSpec =
            directEditCheckpointId != null
              ? {
                  sketchCheckpointId: directEditCheckpointId,
                }
              : undefined
          this.lastCommittedSketchCheckpointId = directEditCheckpointId

          // Send event to sketch solve machine via modeling machine
          this.sendModelingEvent({
            type: 'update sketch outcome',
            data: {
              sourceDelta: kclSource,
              sceneGraphDelta,
              updateEditor: false,
              writeToDisk: false,
              addToHistory: false,
              checkpointId: directEditCheckpointId,
            },
          })
        }
      } else {
        await this.executeCode(newCode, {
          ...executionOptions,
          ...(shouldResetCamera && {
            frameScene: async () => {
              if (!isCurrent()) return
              await resetCameraAfterExecution({
                sceneInfra: this.sceneInfra,
                settingsActor: this.systemDeps.settings,
              })
            },
          }),
        })
      }
    } catch (error) {
      console.error('Error when updating Rust state after user edit:', error)
    }
  }

  scheduleCurrentCodeExecution(
    shouldResetCamera: boolean,
    executionOptions: Pick<ExecuteArgs, 'updateThumbnail'> = {}
  ) {
    this.scheduleEditorExecution({
      newCode: this.code,
      shouldResetCamera,
      requestedUserDocumentVersion: this._userDocumentVersion,
      forceExecution: true,
      executionOptions,
    })
  }

  private ownsEditorExecution(request: DeferredEditorExecution) {
    return (
      !this.closed &&
      this.editorOwnershipVersion === request.requestedOwnershipVersion &&
      this.path === request.requestedPath &&
      this.systemDeps.projectPath.peek() === request.requestedProjectPath
    )
  }

  get hasPendingOnlineExecution() {
    if (this.viewHost?.hasPendingOnlineExecution?.()) return true
    const pending = this.pendingOnlineExecution.value
    return !!pending && this.ownsEditorExecution(pending)
  }

  queueCurrentCodeForOnlineExecution() {
    if (this.closed) return
    if (this.viewHost) {
      void this.viewHost.requestRender().catch(reportRejection)
      return
    }
    this.pendingOnlineExecution.value = {
      newCode: this.code,
      shouldResetCamera: false,
      requestedUserDocumentVersion: this._userDocumentVersion,
      requestedOwnershipVersion: this.editorOwnershipVersion,
      requestedPath: this.path,
      requestedProjectPath: this.systemDeps.projectPath.peek(),
      forceExecution: true,
    }
    if (navigator.onLine) this.resumePendingOnlineExecution()
  }

  resumePendingOnlineExecution() {
    const pending = this.pendingOnlineExecution.peek()
    if (!pending) return
    if (
      !this.ownsEditorExecution(pending) ||
      (!pending.forceExecution &&
        (!this._automaticallyRenderEnabled ||
          !this._hasEditsSinceLastExecution.peek()))
    ) {
      this.pendingOnlineExecution.value = undefined
      return
    }
    // Resume the requested render with the latest source, including edits that
    // landed after the last debounce or an explicit offline render request.
    this.scheduleEditorExecution({
      ...pending,
      newCode: this.code,
      requestedUserDocumentVersion: this._userDocumentVersion,
    })
  }

  /**
   * Finish the latest direct editor execution before a workflow consumes the
   * current AST or Rust scene graph.
   */
  async flushPendingEditorExecution(): Promise<void> {
    await this.systemDeps.modelingReady?.()
    while (true) {
      const userDocumentVersion = this._userDocumentVersion
      await this.deferredExecution.flush()
      await this.waitForExecutionQueueToIdle()

      if (userDocumentVersion === this._userDocumentVersion) {
        return
      }
    }
  }

  /** Refresh storage before adding geometry, never during pointer-move edits. */
  async refreshFileBeforeSketchInsertion(
    refreshStorage?: (isCurrent: () => boolean) => Promise<void>
  ): Promise<void> {
    const path = this.path
    const generation = this.fileSelectionGeneration
    const isCurrent = () =>
      !this.closed &&
      this.path === path &&
      this.fileSelectionGeneration === generation
    if (!path) return
    const availability = this.storage?.writeAvailability.peek()
    if (availability && !availability.writable)
      return Promise.reject(new Error(availability.reason))
    if (
      this.hasUnsavedLocalChanges() ||
      this.timeoutWriter !== undefined ||
      this.fileSaveQueue.has(path) ||
      this.inFlightFileWrites.has(path) ||
      this.fileSwitchSaves.has(path)
    ) {
      // Keep drawing on the live buffer. Reading our previous saved snapshot
      // here would either block behind its write or replace newer geometry.
      // Persistence still checks for external edits before writing; cloud
      // revision conflicts adopt the cloud snapshot and invalidate queued saves.
      // Leave the editor's save debounce running, including across line clicks.
      return
    }
    const version = this._documentVersion
    await refreshStorage?.(
      () =>
        isCurrent() &&
        !this.hasUnsavedLocalChanges() &&
        !this.fileSaveQueue.has(path)
    )
    const contents = normalizeLineEndings(await this.textFileIO.read(path))
    if (!isCurrent())
      return Promise.reject(
        new Error('The active file changed before sketch insertion.')
      )
    if (!isCodeTheSame(contents, this.code)) {
      if (version !== this._documentVersion || this.hasUnsavedLocalChanges())
        return Promise.reject(
          new Error(
            'The editor changed while checking for newer file contents. Try adding the geometry again.'
          )
        )
      this.updateCodeEditor(contents, {
        shouldExecute: false,
        shouldSyncRust: false,
        shouldWriteToDisk: false,
        shouldClearHistory: true,
      })
      this.markFileCodeAsSynced(contents)
      this.sketchSourceNeedsRefresh = true
    }
    // Unchanged storage must leave the running sketch and its object IDs alone.
    // A watcher can load external text without synchronizing the Rust sketch.
    if (!this.sketchSourceNeedsRefresh) return
    this.sendModelingEvent({
      type: 'Set selection',
      data: { selection: {}, selectionType: 'singleCodeCursor' },
    })
    this.scheduleCurrentCodeExecution(false)
    await this.flushPendingEditorExecution()
    if (!isCurrent() || this.hasParseErrors())
      return Promise.reject(
        new Error('Cannot add sketch geometry until the current file is ready.')
      )
  }

  /**
   * `EditorView.setState` bypasses the usual editor update effects. After
   * restoring a captured state for Zookeeper history, manually resync the
   * manager state, Rust file contents, and deferred
   * execution that ordinary editor writes would have triggered.
   */
  private refreshRestoredEditorStateAfterFileSwitch(
    code: string,
    options: FromFileOptions = { shouldSyncRustOnOpen: true }
  ) {
    this._code.value = code
    this._hasEditsSinceLastExecution.value = !isCodeTheSame(
      code,
      this.lastExecutedCode
    )
    if (!options.shouldSyncRustOnOpen) {
      return
    }
    this.syncCurrentFileToRust(code).catch(reportRejection)

    if (
      !this.engineCommandManager.connection?.connected &&
      !this.engineCommandManager.localSceneDisconnected.peek()
    ) {
      return
    }

    this.scheduleEditorExecution({
      newCode: code,
      shouldResetCamera: true,
      requestedUserDocumentVersion: this._userDocumentVersion,
    })
  }

  private writeToFileListener = EditorView.updateListener.of((update) => {
    const hasWriteToFileEffect = update.transactions.some((tr) =>
      tr.effects.some((e) => e.is(requestWriteToFile) && e.value)
    )
    const isProgrammaticWrite = update.transactions.some((tr) =>
      Boolean(tr.annotation(updateOutsideEditorEvent.type))
    )
    const notIgnoredUpdate =
      update.docChanged &&
      update.transactions.some((tr) => {
        const ignoredEvents = [
          tr.annotation(updateOutsideEditorEvent.type),
          tr.annotation(hotkeyRegisteredAnnotation),
        ]

        return !ignoredEvents.some((v) => Boolean(v))
      })

    const shouldWriteToFile = hasWriteToFileEffect || notIgnoredUpdate

    if (shouldWriteToFile) {
      // We don't want to block on writing to file
      void this.writeToFile(update.state.doc.toString(), undefined, {
        suppressConflictToast: isProgrammaticWrite,
      })
    }
  })

  /**
   * Adds history bookkeeping for direct text edits made while sketch solve mode
   * is active.
   *
   * This is separate from `executeKclEffect`: execution decides when a document
   * change should run, while this extension gives a direct editor transaction a
   * stable history identity so undo/redo can restore the matching Rust sketch
   * checkpoint for that edit.
   */
  private sketchModeDirectEditHistoryExtension = (() => {
    const markDirectSketchEdits = EditorState.transactionExtender.of((tr) => {
      if (!this.modelingState?.matches('sketchSolveMode')) {
        return null
      }
      if (!tr.docChanged) {
        return null
      }
      if (tr.annotation(updateOutsideEditorEvent.type)) {
        return null
      }
      if (tr.annotation(hotkeyRegisteredAnnotation)) {
        return null
      }
      if (
        tr.effects.some((e) => e.is(requestSkipExecution) && e.value) ||
        tr.effects.some((e) => e.is(syntheticHistoryCommitEffect)) ||
        tr.effects.some((e) => e.is(sketchCheckpointHistoryEffect))
      ) {
        return null
      }

      const entryId = ++this.nextDirectSketchHistoryEntryId
      this.pendingDirectSketchHistoryEntries = [
        {
          entryId,
          undoCheckpointId: this.lastCommittedSketchCheckpointId,
        },
      ]

      return {
        effects: [directSketchHistoryMarkerEffect.of({ entryId })],
      }
    })

    const applyDirectSketchHistory = EditorView.updateListener.of((vu) => {
      for (const tr of vu.transactions) {
        if (!tr.isUserEvent('undo') && !tr.isUserEvent('redo')) continue

        const directHistoryEffects = tr.effects.filter((effect) =>
          effect.is(directSketchHistoryMarkerEffect)
        )
        if (!directHistoryEffects.length) continue

        const lastMappedMarker = [...directHistoryEffects]
          .reverse()
          .find((effect) =>
            this.directSketchHistoryCheckpointsByEntryId.has(
              effect.value.entryId
            )
          )
        if (!lastMappedMarker) continue

        const checkpointPair = this.directSketchHistoryCheckpointsByEntryId.get(
          lastMappedMarker.value.entryId
        )
        if (!checkpointPair) continue

        const checkpointId = tr.isUserEvent('undo')
          ? checkpointPair.undoCheckpointId
          : checkpointPair.redoCheckpointId

        void this.restoreSketchCheckpointForHistory(checkpointId)
      }
    })

    const undoableDirectSketchHistory = invertedEffects.of((tr) => {
      const found: StateEffect<unknown>[] = []
      for (const effect of tr.effects) {
        if (!effect.is(directSketchHistoryMarkerEffect)) continue
        found.push(directSketchHistoryMarkerEffect.of(effect.value))
      }
      return found
    })

    return [
      markDirectSketchEdits,
      applyDirectSketchHistory,
      undoableDirectSketchHistory,
    ]
  })()

  private syntheticHistoryCommitExtension = (() => {
    const applySyntheticHistoryCommit = EditorView.updateListener.of((vu) => {
      for (const tr of vu.transactions) {
        for (const effect of tr.effects) {
          if (!effect.is(syntheticHistoryCommitEffect)) continue
          const isHistoryReplay =
            tr.isUserEvent('undo') || tr.isUserEvent('redo')
          const isSketchSolveMode =
            this.modelingState?.matches('sketchSolveMode')
          const isNonSketchHistoryReplay = isHistoryReplay && !isSketchSolveMode
          const checkpointId =
            effect.value.redoAdditionalSpec?.sketchCheckpointId ??
            effect.value.redoCheckpointId
          const replayAdditionalSpec =
            isHistoryReplay && checkpointId != null
              ? {
                  annotations: effect.value.redoAdditionalSpec?.annotations,
                  sketchCheckpointId: checkpointId,
                }
              : effect.value.redoAdditionalSpec
          const docAlreadyMatchesReplay =
            vu.state.doc.toString() === effect.value.redoCode
          if (!docAlreadyMatchesReplay) {
            this.updateCodeEditor(
              effect.value.redoCode,
              {
                shouldAddToHistory: false,
                shouldClearHistory: false,
                shouldExecute: isNonSketchHistoryReplay
                  ? true
                  : effect.value.options.shouldExecute,
                shouldResetCamera: effect.value.options.shouldResetCamera,
                shouldWriteToDisk: effect.value.options.shouldWriteToDisk,
              },
              replayAdditionalSpec
            )
          } else if (isNonSketchHistoryReplay) {
            this.scheduleEditorExecution({
              newCode: effect.value.redoCode,
              shouldResetCamera: effect.value.options.shouldResetCamera,
              requestedUserDocumentVersion: this._userDocumentVersion,
            })
          }

          if (isHistoryReplay && isSketchSolveMode) {
            void this.restoreSketchCheckpointForHistory(checkpointId)
          }
        }
      }
    })

    const undoableSyntheticHistoryCommit = invertedEffects.of((tr) => {
      const found: StateEffect<unknown>[] = []
      for (const effect of tr.effects) {
        if (!effect.is(syntheticHistoryCommitEffect)) continue

        found.push(
          syntheticHistoryCommitEffect.of({
            undoCode: effect.value.redoCode,
            redoCode: effect.value.undoCode,
            undoCheckpointId: effect.value.redoCheckpointId,
            redoCheckpointId: effect.value.undoCheckpointId,
            options: effect.value.options,
            undoAdditionalSpec: effect.value.redoAdditionalSpec,
            redoAdditionalSpec: effect.value.undoAdditionalSpec,
          })
        )
      }
      return found
    })

    return [applySyntheticHistoryCommit, undoableSyntheticHistoryCommit]
  })()

  private sketchCheckpointHistoryExtension = (() => {
    const applySketchCheckpointHistory = EditorView.updateListener.of((vu) => {
      for (const tr of vu.transactions) {
        if (!tr.isUserEvent('undo') && !tr.isUserEvent('redo')) continue

        for (const effect of tr.effects) {
          if (!effect.is(sketchCheckpointHistoryEffect)) continue
          void this.restoreSketchCheckpointForHistory(
            effect.value.redoCheckpointId
          )
        }
      }
    })

    const undoableSketchCheckpointHistory = invertedEffects.of((tr) => {
      const found: StateEffect<unknown>[] = []
      for (const effect of tr.effects) {
        if (!effect.is(sketchCheckpointHistoryEffect)) continue
        found.push(
          sketchCheckpointHistoryEffect.of({
            undoCheckpointId: effect.value.redoCheckpointId,
            redoCheckpointId: effect.value.undoCheckpointId,
          })
        )
      }
      return found
    })

    return [applySketchCheckpointHistory, undoableSketchCheckpointHistory]
  })()

  private createEditorExtensions() {
    const shouldAutomaticallyRender = this.viewHost
      ? true
      : this.getAutomaticallyRenderSetting()
    this._automaticallyRenderEnabled = shouldAutomaticallyRender

    return [
      baseEditorExtensions(),
      this.storageReadOnlyCompartment.of([]),
      EditorState.transactionFilter.of((transaction) => {
        const loadingContents =
          transaction.annotation(updateOutsideEditorEvent.type) &&
          transaction.effects.some(
            (effect) => effect.is(requestWriteToFile) && !effect.value
          )
        return transaction.docChanged &&
          this.storage?.writeAvailability.peek().writable === false &&
          !loadingContents
          ? []
          : transaction
      }),
      this.systemDeps.keymap
        ? Prec.highest(
            EditorView.domEventHandlers({
              focus: () => {
                this.systemDeps.keymap?.removeScope(
                  CODE_EDITOR_NOT_FOCUSED_KEYMAP_SCOPE
                )
                this.systemDeps.keymap?.applyScope(
                  CODE_EDITOR_FOCUSED_KEYMAP_SCOPE
                )
              },
              blur: () => {
                this.systemDeps.keymap?.removeScope(
                  CODE_EDITOR_FOCUSED_KEYMAP_SCOPE
                )
                this.systemDeps.keymap?.applyScope(
                  CODE_EDITOR_NOT_FOCUSED_KEYMAP_SCOPE
                )
              },
              keydown: (event) =>
                this.systemDeps.keymap?.handleKeyDown(event, {
                  source: 'codeMirror',
                }) ?? false,
            })
          )
        : [],
      keymapCompartment.of(keymap.of(this.getCodemirrorHotkeys())),
      this.highlightEngineEntitiesEffect,
      this.undoListenerEffect,
      this.syncCodeSignalToDoc,
      executionCompartment.of(
        this.getExecutionExtension(shouldAutomaticallyRender)
      ),
      this.viewHost ? [] : this.writeToFileListener,
      this.sketchModeDirectEditHistoryExtension,
      this.syntheticHistoryCommitExtension,
      this.sketchCheckpointHistoryExtension,
      this.clearSelectionsOnEmptyDoc,
    ]
  }
  private createEditorView(initialCode = '') {
    return new EditorView({
      state: EditorState.create({
        doc: initialCode,
        extensions: this.createEditorExtensions(),
      }),
    })
  }

  /**
   * Upgrade a File to an Editor, reading its contents for the initial editor state.
   * TODO: Remove providedEditor once the app can handle an undefined currently-executing editor.
   */
  static async fromFile(
    file: File,
    systemDeps: ProjectSystemDeps,
    providedEditor?: KclManager,
    providedCode?: string,
    options: FromFileOptions = { shouldSyncRustOnOpen: true }
  ) {
    if (
      options.backgroundSave &&
      providedEditor &&
      providedEditor.path !== file.path
    )
      providedEditor.saveOutgoingFile()
    const pendingBeforeRead = providedEditor?.fileSwitchSaves.get(file.path)
    const diskCode = normalizeLineEndings(providedCode ?? (await file.read()))
    options.assertCurrent?.()
    const pendingSave =
      providedEditor?.fileSwitchSaves.get(file.path) ?? pendingBeforeRead
    const initialCode = pendingSave?.newCode ?? diskCode

    if (!providedEditor) {
      const editor = new KclManager(file.path, initialCode, systemDeps, file.id)
      if (!isCodeTheSame(initialCode, diskCode)) {
        editor.markFileCodeAsSynced(diskCode)
      }
      editor.watch()
      return editor
    }

    // A disposed legacy editor may be reused for the next file.
    providedEditor.closed = false
    // TODO: remove all this once the app can handle an undefined currently-executing editor
    if (!options.backgroundSave)
      await providedEditor.flushWriteToFile({ suppressConflictToast: true })
    providedEditor.editorStatesByPath.set(
      providedEditor.path,
      providedEditor.editorView.state
    )
    providedEditor.clearNamedViews()
    providedEditor.localSketchSource = undefined
    providedEditor.restoredViewport = undefined
    providedEditor.fileSceneCapture = undefined
    providedEditor.executeIsStale = null
    // A reused editor must stop accepting results from its previous file, even
    // if the user returns to that path before an old execution finishes.
    providedEditor.executionGeneration += 1
    providedEditor.fileSelectionGeneration += 1
    providedEditor.endLiveOperationUpdates()
    providedEditor.isExecuting = false
    providedEditor.editorOwnershipVersion += 1
    providedEditor.cancelThumbnailCapture?.()
    providedEditor.cancelThumbnailCapture = undefined
    providedEditor.path = file.path
    providedEditor.id = file.id
    providedEditor.codeSignal.value = initialCode
    const savedEditorState = providedEditor.editorStatesByPath.get(file.path)
    const canRestoreEditorState =
      savedEditorState !== undefined &&
      savedEditorState.doc.toString() === initialCode
    providedEditor.restoredEditorHistoryOnLastFileSwitch = canRestoreEditorState

    if (savedEditorState && canRestoreEditorState) {
      providedEditor.editorView.setState(savedEditorState)
      providedEditor.updateHistoryDepth(savedEditorState)
      providedEditor.refreshRestoredEditorStateAfterFileSwitch(
        initialCode,
        options
      )
    } else {
      providedEditor.editorStatesByPath.delete(file.path)
      providedEditor.updateCodeEditor(initialCode, {
        shouldExecute:
          options.shouldSyncRustOnOpen &&
          providedEditor.engineCommandManager.connection?.connected,
        shouldSyncRust: options.shouldSyncRustOnOpen,
        shouldClearHistory: true,
        shouldResetCamera: true,
        // We explicitly do not write to the file here since we are loading from
        // the file system and not the editor.
        shouldWriteToDisk: false,
      })
    }
    providedEditor.diagnostics = []
    providedEditor.errors = []
    providedEditor.logs = []
    providedEditor.markFileCodeAsSynced(pendingSave?.baseline ?? diskCode)
    providedEditor.watchNamedViewInvalidation()
    providedEditor.startWatchingSettings()
    providedEditor.refreshEditorSettings()
    providedEditor.watch()
    return providedEditor
  }

  constructor(
    path: string,
    initialCode: string,
    systemDeps: ProjectSystemDeps,
    fileId = 0,
    private readonly viewHost?: KclManagerViewHost
  ) {
    super(path, systemDeps.textFileIO, fileId)
    // Remove obsolete persisted drafts, including files not opened this session.
    if (typeof window !== 'undefined') {
      for (let index = localStorage.length - 1; index >= 0; index--) {
        const key = localStorage.key(index)
        if (key?.startsWith('kclRecovery:')) localStorage.removeItem(key)
      }
    }
    // Register our additional, KclManager-specific watch event handler
    this.onWatchEvent.push(this.#onWatchEvent)
    this.systemDeps = systemDeps
    const getSettings = () =>
      getSettingsFromActorContext(this.systemDeps.settings)
    this.engineCommandManager = this.systemDeps.engineCommandManager
    this.rustContext = this.systemDeps.rustContext
    this.sceneInfra =
      viewHost?.sceneInfra ??
      new SceneInfra(
        this.engineCommandManager,
        systemDeps.wasmInstancePromise,
        getSettings
      )
    this.sceneEntitiesManager = new SceneEntities(
      this.engineCommandManager,
      this.sceneInfra,
      this,
      this.rustContext,
      this.systemDeps.commandBar,
      getSettings
    )

    this._globalHistoryView = new HistoryView([
      fsHistoryExtension(),
      zookeeperHistoryExtension(),
    ])
    this._editorView = viewHost
      ? viewHost.document.createView(
          this.createEditorExtensions(),
          (effect) =>
            effect.is(sketchCheckpointHistoryEffect) ||
            effect.is(syntheticHistoryCommitEffect) ||
            effect.is(directSketchHistoryMarkerEffect),
          (effect, transaction) => {
            if (effect.is(syntheticHistoryCommitEffect))
              return {
                before: effect.value.undoCode,
                after: effect.value.redoCode,
              }
            if (effect.is(sketchCheckpointHistoryEffect))
              return {
                before: this.lastCommittedCode,
                after: transaction.state.doc.toString(),
              }
            return undefined
          }
        )
      : this.createEditorView(initialCode)
    // TODO: Delete this._code, only derive from the editorView's doc
    this._code.value = initialCode
    this.markFileCodeAsSynced(initialCode)
    if (viewHost) this.lastCommittedCode = initialCode
    if (!viewHost)
      this._globalHistoryView.registerLocalHistoryTarget(this._editorView)
    this.disposeGlobalHistorySubscription =
      this._globalHistoryView.subscribeToHistoryChanges(() => {
        this.updateHistoryDepth()
      })

    this.watchNamedViewInvalidation()
    this.startWatchingSettings()

    this.systemDeps.wasmInstancePromise
      .then(async (wasmInstance) => {
        if (this.closed) return
        this._kclVersion = getKclVersion(wasmInstance)
        if (typeof wasmInstance === 'string') {
          this.wasmInitFailed = true
        } else {
          this.reconfigureHistoryLimit(getSketchCheckpointLimit(wasmInstance))
          await this.safeParse(this.code, wasmInstance).then((ast) => {
            if (ast) {
              this.ast = ast
              // on setup, set _lastAst so it's populated.
              this._lastAst = ast
            }
          })
        }
      })
      .catch((e) => {
        this._wasmInitFailed.value = true
        reportRejection(e)
      })
  }

  /** Clean up listeners, watchers, etc */
  public close() {
    if (this.closed) return
    this.closed = true
    this.pendingOnlineExecution.value = undefined
    this.editorOwnershipVersion += 1
    this.cancelThumbnailCapture?.()
    this.cancelThumbnailCapture = undefined
    this.notifyExecutionCompletion('cleanup')
    this.clearNamedViews()
    this.stopNamedViewInvalidation?.()
    this.stopNamedViewInvalidation = undefined
    this.fileSelectionGeneration += 1
    this.executionGeneration += 1
    clearTimeout(this.timeoutWriter)
    clearTimeout(this.timeoutRewatch)
    this.sceneSettingsActive.value = false
    this.disposeSettings?.()
    this.disposeSettings = undefined
    this.disposeGlobalHistorySubscription?.()
    this.unwatch()
    if (this.viewHost) {
      this.viewHost.document.suspend()
      this._globalHistoryView.destroy()
    }
  }

  private cloudSnapshotGeneration = 0
  readonly saveState = signal<'saved' | 'saving' | 'failed'>('saved')

  private markFileCodeAsSynced(code: string) {
    this._lastKnownFileCode.value = normalizeLineEndings(code)
    this.saveState.value =
      this.hasUnsavedLocalChanges() && this.fileSaveQueue.hasEdits(this.path)
        ? 'saving'
        : 'saved'
  }

  /** Discard buffers and saves based on a storage snapshot that has been superseded. */
  adoptStorageSnapshot(root: string, contents: string | undefined) {
    if (
      this.hasUnsavedLocalChanges() &&
      !isCodeTheSame(this.code, contents ?? '')
    ) {
      toast.error(
        'This project changed in the cloud. The latest cloud version replaced your unsaved edits.',
        { id: 'cloud-project-conflict' }
      )
    }
    this.cancelScheduledFileSave()
    this._documentVersion += 1
    this.cloudSnapshotGeneration += 1
    const belongs = (path: string) =>
      path.startsWith(`${root}/`) || path.startsWith(`${root}\\`)
    for (const path of this.editorStatesByPath.keys())
      if (belongs(path)) this.editorStatesByPath.delete(path)
    for (const path of this.fileSwitchSaves.keys())
      if (belongs(path)) this.fileSwitchSaves.delete(path)
    this.updateCodeEditor(contents ?? '', {
      shouldWriteToDisk: false,
      shouldExecute: false,
      shouldSyncRust: false,
      shouldClearHistory: true,
    })
    this.markFileCodeAsSynced(contents ?? '')
    this.watch()
  }

  hasUnsavedLocalChanges() {
    return !isCodeTheSame(this.code, this._lastKnownFileCode.value)
  }

  clearAst() {
    this._kclProgramVersion.value = null
    this.ast = {
      type: 'Program',
      body: [],
      shebang: null,
      start: 0,
      end: 0,
      moduleId: 0,
      nonCodeMeta: {
        nonCodeNodes: {},
        startNodes: [],
      },
      innerAttrs: [],
      outerAttrs: [],
      preComments: [],
      commentStart: 0,
    }
  }

  /**
   * Dispatches a CodeMirror state effect to update the AST
   * stored on the current EditorView.
   *
   * TODO: not used yet. Wire up the system to look to this version of the AST
   * when we consolidate all editor state within CodeMirror.
   */
  private dispatchUpdateAst(newAst: Node<Program>) {
    // Push the artifact graph into the editor state so annotations/decorations update
    this.editorView.dispatch({
      effects: [setAstEffect.of(newAst)],
      annotations: [
        updateAstAnnotation.of(true),
        Transaction.addToHistory.of(false),
      ],
    })
  }

  private async updateArtifactGraph(
    execStateArtifactGraph: ExecState['artifactGraph']
  ) {
    this.setArtifactGraphState(execStateArtifactGraph)
    const publicationVersion = this.artifactGraphPublicationVersion
    const ownershipVersion = this.editorOwnershipVersion
    const path = this.path
    const projectPath = this.systemDeps.projectPath.peek()
    const connection = this.engineCommandManager.connection
    const isCurrent = () =>
      !this.closed &&
      this.editorOwnershipVersion === ownershipVersion &&
      this.path === path &&
      this.systemDeps.projectPath.peek() === projectPath &&
      this.engineCommandManager.connection === connection &&
      this.artifactGraphPublicationVersion === publicationVersion &&
      this.artifactGraph === execStateArtifactGraph
    const eventType = this.artifactGraph.size
      ? 'Artifact graph populated'
      : 'Artifact graph emptied'

    // Keep the existing event delay, but never publish for an expired owner
    // or a graph replaced while its notification was pending.
    deferredCallback((_a?: null) => {
      if (!isCurrent()) return
      this.engineCommandManager.modelingSend({ type: eventType })
    }, 200)(null)
    deferredCallback((_a?: null) => {
      if (isCurrent() && this.defaultPlanes) {
        this.engineCommandManager.modelingSend({
          type: 'Artifact graph initialized',
        })
      }
    }, 200)(null)
  }

  private setArtifactGraphState(
    execStateArtifactGraph: ExecState['artifactGraph']
  ) {
    this.artifactGraphPublicationVersion += 1
    this.artifactGraph = execStateArtifactGraph
    this.artifactIndex = buildArtifactIndex(execStateArtifactGraph)

    // Push the artifact graph into the editor state so annotations/decorations update
    const editorView = this.editorView
    if (editorView) {
      editorView.dispatch({
        effects: [setArtifactGraphEffect.of(this.artifactGraph)],
        annotations: [
          artifactAnnotationsEvent,
          Transaction.addToHistory.of(false),
        ],
      })
    }
  }

  async safeParse(
    code: string,
    wasmInstance: Promise<ModuleType> | ModuleType = this.wasmInstancePromise,
    executionSource = false
  ): Promise<Node<Program> | null> {
    const version = this._userDocumentVersion
    const path = this.path
    const result = executionSource
      ? await this.rustContext.parseForExecution(
          code,
          jsAppSettings(this.systemDeps.settings),
          path
        )
      : parse(code, await wasmInstance)
    if (
      this.closed ||
      this.path !== path ||
      this._userDocumentVersion !== version
    )
      return null
    this.setSketchSolveDiagnostics([])
    this.diagnostics = []
    this._astParseFailed = false

    if (err(result)) {
      this._kclProgramVersion.value = null
      const kclError: KCLError = result as KCLError
      this.diagnostics = kclErrorsToDiagnostics([kclError], code)
      this._astParseFailed = true

      return null
    }

    // GOTCHA:
    // When we safeParse this is tied to execution because they clicked a new file to load
    // Clear all previous errors and logs because they are old since they executed a new file
    // If we decouple safeParse from execution we need to move this application logic.
    this.errors = []
    this.logs = []
    this._kclProgramVersion.value = resultIsOk(result)
      ? result.kclVersion
      : null

    this.addDiagnostics(compilationIssuesToDiagnostics(result.errors, code))
    this.addDiagnostics(compilationIssuesToDiagnostics(result.warnings, code))
    if (result.errors.length > 0) {
      this._astParseFailed = true

      return null
    }

    return result.program
  }

  // This NEVER updates the code, if you want to update the code DO NOT add to
  // this function, too many other things that don't want it exist. For that,
  // use updateModelingState().
  async executeAst(args: ExecuteArgs = {}): Promise<void> {
    if (
      !args.connectionSetup &&
      this.engineCommandManager.localSceneDisconnected.peek()
    ) {
      const path = this.path
      const version = this._userDocumentVersion
      if (
        !(await this.ensureEngineModel(true)) ||
        this.closed ||
        this.path !== path ||
        this._userDocumentVersion !== version
      )
        return
    }
    if (!this.engineCommandManager.started) {
      console.warn('`executeAst` called before engine connection started')
      return
    }
    if (this.engineCommandManager.isReconnectPending) {
      // Keep latest requested execution for after reconnection.
      this.executeIsStale = args
      return
    }
    if (this.isExecuting) {
      this.executeIsStale = args

      // The previous executeAst will be rejected and cleaned up. The execution will be marked as stale.
      // A new executeAst will start.
      this.engineCommandManager.rejectAllModelingCommands(
        EXECUTE_AST_INTERRUPT_ERROR_MESSAGE
      )
      // Exit early if we are already executing.
      return
    }

    this.localSketchSource = undefined
    this.restoredViewport = undefined
    this.fileSceneCapture = undefined
    const finishExecution = this.engineCommandManager.trackExecution()
    const generation = ++this.executionGeneration
    const currentExecutionId = args.executionId ?? generation
    const pathThatExecuted = this.path
    const isCurrent = () =>
      !this.closed &&
      this.executionGeneration === generation &&
      this.path === pathThatExecuted
    const connection = this.engineCommandManager.connection
    const path = this.path
    let completion: ExecutionCompletionStatus = 'cleanup'
    let completedExecution: KclExecutionDoneDetail | undefined
    this.scenePreferencesChangedDuringExecution = false

    try {
      const ast = args.ast || this.ast
      markOnce('code/startExecuteAst')

      this._cancelTokens.set(currentExecutionId, false)

      this.isExecuting = true
      this.errors = []
      this.logs = []
      this.setSketchSolveDiagnostics([])
      this.beginLiveOperationUpdates(currentExecutionId)
      this.captureProjectThumbnail = undefined

      const codeThatExecuted = this.code
      const cacheKey =
        !this.viewHost && this.engineCommandManager.geometryOnly
          ? await fingerprintFileScene(this).catch(() => undefined)
          : undefined
      if (!isCurrent() || this.code !== codeThatExecuted) return
      const { logs, errors, execState, isInterrupted } = await executeAst({
        ast,
        path: this.path,
        rustContext: this.rustContext,
        callbacks: this.createExecutionCallbacks(currentExecutionId),
      })

      if (!isCurrent()) return

      const livePathsToWatch = Object.values(execState.filenames)
        .filter((file) => {
          return file?.type === 'Local'
        })
        .map((file) => {
          return file.value
        })
      this.livePathsToWatch.value = livePathsToWatch

      // Program was not interrupted, setup the scene
      // Do not send send scene commands if the program was interrupted, go to clean up
      if (!isInterrupted) {
        const diagnostics = await lintAst({
          ast,
          sourceCode: codeThatExecuted,
          instance: await this.systemDeps.wasmInstancePromise,
          legacyAngleRefactorMetadata: execState.legacyAngleRefactorMetadata,
          edgeRefactorMetadata: execState.edgeRefactorMetadata,
          directTagFilletMetadata: execState.directTagFilletMetadata,
          artifactGraph: execState.artifactGraph,
        })
        if (!isCurrent()) return
        this.addDiagnostics(diagnostics)
        const wasmInstance = await this.systemDeps.wasmInstancePromise
        if (!isCurrent()) return
        if (this.sceneEntitiesManager) {
          setSelectionFilterToDefault({
            engineCommandManager: this.engineCommandManager,
            kclManager: this,
            sceneEntitiesManager: this.sceneEntitiesManager,
            wasmInstance,
          })
        }
      }

      // Check the cancellation token for this execution before applying side effects
      if (this._cancelTokens.get(currentExecutionId)) {
        this.endLiveOperationUpdates()
        this._cancelTokens.delete(currentExecutionId)
        markOnce('code/endExecuteAst')
        completion = 'cancelled'
        return
      }

      let fileSettings = getSettingsAnnotation(
        ast,
        await this.wasmInstancePromise
      )
      if (!isCurrent()) return
      if (err(fileSettings)) {
        fileSettings = {}
      }
      this.fileSettings = fileSettings

      this.logs = logs
      this.errors = errors
      if (!isInterrupted) {
        this.markCodeAsExecuted(codeThatExecuted)
      }
      const code = this.code
      // Do not add the errors since the program was interrupted and the error is not a real KCL error
      this.addDiagnostics(
        isInterrupted ? [] : kclErrorsToDiagnostics(errors, code)
      )
      // Add warnings and non-fatal errors
      this.addDiagnostics(
        isInterrupted
          ? []
          : compilationIssuesToDiagnostics(execState.issues, code)
      )
      this.execState = execState
      const sourceChanged = !isCodeTheSame(
        this.lastSuccessfulCode,
        codeThatExecuted
      )
      if (!errors.length) {
        this.lastSuccessfulVariables = execState.variables
        this.lastSuccessfulOperations = execState.operations
        this.lastSuccessfulCode = codeThatExecuted
      }
      this.endLiveOperationUpdates()
      this.ast = structuredClone(ast)
      // updateArtifactGraph relies on updated executeState/variables
      await this.updateArtifactGraph(execState.artifactGraph)
      if (!isCurrent()) return
      // Failed runs report their generation too. It is null only when no run
      // reached the engine, which leaves the scene as it was.
      if (execState.engineSceneGeneration !== null) {
        this._engineSceneGeneration.value = execState.engineSceneGeneration
      }

      if (!isInterrupted) {
        this.sceneInfra.modelingSend({
          type: 'code edit during sketch',
        })
      }
      EngineDebugger.addLog({
        label: 'executeAst',
        message: 'execution done',
      })
      this.engineCommandManager.addCommandLog({
        type: CommandLogType.ExecutionDone,
        data: null,
      })

      this._cancelTokens.delete(currentExecutionId)
      markOnce('code/endExecuteAst')
      completion = 'completed'

      // Cloud thumbnails join the next editor save or flush after inactivity.
      const project = this.systemDeps.project.peek()
      const isCurrentEntrypoint = () =>
        isCurrent() &&
        this.engineCommandManager.connection === connection &&
        this.code === codeThatExecuted &&
        this.systemDeps.project.peek()?.path === project?.path &&
        pathThatExecuted === this.systemDeps.project.peek()?.default_file
      // View-owned managers receive naming metadata, not thumbnail ownership.
      // Project-level capture is separate from the legacy file-route workflow.
      if (
        !this.viewHost &&
        args.updateThumbnail !== false &&
        (sourceChanged || args.updateThumbnail === true) &&
        !isInterrupted &&
        errors.length === 0 &&
        project &&
        isCurrentEntrypoint()
      ) {
        this.captureProjectThumbnail = (renderedCanvas) => {
          if (isCurrentEntrypoint())
            this.requestProjectThumbnail(project.path, renderedCanvas)
        }
      }

      if (
        cacheKey &&
        !isInterrupted &&
        errors.length === 0 &&
        execState.engineSceneGeneration !== null &&
        this.code === codeThatExecuted
      ) {
        this.fileSceneCapture = {
          key: cacheKey,
          generation: execState.engineSceneGeneration,
          code: codeThatExecuted,
        }
      }
      if (!isInterrupted && !errors.length && this.code === codeThatExecuted)
        this.localSketchSource = codeThatExecuted
      completedExecution = {
        successful: !isInterrupted && errors.length === 0,
        isInterrupted,
        hasErrors: errors.length > 0,
      }
    } finally {
      try {
        if (isCurrent() && this.scenePreferencesChangedDuringExecution) {
          this.scenePreferencesChangedDuringExecution = false
          const ownsSettings = () =>
            isCurrent() &&
            !this.closed &&
            this.sceneSettingsActive.peek() &&
            this.path === path &&
            this.engineCommandManager.connection === connection
          if (ownsSettings()) {
            const settings = getSettingsFromActorContext(
              this.systemDeps.settings
            )
            // A Rust run may have applied the preferences captured before its
            // import I/O. Restore the latest preferences, never reexecute KCL.
            await Promise.all([
              this.engineCommandManager.setTheme(
                settings.app.theme.current,
                ownsSettings
              ),
              this.engineCommandManager.setHighlightEdges(
                settings.modeling.highlightEdges.current,
                ownsSettings
              ),
              this.engineCommandManager.setDefaultSystemProperties(
                settings.modeling.backfaceColor.current,
                ownsSettings
              ),
              this.engineCommandManager.setShowScaleGrid(
                settings.modeling.showScaleGrid.current,
                settings.modeling.fixedSizeGrid.current,
                this._fileSettingsSignal.peek().defaultLengthUnit ||
                  DEFAULT_DEFAULT_LENGTH_UNIT,
                ownsSettings
              ),
            ]).catch(reportRejection)
          }
        }
      } finally {
        this._cancelTokens.delete(currentExecutionId)
        if (isCurrent()) {
          if (
            this.engineCommandManager.connection === connection &&
            !this.executeIsStale
          ) {
            // Invalid new code may never reach executeAst to clear this flag.
            this.engineCommandManager.executionIsStale = false
          }
          this.isExecuting = false
        }
        this.notifyExecutionCompletion(completion)
        finishExecution()
        if (completedExecution && isCurrent()) {
          try {
            // Request any local camera reset before the renderer loads the model.
            // Streamed resets finish here before the engine snapshot is requested.
            if (
              args.frameScene &&
              this.engineCommandManager.connection === connection
            ) {
              await args.frameScene()
            }
          } finally {
            if (isCurrent()) {
              this.dispatchEvent(
                new CustomEvent<KclExecutionDoneDetail>(
                  KclManagerEvents.ExecutionDone,
                  { detail: completedExecution }
                )
              )
            }
          }
        }
      }
    }
    if (!this.engineCommandManager.geometryOnly && isCurrent()) {
      this.captureProjectThumbnail?.()
    }
  }

  /** The editor owns pending frame capture across execution, close and file switches. */
  private requestProjectThumbnail(
    directory: string,
    renderedCanvas?: HTMLCanvasElement
  ) {
    const projectPath = this.systemDeps.projectPath.peek()
    if (!directory || directory !== projectPath) return
    this.cancelThumbnailCapture?.()
    const path = this.path
    const code = this.code
    const connection = this.engineCommandManager.connection
    const session = this.engineCommandManager.engineSessionId
    const generation = this._engineSceneGeneration.value
    const localRenderer = this.sceneInfra.localRenderer
    this.cancelThumbnailCapture = createProjectThumbnail({
      fileOperations: this.systemDeps.fileOperations,
      projectDirectoryWithoutEndingSlash: directory,
      writeThumbnail: this.systemDeps.projectSession?.writeThumbnail,
      source:
        renderedCanvas ?? (() => this.engineCommandManager.takeSceneSnapshot()),
      isCurrent: () =>
        !this.closed &&
        !this.isExecuting &&
        this.engineCommandManager.connection === connection &&
        this.sceneSettingsActive.peek() &&
        this.path === path &&
        this.code === code &&
        this.systemDeps.project.peek()?.default_file === path &&
        this.systemDeps.projectPath.peek() === projectPath &&
        this.engineCommandManager.engineSessionId === session &&
        this._engineSceneGeneration.value === generation &&
        (!renderedCanvas ||
          (this.sceneInfra.localRenderer === localRenderer &&
            localRenderer?.isLoadedSceneCurrent() === true)),
    })
  }

  /**
   * This cleanup function is external and internal to the KclSingleton class.
   * Since the WASM runtime can panic and the error cannot be caught in executeAst
   * we need a global exception handler in exceptions.ts
   * This file will interface with this cleanup as if it caught the original error
   * to properly restore the TS application state.
   */
  executeAstCleanUp() {
    this.endLiveOperationUpdates()
    // Discard queued execution before the setter can start it.
    this.executeIsStale = null
    this.isExecuting = false
    this.notifyExecutionCompletion('cleanup')
    this.engineCommandManager.addCommandLog({
      type: CommandLogType.ExecutionDone,
      data: null,
    })
    markOnce('code/endExecuteAst')
    // The local renderer shows its loading indicator until it hears this.
    this.dispatchEvent(
      new CustomEvent<KclExecutionDoneDetail>(KclManagerEvents.ExecutionDone, {
        detail: { successful: false, isInterrupted: true, hasErrors: false },
      })
    )
  }

  // DO NOT CALL THIS from codemirror ever.
  async executeAstMock(ast: Program): Promise<null | Error> {
    const newCode = recast(ast, await this.wasmInstancePromise)
    if (err(newCode)) {
      console.error(newCode)
      return newCode
    }
    const newAst = await this.safeParse(newCode)

    if (!newAst) {
      // By clearing the AST we indicate to our callers that there was an issue with execution and
      // the pre-execution state should be restored.
      this.clearAst()
      return new Error('failed to re-parse')
    }
    this.ast = { ...newAst }

    const codeThatExecuted = this.code
    const { logs, errors, execState } = await executeAstMock({
      ast: newAst,
      rustContext: this.rustContext,
    })

    this.logs = logs
    this.execState = {
      ...execState,
      namedViews: this.execState.namedViews,
    }
    if (!errors.length) {
      this.lastSuccessfulVariables = execState.variables
      this.lastSuccessfulOperations = execState.operations
      this.lastSuccessfulCode = codeThatExecuted
    }
    this.markCodeAsExecuted(codeThatExecuted)
    await this.updateArtifactGraph(execState.artifactGraph)
    return null
  }
  cancelAllExecutions() {
    this._cancelTokens.forEach((_, key) => {
      this._cancelTokens.set(key, true)
    })
  }
  ensureEngineModel(forExecution = false) {
    return this.engineCommandManager.ensureEngineModel(
      this.hasDocumentHost && forExecution
    )
  }

  async executeCode(
    newCode = this.codeSignal.value,
    options: Pick<
      ExecuteArgs,
      'updateThumbnail' | 'frameScene' | 'connectionSetup'
    > = {}
  ): Promise<void> {
    const version = this._userDocumentVersion
    const path = this.path
    const isCurrent = () =>
      !this.closed &&
      this.path === path &&
      this._userDocumentVersion === version
    await this.systemDeps.modelingReady?.()
    if (!isCurrent()) return
    if (
      !options.connectionSetup &&
      newCode === this.code &&
      (await this.restoreCachedFileScene(() => undefined))
    )
      return
    if (!isCurrent()) return
    if (
      !options.connectionSetup &&
      this.engineCommandManager.localSceneDisconnected.peek()
    ) {
      const generation = this.executionGeneration
      if (!(await this.ensureEngineModel(true)) || !isCurrent()) return
      // Connection setup usually executes the requested document. Run it here
      // if an intervening edit prevented that execution from starting.
      if (
        this.executionGeneration !== generation &&
        newCode === this.lastExecutedCode
      ) {
        await options.frameScene?.()
        return
      }
    }
    if (!this.engineCommandManager.started) {
      console.warn('`executeCode` called before engine connection started')
      return
    }
    // Runtime feature flags (e.g. the KCL executor selection) come from user
    // features fetched over the network after login; the first execution must
    // not race that fetch, or it runs with the flags' defaults. Settled
    // features make this await instant.
    await waitForUserFeaturesSettled(this.systemDeps.userFeatures.actor)
    if (!isCurrent()) return
    this.markCodeAsExecuted(newCode)
    const ast = await this.safeParse(
      newCode,
      await this.wasmInstancePromise,
      true
    )
    if (!isCurrent()) return

    if (!ast) {
      // By clearing the AST we indicate to our callers that there was an issue with execution and
      // the pre-execution state should be restored.
      this.clearAst()
      await options.frameScene?.()
      return
    }
    clearTimeout(this.executionTimeoutId)

    // We consider anything taking longer than 5 minutes a long execution.
    this.executionTimeoutId = setTimeout(() => {
      if (!this.isExecuting) {
        clearTimeout(this.executionTimeoutId)
        return
      }

      this.dispatchEvent(new CustomEvent(KclManagerEvents.LongExecution, {}))
    }, this.longExecutionTimeMs)

    await this.executeAst({ ast, ...options })
  }

  async format() {
    const originalCode = this.code
    const ast = await this.safeParse(originalCode)
    if (!ast) {
      this.clearAst()
      return
    }
    const code = recast(ast, await this.wasmInstancePromise)
    if (err(code)) {
      console.error(code)
      return
    }
    if (originalCode === code) return

    // Update the code state and the editor.
    this.updateCodeEditor(code, { shouldExecute: true })
  }

  // There's overlapping responsibility between updateAst and executeAst.
  // updateAst was added as it was used a lot before xState migration so makes the port easier.
  // but should probably have think about which of the function to keep
  // This never updates the code state or editor and doesn't write to the file system.
  async updateAst(
    ast: Node<Program>,
    execute: boolean,
    optionalParams?: {
      focusPath?: Array<PathToNode>
    }
  ): Promise<{
    newAst: Node<Program>
    selections?: Selections
  }> {
    const newCode = recast(ast, await this.systemDeps.wasmInstancePromise)
    if (err(newCode)) return Promise.reject(newCode)

    const astWithUpdatedSource = await this.safeParse(newCode)
    if (!astWithUpdatedSource) return Promise.reject(new Error('bad ast'))
    let returnVal: Selections | undefined = undefined

    if (optionalParams?.focusPath) {
      returnVal = {
        graphSelections: [],
        otherSelections: [],
      }

      for (const path of optionalParams.focusPath) {
        const getNodeFromPathResult = getNodeFromPath<any>(
          astWithUpdatedSource,
          path,
          await this.wasmInstancePromise
        )
        if (err(getNodeFromPathResult))
          return Promise.reject(getNodeFromPathResult)
        const { node } = getNodeFromPathResult

        const { start, end } = node

        if (!start || !end)
          return {
            selections: undefined,
            newAst: astWithUpdatedSource,
          }

        if (start && end) {
          returnVal.graphSelections.push({
            codeRef: {
              range: topLevelRange(start, end),
              pathToNode: path,
            },
          })
        }
      }
    }

    if (execute) {
      await this.executeAst({
        ast: astWithUpdatedSource,
      })
    } else {
      // When we don't re-execute, we still want to update the program
      // memory with the new ast. So we will hit the mock executor
      // instead..
      const didReParse = await this.executeAstMock(astWithUpdatedSource)
      if (err(didReParse)) return Promise.reject(didReParse)
    }

    return { selections: returnVal, newAst: astWithUpdatedSource }
  }

  get defaultPlanes() {
    return this.restoredViewport
      ? this.execState.defaultPlanes
      : this.rustContext.defaultPlanes
  }

  showPlanes(all = false) {
    return this.setPlanesHidden(false, all)
  }

  hidePlanes(all = false) {
    return this.setPlanesHidden(true, all)
  }

  private setPlanesHidden(hidden: boolean, all: boolean) {
    if (this.sceneInfra.localRenderer) {
      this.sceneInfra.localRenderer.setDefaultPlaneVisibility({
        xy: !hidden,
        xz: !hidden,
        yz: !hidden,
      })
      return Promise.resolve()
    }
    const planes = this.defaultPlanes
    if (!planes) return Promise.resolve()
    const ids = [planes.xy, planes.yz, planes.xz]
    if (all) {
      ids.push(planes.negXy, planes.negYz, planes.negXz)
    }
    // One engine render boundary for the complete visibility change.
    return this.engineCommandManager.setObjectsHidden(
      new Map(ids.map((id) => [id, hidden]))
    )
  }

  setPlaneVisibilityByKey(
    planeKey: keyof PlaneVisibilityMap,
    visible: boolean
  ) {
    if (this.sceneInfra.localRenderer) {
      this.sceneInfra.localRenderer.setDefaultPlaneVisibility({
        [planeKey]: visible,
      })
      return Promise.resolve()
    }
    const planeId = this.defaultPlanes?.[planeKey]
    if (!planeId) {
      console.warn(`Plane ${planeKey} not found`)
      return
    }
    return this.engineCommandManager.setPlaneHidden(planeId, !visible)
  }

  /** TODO: this function is hiding unawaited asynchronous work */
  setSelectionFilterToDefault(
    wasmInstance: ModuleType,
    selectionsToRestore?: Selections,
    handleSelectionBatch?: typeof handleSelectionBatchFn
  ) {
    setSelectionFilterToDefault({
      engineCommandManager: this.engineCommandManager,
      kclManager: this,
      sceneEntitiesManager: this.sceneEntitiesManager,
      selectionsToRestore,
      handleSelectionBatchFn: handleSelectionBatch,
      wasmInstance,
    })
  }
  /** TODO: this function is hiding unawaited asynchronous work */
  setSelectionFilter(
    filter: EntityType[],
    wasmInstance: ModuleType,
    selectionsToRestore?: Selections,
    handleSelectionBatch?: typeof handleSelectionBatchFn
  ) {
    setSelectionFilter({
      filter,
      engineCommandManager: this.engineCommandManager,
      kclManager: this,
      sceneEntitiesManager: this.sceneEntitiesManager,
      selectionsToRestore,
      handleSelectionBatchFn: handleSelectionBatch,
      wasmInstance,
    })
  }

  async clearSelection() {
    this._selectionRangesSignal.value = KclManager.emptySelectionRanges
    return clearSceneSelection(this.engineCommandManager)
  }

  // Determines if there is no KCL code which means it is executing a blank KCL file
  _isAstEmpty(ast: Node<Program>) {
    return ast.start === 0 && ast.end === 0 && ast.body.length === 0
  }

  /**
   * Determines if there is no code to execute. If there is a @settings annotation
   * that adds to the overall ast.start and ast.end but not the body which is the program
   *
   *
   * If you need to know if there is any program code or not, use this function otherwise
   * use _isAstEmpty
   */
  isAstBodyEmpty(ast: Node<Program>) {
    return ast.body.length === 0
  }

  get fileSettings() {
    return this._fileSettings
  }

  set fileSettings(settings: KclSettingsAnnotation) {
    this._fileSettings = settings
    this._fileSettingsSignal.value = settings
    this.sceneInfra.baseUnit =
      settings?.defaultLengthUnit || DEFAULT_DEFAULT_LENGTH_UNIT
  }

  get editorView() {
    return this._editorView
  }
  get editorState(): EditorState {
    return this._editorView.state
  }
  captureEditorHistoryState(): EditorState {
    return this._editorView.state
  }
  /**
   * Restore a previously captured CodeMirror state so a Zookeeper edit can be
   * recorded on top of the user's original local undo stack after project
   * refreshes or file switches have recreated the editor.
   */
  restoreEditorHistoryState(state: EditorState) {
    this._editorView.setState(state)
    this.updateHistoryDepth(state)
    this.refreshRestoredEditorStateAfterFileSwitch(state.doc.toString())
  }
  get state() {
    return this.editorState
  }
  get globalHistoryView() {
    return this._globalHistoryView
  }
  get isAllTextSelected() {
    return this._isAllTextSelected
  }
  get isShiftDown(): boolean {
    return this._isShiftDown
  }
  setIsShiftDown(isShiftDown: boolean) {
    this._isShiftDown = isShiftDown
  }
  private selectionsWithSafeEnds(
    selection: Array<NonNullable<Selection['codeRef']>['range']>
  ): Array<[number, number]> {
    if (!this._editorView) {
      return selection.filter(isTopLevelModule).map((s): [number, number] => {
        return [s[0], s[1]]
      })
    }
    return selection.filter(isTopLevelModule).map((s): [number, number] => {
      const safeEnd = Math.min(s[1], this._editorView?.state.doc.length || s[1])
      return [Math.min(s[0], safeEnd), safeEnd]
    })
  }
  set selectionRanges(selectionRanges: Selections) {
    this._selectionRanges = selectionRanges
    this._selectionRangesSignal.value = selectionRanges
  }
  set modelingSend(send: (eventInfo: ModelingMachineEvent) => void) {
    this._modelingSend = send
  }
  /**
   * Send an event to the modeling machine.
   * Returns false if the modeling machine is not available.
   */
  sendModelingEvent(event: ModelingMachineEvent): boolean {
    if (this._modelingSend) {
      this._modelingSend(event)
      return true
    }
    return false
  }
  get modelingState(): StateFrom<typeof modelingMachine> | null {
    return this._modelingState.value
  }
  set modelingState(state: StateFrom<typeof modelingMachine> | null) {
    this._modelingState.value = state
  }
  get highlightRange(): Array<[number, number]> {
    return this._highlightRange
  }
  setHighlightRange(
    range: Array<NonNullable<Selection['codeRef']>['range']>
  ): void {
    const selectionsWithSafeEnds = this.selectionsWithSafeEnds(range).filter(
      (selection) => {
        // Only keep valid selections.
        // Note: the selection might still be outdated for the new AST which is not calculated yet after a code mod /undo
        return selection[0] < selection[1]
      }
    )
    this._highlightRange = selectionsWithSafeEnds
    if (this._editorView) {
      this._editorView.dispatch({
        effects: addLineHighlight.of(selectionsWithSafeEnds),
        annotations: [
          updateOutsideEditorEvent,
          addLineHighlightEvent,
          Transaction.addToHistory.of(false),
        ],
      })
    }
  }
  async updateTheme(newTheme: Themes, updateEngine = true) {
    const resolvedTheme = getResolvedTheme(newTheme)
    const settings = getSettingsFromActorContext(this.systemDeps.settings)
    const useLocalRenderer =
      this.engineCommandManager.connection?.geometryOnly ??
      settings.modeling.useLocalRenderer.current
    const opposingTheme = applySceneOverlayTheme(
      this.sceneInfra,
      newTheme,
      settings.modeling.viewportRendering.current,
      useLocalRenderer
    )
    this.sceneEntitiesManager.updateSegmentBaseColor(opposingTheme)
    this.setEditorTheme(resolvedTheme)
    if (updateEngine && this.engineCommandManager.connection) {
      return this.engineCommandManager.setTheme(newTheme).catch(reportRejection)
    }
  }
  setEditorTheme(theme: 'light' | 'dark') {
    this._editorView.dispatch({
      effects: [
        appSettingsThemeEffect.of(theme),
        themeCompartment.reconfigure(editorTheme[theme]),
      ],
      annotations: [
        settingsUpdateAnnotation.of(null),
        Transaction.addToHistory.of(false),
      ],
    })
  }
  setEditorLineWrapping(shouldWrap: boolean) {
    this._editorView.dispatch({
      effects: [
        lineWrappingCompartment.reconfigure(
          shouldWrap ? EditorView.lineWrapping : []
        ),
      ],
      annotations: [
        settingsUpdateAnnotation.of(null),
        Transaction.addToHistory.of(false),
      ],
    })
  }

  /** Transfer shared scene settings ownership as a project switches editors. */
  public setSceneSettingsActive(active: boolean) {
    if (active) this.startWatchingSettings()
    else {
      this.cancelThumbnailCapture?.()
      this.cancelThumbnailCapture = undefined
    }
    this.sceneSettingsActive.value = active
  }

  private startWatchingSettings() {
    if (this.viewHost || this.disposeSettings) return
    this.disposeSettings = this.watchSettings()
  }

  private refreshEditorSettings() {
    const settings = getSettingsFromActorContext(this.systemDeps.settings)
    this.setEditorLineWrapping(settings.textEditor.textWrapping.current)
    this.setCursorBlinking(settings.textEditor.blinkingCursor.current)
    this.setEditorAutomaticallyRender(this.getAutomaticallyRenderSetting())
    this.updateTheme(settings.app.theme.current, false).catch(reportRejection)
  }

  private watchSettings() {
    // Actor snapshots can replace Setting instances. Computed values follow
    // both those replacements and each Setting's effective value, without
    // reapplying unchanged values on unrelated actor transitions.
    const settings = signal(
      getSettingsFromActorContext(this.systemDeps.settings)
    )
    const subscription = this.systemDeps.settings.subscribe(() => {
      settings.value = getSettingsFromActorContext(this.systemDeps.settings)
      this.setEditorAutomaticallyRender(this.getAutomaticallyRenderSetting())
    })
    this.setEditorAutomaticallyRender(this.getAutomaticallyRenderSetting())
    const disposers: Array<() => void> = []
    const watchValue = <T>(
      read: () => T,
      apply: (value: T, isCurrent: () => boolean) => void,
      scene = false
    ) => {
      const value = computed(read)
      disposers.push(
        effect(() => {
          if (scene && !this.sceneSettingsActive.value) return
          const current = value.value
          const ownershipVersion = this.editorOwnershipVersion
          const path = untracked(() => this.path)
          const projectPath = this.systemDeps.projectPath.peek()
          let cancelled = false
          const isCurrent = () =>
            !cancelled &&
            !this.closed &&
            this.editorOwnershipVersion === ownershipVersion &&
            (!scene || this.sceneSettingsActive.peek()) &&
            this.path === path &&
            this.systemDeps.projectPath.peek() === projectPath
          untracked(() => {
            if (scene && this._isExecuting.peek())
              this.scenePreferencesChangedDuringExecution = true
            apply(current, isCurrent)
          })
          return () => {
            cancelled = true
          }
        })
      )
    }

    watchValue(
      () => settings.value.textEditor.textWrapping.currentSignal.value,
      (value) => this.setEditorLineWrapping(value)
    )
    watchValue(
      () => settings.value.textEditor.blinkingCursor.currentSignal.value,
      (value) => this.setCursorBlinking(value)
    )
    const theme = computed(() => settings.value.app.theme.currentSignal.value)
    const viewportRendering = computed(() =>
      getViewportPostEffect(
        settings.value.modeling.viewportRendering.currentSignal.value,
        settings.value.modeling.enableSSAO.currentSignal.value
      )
    )
    watchValue(
      () => viewportRendering.value,
      (value) => {
        this.updateTheme(theme.peek(), false).catch(reportRejection)
        this.sceneEntitiesManager.updateSketchGrid()
        this.engineCommandManager.setViewportRendering(value)
      },
      true
    )
    watchValue(
      () => theme.value,
      (value) => {
        this.updateTheme(value, false).catch(reportRejection)
        this.sceneEntitiesManager.updateSketchGrid()
      }
    )
    watchValue(
      () => theme.value,
      (value, isCurrent) => {
        if (this.engineCommandManager.connection) {
          this.engineCommandManager
            .setTheme(value, isCurrent)
            .catch(reportRejection)
        }
      },
      true
    )
    watchValue(
      () => settings.value.app.allowOrbitInSketchMode.currentSignal.value,
      (value) => {
        this.sceneInfra.camControls._setting_allowOrbitInSketchMode = value
      }
    )
    watchValue(
      () => settings.value.modeling.cameraProjection.currentSignal.value,
      (value) => {
        const controls = this.sceneInfra.camControls
        if (
          controls.engineCameraProjection !== value &&
          !this.modelingState?.matches('Sketch') &&
          !this.modelingState?.matches('sketchSolveMode')
        ) {
          controls.engineCameraProjection = value
        }
      },
      true
    )
    const highlightEdges = computed(
      () => settings.value.modeling.highlightEdges.currentSignal.value
    )
    const backfaceColor = computed(
      () => settings.value.modeling.backfaceColor.currentSignal.value
    )
    watchValue(
      () => highlightEdges.value,
      (value, isCurrent) => {
        if (this.engineCommandManager.connection) {
          this.engineCommandManager
            .setHighlightEdges(value, isCurrent)
            .catch(reportRejection)
        }
      },
      true
    )
    watchValue(
      () => backfaceColor.value,
      (value, isCurrent) => {
        if (this.engineCommandManager.connection?.connected) {
          this.engineCommandManager
            .setDefaultSystemProperties(value, isCurrent)
            .catch(reportRejection)
        }
      },
      true
    )

    const showSketchGrid = computed(
      () => settings.value.modeling.showSketchGrid.currentSignal.value
    )
    const fixedSizeGrid = computed(
      () => settings.value.modeling.fixedSizeGrid.currentSignal.value
    )
    const majorGridSpacing = computed(
      () => settings.value.modeling.majorGridSpacing.currentSignal.value
    )
    const minorGridsPerMajor = computed(
      () => settings.value.modeling.minorGridsPerMajor.currentSignal.value
    )
    disposers.push(
      effect(() => {
        // Read every grid input even when the grid is currently hidden.
        const gridSettings = [
          showSketchGrid.value,
          fixedSizeGrid.value,
          majorGridSpacing.value,
          minorGridsPerMajor.value,
        ]
        void gridSettings
        untracked(() => this.sceneEntitiesManager.updateSketchGrid())
      })
    )

    disposers.push(
      observeLegacySceneExecutionSettings({
        settings: this.systemDeps.kclExecutionSettings,
        active: () => this.sceneSettingsActive.value,
        connected: () => !!this.engineCommandManager.connection,
        geometryOnly: () => this.engineCommandManager.geometryOnly,
        capture: () => {
          const connection = this.engineCommandManager.connection
          const path = this.path
          const projectPath = this.systemDeps.projectPath.peek()
          return {
            isCurrent: () =>
              this.sceneSettingsActive.peek() &&
              this.engineCommandManager.connection === connection &&
              this.path === path &&
              this.systemDeps.projectPath.peek() === projectPath,
            execute: () => this.executeCode(),
          }
        },
      })
    )

    const showScaleGrid = computed(
      () => settings.value.modeling.showScaleGrid.currentSignal.value
    )
    const modelLengthUnit = computed(
      () =>
        this._fileSettingsSignal.value.defaultLengthUnit ||
        DEFAULT_DEFAULT_LENGTH_UNIT
    )
    watchValue(
      () => ({
        visible: showScaleGrid.value,
        fixedSize: fixedSizeGrid.value,
        unit: modelLengthUnit.value,
      }),
      ({ visible, fixedSize, unit }, isCurrent) => {
        if (this.engineCommandManager.connection) {
          this.engineCommandManager
            .setShowScaleGrid(visible, fixedSize, unit, isCurrent)
            .catch(reportRejection)
        }
      },
      true
    )
    return () => {
      subscription.unsubscribe()
      for (const dispose of disposers) dispose()
    }
  }

  setCursorBlinking(shouldBlink: boolean) {
    this._editorView.dom.style.setProperty(
      '--cursor-color',
      shouldBlink ? 'auto' : 'transparent'
    )
    this._editorView.dispatch({
      effects: [
        cursorBlinkingCompartment.reconfigure(
          drawSelection({ cursorBlinkRate: shouldBlink ? 1200 : 0 })
        ),
      ],
      annotations: [
        settingsUpdateAnnotation.of(null),
        Transaction.addToHistory.of(false),
      ],
    })
  }

  /**
   * Given an array of Diagnostics remove any duplicates by hashing a key
   * in the format of from + ' ' + to + ' ' + message.
   */
  makeUniqueDiagnostics(duplicatedDiagnostics: Diagnostic[]): Diagnostic[] {
    const uniqueDiagnostics: Diagnostic[] = []
    const seenDiagnostic: { [key: string]: boolean } = {}
    duplicatedDiagnostics.forEach((diagnostic: Diagnostic) => {
      const hash = `${diagnostic.from} ${diagnostic.to} ${diagnostic.message}`
      if (!seenDiagnostic[hash]) {
        uniqueDiagnostics.push(diagnostic)
        seenDiagnostic[hash] = true
      }
    })
    return uniqueDiagnostics
  }
  setDiagnostics(diagnostics: Diagnostic[]): void {
    if (!this._editorView) return
    const docLength = this._editorView.state.doc.length
    // Clear out any existing diagnostics that are the same.
    diagnostics = this.makeUniqueDiagnostics(diagnostics).filter(
      // Clear out any diagnostics that don't fit with the current document
      (d) => d.from <= docLength && d.to <= docLength
    )
    this._editorView.dispatch({
      effects: [
        setDiagnosticsEffect.of(
          diagnostics.map((diagnostic) => ({
            ...diagnostic,
            renderMessage:
              diagnostic.renderMessage ??
              (() => markdownMessageElement(diagnostic.message)),
          }))
        ),
      ],
      annotations: [
        setDiagnosticsEvent,
        updateOutsideEditorEvent,
        Transaction.addToHistory.of(false),
      ],
    })
  }
  /**
   * Scroll to the first selection in the editor.
   */
  scrollToSelection() {
    if (!this._editorView || !this._selectionRanges.graphSelections[0]) return
    const firstSelection = this._selectionRanges.graphSelections[0]
    const codeRef = firstSelection.codeRef
    if (!codeRef?.range) return
    this._editorView.focus()
    this._editorView.dispatch({
      effects: [
        EditorView.scrollIntoView(
          EditorSelection.range(codeRef.range[0], codeRef.range[1]),
          { y: 'center' }
        ),
      ],
      annotations: [
        updateOutsideEditorEvent,
        Transaction.addToHistory.of(false),
      ],
    })
  }
  scrollToFirstErrorDiagnosticIfExists() {
    if (!this._editorView) return
    let firstDiagnosticPos: [number, number] | null = null
    forEachDiagnostic(
      this._editorView.state,
      (d: Diagnostic, from: number, to: number) => {
        if (!firstDiagnosticPos && d.severity === 'error') {
          firstDiagnosticPos = [from, to]
        }
      }
    )
    if (!firstDiagnosticPos) return
    this._editorView.focus()
    this._editorView.dispatch({
      selection: EditorSelection.create([
        EditorSelection.cursor(firstDiagnosticPos[0]),
      ]),
      effects: [
        EditorView.scrollIntoView(
          EditorSelection.range(firstDiagnosticPos[0], firstDiagnosticPos[1])
        ),
      ],
      annotations: [
        updateOutsideEditorEvent,
        Transaction.addToHistory.of(false),
      ],
    })
  }
  addGlobalHistoryEvent(spec: TransactionSpecNoChanges) {
    this._globalHistoryView.dispatch(spec)
  }
  /**
   * Record a project-level Zookeeper event while also adding the active-file
   * code change to CodeMirror's local history. When the editor already shows
   * the requested code, we first seed the previous text without history so the
   * following update produces a normal local undo step paired with the global
   * history marker.
   */
  addGlobalHistoryEventWithCodeChange(
    spec: TransactionSpecNoChanges,
    code: string,
    previousCode?: string
  ) {
    if (code === this.code) {
      if (previousCode !== undefined && !isCodeTheSame(previousCode, code)) {
        this.updateCodeEditor(previousCode, {
          shouldAddToHistory: false,
          shouldClearHistory: false,
          shouldExecute: false,
          shouldResetCamera: false,
          shouldWriteToDisk: false,
        })
      } else {
        this.addGlobalHistoryEvent(spec)
        return
      }
    }

    const globalHistoryEffect =
      this._globalHistoryView.recordGlobalRedoEventForLocalTransaction(spec)
    this.updateCodeEditor(
      code,
      {
        shouldAddToHistory: true,
        shouldClearHistory: false,
        shouldExecute: true,
        shouldResetCamera: false,
        shouldWriteToDisk: true,
      },
      {
        annotations: [isolateHistory.of('full')],
        effects: [globalHistoryEffect],
      }
    )
  }
  undo() {
    if (this.viewHost) this.viewHost.document.undo()
    else this._globalHistoryView.undo(this._editorView)
  }
  redo() {
    if (this.viewHost) this.viewHost.document.redo()
    else this._globalHistoryView.redo(this._editorView)
  }
  synchronizeLocalHistoryAfterDirectGlobalRedo() {
    if (!this.restoredEditorHistoryOnLastFileSwitch) {
      return false
    }
    this.restoredEditorHistoryOnLastFileSwitch = false
    return this._globalHistoryView.synchronizeLocalHistoryAfterDirectGlobalRedo()
  }
  synchronizeLocalHistoryAfterDirectGlobalUndo() {
    if (!this.restoredEditorHistoryOnLastFileSwitch) {
      return false
    }
    this.restoredEditorHistoryOnLastFileSwitch = false
    return this._globalHistoryView.synchronizeLocalHistoryAfterDirectGlobalUndo()
  }
  synchronizeCachedEditorHistoryAfterDirectGlobalReplay({
    filePath,
    direction,
    previousContent,
    nextContent,
  }: {
    filePath: string
    direction: 'undo' | 'redo'
    previousContent: string | null
    nextContent: string | null
  }) {
    if (
      filePath === this.path ||
      previousContent === null ||
      nextContent === null
    ) {
      return false
    }

    const cachedState = this.editorStatesByPath.get(filePath)
    if (
      !cachedState ||
      !isCodeTheSame(cachedState.doc.toString(), previousContent)
    ) {
      return false
    }

    const synchronizedState =
      direction === 'undo'
        ? this._globalHistoryView.synchronizeLocalHistoryStateAfterDirectGlobalUndo(
            cachedState
          )
        : this._globalHistoryView.synchronizeLocalHistoryStateAfterDirectGlobalRedo(
            cachedState
          )
    if (
      !synchronizedState ||
      !isCodeTheSame(synchronizedState.doc.toString(), nextContent)
    ) {
      return false
    }

    this.editorStatesByPath.set(filePath, synchronizedState)
    return true
  }
  synchronizeCurrentEditorAfterDirectGlobalReplay({
    filePath,
    nextContent,
    shouldSyncRust = true,
  }: {
    filePath: string
    nextContent: string | null
    shouldSyncRust?: boolean
  }) {
    if (filePath !== this.path || nextContent === null) {
      return false
    }

    if (!isCodeTheSame(this.code, nextContent))
      this.sketchSourceNeedsRefresh = true
    this.updateCodeEditor(nextContent, {
      shouldAddToHistory: false,
      shouldClearHistory: false,
      shouldExecute: false,
      shouldResetCamera: false,
      shouldWriteToDisk: false,
      shouldSyncRust,
    })
    this.markFileCodeAsSynced(nextContent)
    return true
  }
  clearLocalHistory() {
    this.directSketchHistoryCheckpointsByEntryId.clear()
    this.pendingDirectSketchHistoryEntries = []
    // Clear history
    this.editorView.dispatch({
      effects: [historyCompartment.reconfigure([])],
    })

    // Add history back
    this.editorView.dispatch({
      effects: [
        historyCompartment.reconfigure([
          createHistoryExtension(this.sketchCheckpointLimit),
        ]),
      ],
    })
  }
  clearGlobalHistory() {
    this._globalHistoryView.dispatch(
      {
        effects: [this._globalHistoryView.historyCompartment.reconfigure([])],
      },
      { shouldForwardToLocalHistory: false }
    )

    // Add history back
    this._globalHistoryView.dispatch(
      {
        effects: [
          this._globalHistoryView.historyCompartment.reconfigure([
            createHistoryExtension(this.sketchCheckpointLimit),
          ]),
        ],
      },
      { shouldForwardToLocalHistory: false }
    )
  }

  private reconfigureHistoryLimit(checkpointLimit: number) {
    if (this.sketchCheckpointLimit === checkpointLimit) return
    this.sketchCheckpointLimit = checkpointLimit
    this.pruneDirectSketchHistoryCheckpoints()

    this.editorView.dispatch({
      effects: [
        historyCompartment.reconfigure([
          createHistoryExtension(this.sketchCheckpointLimit),
        ]),
      ],
      annotations: [Transaction.addToHistory.of(false)],
    })

    this._globalHistoryView.dispatch(
      {
        effects: [
          this._globalHistoryView.historyCompartment.reconfigure([
            createHistoryExtension(this.sketchCheckpointLimit),
          ]),
        ],
      },
      { shouldForwardToLocalHistory: false }
    )
  }

  // Invoked by codeMirror during undo/redo.
  // Call with incorrect "this" so it needs to be an arrow function.
  dispatch = (spec: TransactionSpec) => {
    this._editorView.dispatch(spec)
  }
  set convertToVariableEnabled(enabled: boolean) {
    this._convertToVariableEnabled = enabled
  }
  set convertToVariableCallback(callback: () => void) {
    this._convertToVariableCallback = callback
  }
  convertToVariable() {
    if (this._convertToVariableEnabled) {
      this._convertToVariableCallback()
      return true
    }
    return false
  }
  selectRange(selections: Selections) {
    if (selections?.graphSelections?.length === 0) {
      return
    }
    if (!this._editorView) {
      return
    }
    const codeBaseSelections = this.createEditorSelection(selections)
    this._editorView.dispatch({
      selection: codeBaseSelections,
      annotations: [
        updateOutsideEditorEvent,
        Transaction.addToHistory.of(false),
      ],
    })
  }
  createEditorSelection(selections: Selections) {
    let codeBasedSelections = []
    // Handle empty graphSelections array to avoid runtime errors
    if (selections.graphSelections.length === 0) {
      const defaultCursor = EditorSelection.cursor(
        this._editorView?.state.doc.length || 0
      )
      return EditorSelection.create([defaultCursor], 0)
    }
    for (const selection of selections.graphSelections) {
      const cr = selection.codeRef
      if (!cr?.range) continue
      const safeEnd = Math.min(
        cr.range[1],
        this._editorView?.state.doc.length || cr.range[1]
      )
      codeBasedSelections.push(EditorSelection.range(cr.range[0], safeEnd))
    }
    const lastSel =
      selections.graphSelections[selections.graphSelections.length - 1]
    const lastRange = lastSel?.codeRef?.range
    if (!lastRange) {
      const defaultCursor = EditorSelection.cursor(
        this._editorView?.state.doc.length || 0
      )
      return EditorSelection.create([defaultCursor], 0)
    }
    const end = lastRange[1]
    const safeEnd = Math.min(end, this._editorView?.state.doc.length || end)
    codeBasedSelections.push(EditorSelection.cursor(safeEnd))
    return EditorSelection.create(codeBasedSelections, 1)
  }
  // We will ONLY get here if the user called a select event.
  // This is handled by the code mirror kcl plugin.
  // If you call this function from somewhere else, you best know wtf you are
  // doing. (jess)
  handleOnViewUpdate(
    viewUpdate: ViewUpdate,
    processCodeMirrorRanges: typeof processCodeMirrorRangesFn,
    wasmInstance: ModuleType
  ): void {
    const sceneEntitiesManager = this.sceneEntitiesManager
    const ranges = viewUpdate?.state?.selection?.ranges || []
    if (ranges.length === 0) {
      return
    }
    if (!this.modelingState || !sceneEntitiesManager) {
      return
    }
    if (this.modelingState.matches({ Sketch: 'Change Tool' })) {
      return
    }
    this._isAllTextSelected = viewUpdate.state.selection.ranges.some(
      (selection) => {
        return (
          // The user will need to select the empty new lines as well to be considered all of the text.
          // CTRL+A is the best way to select all the text
          selection.from === 0 && selection.to === viewUpdate.state.doc.length
        )
      }
    )
    const eventInfo = processCodeMirrorRanges({
      codeMirrorRanges: viewUpdate.state.selection.ranges,
      selectionRanges: this._selectionRanges,
      isShiftDown: this._isShiftDown,
      ast: this.ast,
      artifactGraph: this.artifactGraph,
      artifactIndex: this.artifactIndex,
      systemDeps: {
        engineCommandManager: this.engineCommandManager,
        sceneEntitiesManager,
        wasmInstance,
      },
    })
    if (!eventInfo) {
      return
    }
    const deterministicEventInfo = {
      ...eventInfo,
      engineEvents: eventInfo.engineEvents.map((e) => ({
        ...e,
        cmd_id: 'static',
      })),
    }
    const stringEvent = JSON.stringify(deterministicEventInfo)
    if (
      this._lastEvent &&
      stringEvent === this._lastEvent.event &&
      Date.now() - this._lastEvent.time < 500
    ) {
      return // don't repeat events
    }
    this._lastEvent = { event: stringEvent, time: Date.now() }
    this._modelingSend(eventInfo.modelingEvent)
    eventInfo.engineEvents.forEach((event) => {
      // eslint-disable-next-line @typescript-eslint/no-floating-promises
      this.engineCommandManager.sendSceneCommand(event)
    })
  }
  localStoragePersistCode(): string | undefined {
    return safeLSGetItem(PERSIST_CODE_KEY) ?? undefined
  }
  /**
   * @deprecated Prefer registering shortcuts through `keymapFacet`.
   */
  registerHotkey(hotkey: string, callback: () => void) {
    this._hotkeys[hotkey] = callback
    this.editorView.dispatch({
      effects: keymapCompartment.reconfigure(
        keymap.of(this.getCodemirrorHotkeys())
      ),
      annotations: hotkeyRegisteredAnnotation.of(hotkey),
    })
  }
  getCodemirrorHotkeys(): KeyBinding[] {
    return Object.keys(this._hotkeys).map((key) => ({
      key,
      run: () => {
        this._hotkeys[key]()
        return true
      },
      preventDefault: true,
    }))
  }
  get currentFileName() {
    return this.path.split(window.electron?.path.sep || '/').pop() || null
  }

  static defaultUpdateCodeEditorOptions: UpdateCodeEditorOptions = {
    shouldExecute: false,
    shouldSyncRust: true,
    shouldWriteToDisk: true,
    shouldResetCamera: false,
    shouldClearHistory: false,
    shouldAddToHistory: true,
  }
  private getCheckpointHistoryEffect(
    resolvedOptions: UpdateCodeEditorOptions,
    additionalSpec?: UpdateCodeEditorAdditionalSpec
  ): StateEffect<unknown>[] {
    if (
      resolvedOptions.shouldClearHistory ||
      !resolvedOptions.shouldAddToHistory ||
      additionalSpec?.sketchCheckpointId == null
    ) {
      return []
    }

    return [
      sketchCheckpointHistoryEffect.of({
        undoCheckpointId: this.lastCommittedSketchCheckpointId,
        redoCheckpointId: additionalSpec.sketchCheckpointId,
      }),
    ]
  }

  private updateLastCommittedSketchCheckpoint(
    resolvedOptions: UpdateCodeEditorOptions,
    additionalSpec?: UpdateCodeEditorAdditionalSpec
  ) {
    if (resolvedOptions.shouldClearHistory) {
      this.lastCommittedSketchCheckpointId =
        additionalSpec?.sketchCheckpointId ?? null
      return
    }

    if (additionalSpec?.sketchCheckpointId !== undefined) {
      if (
        additionalSpec.sketchCheckpointId != null ||
        resolvedOptions.shouldWriteToDisk
      ) {
        this.lastCommittedSketchCheckpointId = additionalSpec.sketchCheckpointId
      }
      return
    }

    if (resolvedOptions.shouldWriteToDisk) {
      this.lastCommittedSketchCheckpointId = null
    }
  }

  private async restoreSketchCheckpointForHistory(
    checkpointId: number | null
  ): Promise<void> {
    if (
      checkpointId == null ||
      !this.modelingState?.matches('sketchSolveMode')
    ) {
      return
    }

    const requestId = ++this.lastSketchCheckpointRestoreRequestId
    const requestedDocumentVersion = this._documentVersion
    try {
      const result =
        await this.rustContext.restoreSketchCheckpoint(checkpointId)
      if (requestId !== this.lastSketchCheckpointRestoreRequestId) return
      if (requestedDocumentVersion !== this._documentVersion) return

      this.sendModelingEvent({
        type: 'update sketch outcome',
        data: {
          sourceDelta: result.kclSource,
          sceneGraphDelta: result.sceneGraphDelta,
          // Restoring can recast the source after undo scheduled its save.
          // Persist that final source so the recast cannot invalidate the only save.
          writeToDisk: true,
          addToHistory: false,
          checkpointId,
        },
      })
    } catch (error) {
      if (requestId !== this.lastSketchCheckpointRestoreRequestId) return

      console.warn('Failed to restore sketch checkpoint, falling back', error)

      try {
        const currentCode = this.editorState.doc.toString()
        await this.executeCode(currentCode)
        const setProgramOutcome = await this.rustContext.hackSetProgram(
          this.ast,
          jsAppSettings(this.systemDeps.settings)
        )

        if (requestId !== this.lastSketchCheckpointRestoreRequestId) return
        if (requestedDocumentVersion !== this._documentVersion) return
        if (setProgramOutcome.type !== 'Success') return

        this.sendModelingEvent({
          type: 'update sketch outcome',
          data: {
            sourceDelta: { text: currentCode },
            sceneGraphDelta: {
              new_graph: setProgramOutcome.sceneGraph,
              new_objects: [],
              invalidates_ids: true,
              exec_outcome: setProgramOutcome.execOutcome,
            },
            writeToDisk: false,
            addToHistory: false,
            checkpointId: null,
          },
        })
      } catch (fallbackError) {
        console.error(
          'Failed to resync sketch state after checkpoint restore failure',
          fallbackError
        )
      }
    }
  }

  private pruneDirectSketchHistoryCheckpoints() {
    while (
      this.directSketchHistoryCheckpointsByEntryId.size >
      this.sketchCheckpointLimit
    ) {
      const oldestKey = this.directSketchHistoryCheckpointsByEntryId
        .keys()
        .next().value
      if (oldestKey === undefined) return
      this.directSketchHistoryCheckpointsByEntryId.delete(oldestKey)
    }
  }

  /**
   * Update the code in the editor.
   * This is invoked when a segment is being dragged on the canvas, among other things.
   */
  updateCodeEditor(
    code: string,
    options: Partial<UpdateCodeEditorOptions> = KclManager.defaultUpdateCodeEditorOptions,
    additionalSpec?: UpdateCodeEditorAdditionalSpec
  ): void {
    if (this.closed) return
    const resolvedOptions: UpdateCodeEditorOptions = Object.assign(
      structuredClone(KclManager.defaultUpdateCodeEditorOptions),
      options
    )
    if (
      resolvedOptions.shouldWriteToDisk &&
      this.storage?.writeAvailability.peek().writable === false
    )
      return

    // If the code hasn't changed, skip the full update to preserve cursor position
    const currentCode = this.editorState.doc.toString()
    if (currentCode === code) {
      // However, if clearHistory is true, we still need to clear the history
      if (resolvedOptions.shouldClearHistory) {
        // Code is the same but we need to clear history (e.g., opening a new file with same content)
        this.clearLocalHistory()
      }
      const shouldCreateCheckpointOnlyHistoryCommit =
        resolvedOptions.shouldAddToHistory &&
        !resolvedOptions.shouldClearHistory &&
        this.lastCommittedCode !== code &&
        additionalSpec?.sketchCheckpointId != null

      if (shouldCreateCheckpointOnlyHistoryCommit) {
        this.editorView.dispatch({
          annotations: [
            updateOutsideEditorEvent,
            Transaction.addToHistory.of(true),
            isolateHistory.of('full'),
            ...(additionalSpec?.annotations || []),
          ],
          effects: [
            syntheticHistoryCommitEffect.of({
              undoCode: this.lastCommittedCode,
              redoCode: code,
              undoCheckpointId: this.lastCommittedSketchCheckpointId,
              redoCheckpointId: additionalSpec?.sketchCheckpointId ?? null,
              options: {
                shouldExecute: resolvedOptions.shouldExecute,
                shouldResetCamera: resolvedOptions.shouldResetCamera,
                shouldWriteToDisk: resolvedOptions.shouldWriteToDisk,
              },
              undoAdditionalSpec: this.lastCommittedAdditionalSpec,
              redoAdditionalSpec: {
                annotations: additionalSpec?.annotations,
                sketchCheckpointId: additionalSpec?.sketchCheckpointId,
              },
            }),
            requestWriteToFile.of(resolvedOptions.shouldWriteToDisk),
          ],
        })
      } else {
        this.editorView.dispatch({
          annotations: [
            updateOutsideEditorEvent,
            Transaction.addToHistory.of(false),
            ...(additionalSpec?.annotations || []),
          ],
          effects: [
            requestWriteToFile.of(resolvedOptions.shouldWriteToDisk),
            requestSkipRustUpdate.of(!resolvedOptions.shouldSyncRust),
            ...(additionalSpec?.effects || []),
          ],
        })
      }

      if (resolvedOptions.shouldWriteToDisk) {
        this.lastCommittedCode = code
        this.lastCommittedAdditionalSpec = additionalSpec
      }
      this.updateLastCommittedSketchCheckpoint(resolvedOptions, additionalSpec)
      this.setDiagnosticsForCurrentErrors()
      return
    }

    const currentSelection = this.editorState.selection
    const changes = buildMinimalDocumentChange(currentCode, code)

    if (!changes) {
      return
    }

    const mappedSelection = currentSelection.map(
      ChangeSet.of(changes, this.editorState.doc.length)
    )

    if (resolvedOptions.shouldClearHistory) {
      this.clearLocalHistory()
    }

    this.editorView.dispatch({
      changes,
      selection: mappedSelection,
      annotations: [
        updateOutsideEditorEvent,
        Transaction.addToHistory.of(
          resolvedOptions.shouldAddToHistory &&
            !resolvedOptions.shouldClearHistory
        ),
        ...(additionalSpec?.annotations || []),
      ],
      effects: [
        requestSkipExecution.of(!resolvedOptions.shouldExecute),
        requestSkipRustUpdate.of(!resolvedOptions.shouldSyncRust),
        requestCameraReset.of(resolvedOptions.shouldResetCamera),
        requestWriteToFile.of(resolvedOptions.shouldWriteToDisk),
        ...this.getCheckpointHistoryEffect(resolvedOptions, additionalSpec),
        ...(additionalSpec?.effects || []),
      ],
    })

    if (resolvedOptions.shouldWriteToDisk) {
      this.lastCommittedCode = code
      this.lastCommittedAdditionalSpec = additionalSpec
    }
    this.updateLastCommittedSketchCheckpoint(resolvedOptions, additionalSpec)
    this.setDiagnosticsForCurrentErrors()
  }
  async writeToFile(
    newCode = this.codeSignal.value,
    requestedDocumentVersion = this._documentVersion,
    options: { suppressConflictToast?: boolean } = {}
  ) {
    if (this.viewHost) return
    if (this.path !== '') {
      this.systemDeps.projectSession?.editorChanged(this.path)
      // KclManager is reused across file navigation. Bind this save to the
      // file that owned the buffer when the debounce was scheduled.
      const requestedPath = this.path
      // Reset the timer on every edit; save only after uninterrupted inactivity.
      this.cancelScheduledFileSave()
      const request = {
        newCode,
        requestedDocumentVersion,
        requestedPath,
        options,
      }
      // Capture committed source now: the next segment's pointer preview can
      // change the document before the quiet period ends, without being a save.
      const snapshot = this.captureFileSave(request, 'current')
      const save = new Promise<void>((resolve, reject) => {
        this.timeoutWriter = setTimeout(() => {
          this.timeoutWriter = undefined
          this.fileSaveQueue.save(snapshot).then(resolve, reject)
        }, EDITOR_SAVE_DEBOUNCE_MS)
      })
      return save.catch((err: unknown) => {
        if (isPathNotFoundError(err)) {
          return
        }
        return err
      })
    }
  }

  /** Capture an outgoing buffer; persistence must never hold up file selection. */
  saveOutgoingFile() {
    const path = this.path
    if (
      !path ||
      (this.timeoutWriter === undefined && !this.hasUnsavedLocalChanges())
    )
      return
    this.cancelScheduledFileSave()
    if (this.fileSwitchSaves.get(path)?.newCode === this.code) return
    const snapshot = this.captureFileSave(
      {
        newCode: this.code,
        requestedDocumentVersion: this._documentVersion,
        requestedPath: path,
        options: {},
      },
      'outgoing'
    )
    this.fileSwitchSaves.set(path, snapshot)
    void this.fileSaveQueue.enqueue(snapshot).catch((error: unknown) => {
      reportFileOperationError({
        error,
        operation: 'save_kcl_file',
        risk: 'write',
        source: 'KclManager',
        extra: {
          phase: 'save_outgoing_file',
          contentLength: snapshot.newCode.length,
        },
      })
      toast.error(
        'Could not save the outgoing file. Its edits remain in memory.'
      )
    })
  }

  async waitForFileSaves() {
    await this.fileSaveQueue.settled()
  }

  getPendingFileCode(path: string) {
    return this.fileSwitchSaves.get(path)?.newCode
  }

  async flushWriteToFile(
    options: { suppressConflictToast?: boolean } = {}
  ): Promise<boolean> {
    if (!this.path) {
      return true
    }

    const hasPendingWrite =
      this.timeoutWriter !== undefined || this.fileSaveQueue.hasEdits(this.path)
    if (!hasPendingWrite && !this.hasUnsavedLocalChanges()) {
      return true
    }

    this.cancelScheduledFileSave()

    const flushCurrentBuffer = () =>
      this.performDelayedWriteToFile({
        newCode: this.code,
        requestedDocumentVersion: this._documentVersion,
        requestedPath: this.path,
        options,
      })
    await flushCurrentBuffer()

    // Seeding an empty main.kcl (or an edit that lands during the flush) can
    // schedule one more save. Persist that latest buffer before changing paths.
    if (this.timeoutWriter !== undefined) {
      clearTimeout(this.timeoutWriter)
      this.timeoutWriter = undefined
      await flushCurrentBuffer()
    }

    return !this.hasUnsavedLocalChanges()
  }

  /**
   * Performs the debounced disk-sync work after `writeToFile()` schedules it.
   * This keeps the timeout callback synchronous while preserving the existing
   * version checks, conflict detection, and watcher re-arm behavior.
   */
  private performDelayedWriteToFile(request: EditorFileSave) {
    if (
      request.requestedDocumentVersion !== this._documentVersion ||
      request.requestedPath !== this.path
    )
      return Promise.resolve()
    return this.fileSaveQueue.save(this.captureFileSave(request, 'current'))
  }

  private cancelScheduledFileSave() {
    clearTimeout(this.timeoutWriter)
    clearTimeout(this.timeoutRewatch)
    this.timeoutWriter = undefined
    this.timeoutRewatch = undefined
  }

  private captureFileSave(
    request: EditorFileSave,
    mode: EditorFileSaveSnapshot['mode']
  ): EditorFileSaveSnapshot {
    return {
      ...request,
      mode,
      baseline: this._lastKnownFileCode.peek(),
      fileSelectionGeneration: this.fileSelectionGeneration,
      cloudSnapshotGeneration: this.cloudSnapshotGeneration,
      previousWrites: [
        this.inFlightFileWrites.get(request.requestedPath),
        this.fileSwitchSaves.get(request.requestedPath),
      ].filter((write) => write !== undefined),
    }
  }

  private async persistFileSnapshot(request: EditorFileSaveSnapshot) {
    const {
      requestedPath,
      options,
      mode,
      previousWrites: predecessors,
    } = request
    // Failed retained buffers need their contents, not a chain of older save requests.
    request.previousWrites = []
    let { newCode } = request
    if (!requestedPath)
      return Promise.reject(new Error('currentFilePath not set'))
    const isCurrent = () =>
      request.cloudSnapshotGeneration === this.cloudSnapshotGeneration &&
      (mode === 'outgoing' ||
        (!this.closed &&
          requestedPath === this.path &&
          request.fileSelectionGeneration === this.fileSelectionGeneration))
    if (!isCurrent()) return

    const seeded = await this.seedDefaultKclVersionOnBlankMain(request)
    if (seeded !== undefined) {
      newCode = seeded
      if (mode === 'outgoing') request.newCode = seeded
    }
    if (!isCurrent()) return
    const baseline =
      mode === 'outgoing' ? request.baseline : this._lastKnownFileCode.peek()
    let currentDiskCode: string | null = null
    try {
      currentDiskCode = normalizeLineEndings(
        await this.textFileIO.read(requestedPath)
      )
    } catch (err: unknown) {
      if (!isCurrent()) return
      if (mode === 'outgoing') return Promise.reject(err)
      if (isPathNotFoundError(err)) {
        currentDiskCode = null
      } else {
        return this.reportFileSaveFailure(err, 'read_before_write', newCode)
      }
    }

    if (!isCurrent()) return
    if (currentDiskCode !== null && isCodeTheSame(currentDiskCode, newCode)) {
      this.finishFileSave(request, currentDiskCode)
      return
    }

    // Once a newer save advances the baseline, an older acknowledgement
    // must no longer explain away an external change.
    const previousWrites =
      mode === 'outgoing' || isCodeTheSame(baseline, request.baseline)
        ? predecessors
        : []
    const diskChangedSinceLastSync =
      currentDiskCode !== null
        ? !isCodeTheSame(currentDiskCode, baseline) &&
          !previousWrites.some((write) =>
            isCodeTheSame(currentDiskCode, write.newCode)
          )
        : baseline.length > 0
    if (diskChangedSinceLastSync) {
      if (mode === 'outgoing')
        return Promise.reject(
          new Error(
            'File changed since this buffer was loaded. Outgoing edits remain in memory.'
          )
        )
      console.warn(
        'File changed on disk since last sync. Skipping save to avoid overwriting newer contents.'
      )
      if (!options.suppressConflictToast) {
        toast.error(
          'File changed on disk since this editor last synced. Save was skipped to avoid overwriting newer contents.'
        )
      }
      return
    }

    if (mode === 'current') {
      this.saveState.value = 'saving'
      this.writeCausedByAppCheckedInFileTreeFileSystemWatcher = true
      this.unwatch()
    }

    try {
      const write = { newCode }
      this.inFlightFileWrites.set(requestedPath, write)
      try {
        if (mode === 'outgoing')
          await this.textFileIO.write(requestedPath, newCode)
        else await this.write(newCode)
      } finally {
        if (this.inFlightFileWrites.get(requestedPath) === write)
          this.inFlightFileWrites.delete(requestedPath)
      }
      if (!isCurrent()) return
      this.finishFileSave(request, newCode)

      // Navigation saves leave the target file's watcher alone.
      if (mode === 'current')
        this.timeoutRewatch = setTimeout(() => {
          this.watch()
          this.timeoutRewatch = undefined
        }, 1_000)
    } catch (err: unknown) {
      // TODO: add tracing per GH issue #254 (https://github.com/KittyCAD/modeling-app/issues/254)
      if (!isCurrent()) return
      if (mode === 'outgoing') return Promise.reject(err)
      return this.reportFileSaveFailure(err, 'write', newCode)
    }
  }

  private reportFileSaveFailure(
    error: unknown,
    phase: 'read_before_write' | 'write',
    code: string
  ) {
    this.saveState.value = 'failed'
    if (phase === 'read_before_write' || !isPathNotFoundError(error))
      reportFileOperationError({
        error,
        operation: 'save_kcl_file',
        risk: 'write',
        source: 'KclManager',
        extra: {
          phase,
          hasUnsavedChanges: this.hasUnsavedLocalChanges(),
          contentLength: code.length,
        },
      })
    if (phase === 'write') {
      console.warn('error saving file', error)
      toast.error('Error saving file, please check file permissions.')
    }
    return Promise.reject(error)
  }

  private finishFileSave(request: EditorFileSaveSnapshot, code: string) {
    if (request.mode === 'outgoing') request.baseline = code
    const retained = this.fileSwitchSaves.get(request.requestedPath)
    if (
      retained &&
      (request.mode === 'outgoing'
        ? retained === request
        : retained.newCode === code)
    )
      this.fileSwitchSaves.delete(request.requestedPath)
    if (
      request.mode === 'current' ||
      (this.path === request.requestedPath && isCodeTheSame(this.code, code))
    )
      this.markFileCodeAsSynced(code)
  }

  /**
   * When the user clears `main.kcl`, seed the editor with the default KCL
   * version to prevent them from implicitly falling back to a legacy version.
   */
  private async seedDefaultKclVersionOnBlankMain(
    request: EditorFileSaveSnapshot
  ): Promise<string | undefined> {
    const { requestedPath, requestedDocumentVersion, mode } = request
    const currentCode = mode === 'outgoing' ? request.newCode : this.code
    if (!isMainKclPath(requestedPath) || currentCode.trim() !== '') return
    const wasmInstance = await this.wasmInstancePromise
    if (typeof wasmInstance === 'string') return
    if (
      mode === 'current' &&
      (requestedDocumentVersion !== this._documentVersion ||
        requestedPath !== this.path)
    )
      return
    const seeded = ensureDefaultKclVersionOnBlankMain(
      requestedPath,
      currentCode,
      wasmInstance
    )
    if (err(seeded) || seeded === currentCode) return
    // Navigation saves seed their captured buffer without editing the newly selected file.
    if (mode === 'current') {
      this.updateCodeEditor(seeded, {
        shouldExecute: true,
        shouldWriteToDisk: false,
      })
      notifyDefaultKclVersionSeeded()
    }
    return seeded
  }

  async updateEditorWithAstAndWriteToFile(
    ast: Program,
    options?: Partial<
      {
        isDeleting: boolean
        allowProgrammaticDocumentChanges: boolean
      } & UpdateCodeEditorOptions
    >
  ) {
    const requestedDocumentVersion = this._documentVersion
    const requestedUserDocumentVersion = this._userDocumentVersion
    const resolvedOptions: NonNullable<typeof options> = Object.assign(
      {
        shouldExecute: false,
        allowProgrammaticDocumentChanges: false,
      },
      options ?? {},
      { shouldWriteToDisk: true }
    )
    const hasStaleVersion = () =>
      resolvedOptions.allowProgrammaticDocumentChanges
        ? requestedUserDocumentVersion !== this._userDocumentVersion
        : requestedDocumentVersion !== this._documentVersion
    const wasmInstance = await this.wasmInstancePromise
    if (hasStaleVersion()) return

    // We clear the AST when it cannot be parsed. If we are trying to write an
    // empty AST, it's probably because of an earlier error. That's a bad state
    // to be in, and it's not going to be pretty, but at the least, let's not
    // permanently delete the user's code accidentally.
    // if you want to clear the scene, pass in the `isDeleting` option.
    if (ast.body.length === 0 && !resolvedOptions.isDeleting) return
    const newCode = recast(ast, wasmInstance)
    if (err(newCode)) return
    if (hasStaleVersion()) return
    // Test to see if we can parse the recast code, and never update the editor with bad code.
    // This should never happen ideally and should mean there is a bug in recast.
    const result = parse(newCode, wasmInstance)
    if (err(result)) {
      console.log('Recast code could not be parsed:', result, ast)
      return
    }
    if (hasStaleVersion()) return
    this.updateCodeEditor(newCode, resolvedOptions)
  }
}

function safeLSGetItem(key: string) {
  if (typeof window === 'undefined') return
  return localStorage?.getItem(key)
}
