import type { NativeContextHost } from '@src/lib/rustContext/nativeHost'
import type { WebSocketResponse } from '@kittycad/lib'

import { encode as msgpackEncode } from '@msgpack/msgpack'
import type { Configuration } from '@rust/kcl-lib/bindings/Configuration'
import type { DefaultPlanes } from '@rust/kcl-lib/bindings/DefaultPlanes'
import type {
  ApiConstraint,
  ApiFile,
  ApiFileId,
  ApiObjectId,
  ApiPoint2d,
  ApiProjectId,
  ApiVersion,
  ConstraintLabelPositionEdit,
  ExistingSegmentCtor,
  Number,
  SetProgramOutcome as RustSetProgramOutcome,
  SceneGraphDelta,
  SegmentCtor,
  SegmentDragAnchor,
  SketchCtor,
  SourceDelta,
} from '@rust/kcl-lib/bindings/FrontendApi'
import type {
  Export3dFormat,
  KclProject,
  OutputFormat3d,
} from '@rust/kcl-lib/bindings/ModelingCmd'
import type { Node } from '@rust/kcl-lib/bindings/Node'
import type { Program } from '@rust/kcl-lib/bindings/Program'
import type { ParsedExecutionSource } from '@rust/kcl-lib/bindings/ParsedExecutionSource'
import { type Context } from '@rust/kcl-wasm-lib/pkg/kcl_wasm_lib'
import { projectFsManager } from '@src/lang/std/fileSystemManager'
import type { ExecCallbacks, ExecState } from '@src/lang/wasm'
import {
  errFromErrWithOutputs,
  execStateFromRust,
  ParseResult,
} from '@src/lang/wasm'
import type { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import { EXPORT_TOAST_MESSAGES } from '@src/lib/constants'
import type ModelingAppFile from '@src/lib/modelingAppFile'
import type { DefaultPlaneStr } from '@src/lib/planes'
import { defaultPlaneStrToKey } from '@src/lib/planes'
import {
  executeKclOnEngine,
  jsAppSettings,
} from '@src/lib/settings/settingsUtils'
import { Signal as LegacySignal } from '@src/lib/signal'
import { err, reportRejection } from '@src/lib/trap'
import type { DeepPartial } from '@src/lib/types'
import { isRecord } from '@src/lib/utils'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { createNativeContext } from '@src/lib/wasmRuntime'
import type { SettingsActorType } from '@src/machines/settingsMachine'
import toast from 'react-hot-toast'

interface ProjectSnapshot {
  currentFilePath: string | null
  files: ApiFile[]
}

function exportError(cause: unknown): Error {
  if (cause instanceof Error) return cause

  let failure: unknown = cause
  if (typeof cause === 'string') {
    try {
      failure = JSON.parse(cause)
    } catch {
      // Some Wasm failures, such as invalid input, are plain messages.
    }
  }
  const message =
    isRecord(failure) && isRecord(failure.details)
      ? failure.details.msg
      : failure
  return new Error(
    typeof message === 'string' && message.trim()
      ? message
      : EXPORT_TOAST_MESSAGES.FAILED,
    { cause }
  )
}

interface PlanePublicationOwner {
  context: Context
  sessionId: string | undefined
  project: ProjectSnapshot | null
}

interface PlanePublicationReceipt {
  owner: PlanePublicationOwner
  generation: number
  planes: DefaultPlanes
}

const constructionKey = Symbol('owned RustContext')
const recoveries = new WeakMap<
  object,
  (module: Promise<ModuleType>) => Promise<void>
>()

/**
 * Named-view lifecycle contract for editor and executor refactors.
 *
 * `ExecOutcome.namedViews` contains resolved views for the program that ran.
 * Its visibility maps contain engine object UUIDs and are valid only for that
 * program's engine scene. Invalidation clears the stored value to `null`.
 *
 * Clear the stored views when:
 * - The active executing file changes.
 * - A project is opened.
 * - The editor closes.
 * - A non-mock execution fails through any of these operations:
 *   - Program execution (`execute`).
 *   - Program synchronization (`hackSetProgram`), including returned failures.
 *   - Sketch creation (`newSketch`).
 *   - Sketch deletion (`deleteSketch`).
 *   - Sketch exit (`exitSketch`).
 * - A non-mock execution result has invalid checkpoint metadata.
 *
 * Handle `ExecOutcome` values as follows:
 * - For a successful non-mock execution, store `ExecOutcome.namedViews`,
 *   including `null`.
 * - An empty `ExecOutcome.namedViews.defaultView` is a valid result.
 * - Use `ExecOutcome.namedViews` from a successful cached execution.
 * - Mock execution leaves the stored views unchanged, even if it fails.
 * - A sketch update with `ExecOutcome.namedViews === null` leaves the stored
 *   views unchanged.
 * - Ignore `ExecOutcome.namedViews` from cancelled executions.
 * - Entries in `ExecOutcome.namedViews.failures` do not invalidate:
 *   - `ExecOutcome.namedViews.defaultView`.
 *   - `ExecOutcome.namedViews.namedViews`.
 * - Editing or parsing the same file without executing it leaves the stored
 *   views unchanged.
 *
 * Any editor or executor refactor must preserve this contract.
 *
 * Regression coverage: `KclManager.spec.ts`, "KclManager resolved views".
 */
class RustContext {
  #ctxInstance: Context | null = null
  #initialization: Promise<Context> | undefined
  private contextChanged = new AbortController()
  private moduleGeneration = 0
  private destroyed = false
  private projectSnapshot: ProjectSnapshot | null = null
  private projectRevision = 0
  private restoredProjectRevision = -1
  private _defaultPlanes: DefaultPlanes | null = null
  #planePublicationReceipt: PlanePublicationReceipt | undefined
  public readonly planesCreated = new LegacySignal()
  public readonly namedViewsInvalidated = new LegacySignal()

  constructor(
    key: typeof constructionKey,
    private modulePromise: Promise<ModuleType>,
    private readonly engineCommandManager: ConnectionManager,
    public readonly settingsActor: SettingsActorType,
    private projectId = 0,
    private readonly beforeSketchInsertion?: () => Promise<void>,
    private readonly nativeHost?: NativeContextHost
  ) {
    if (key !== constructionKey) {
      // eslint-disable-next-line suggest-no-throw/suggest-no-throw
      throw new Error('RustContext must be created by its registry owner.')
    }
    recoveries.set(this, (module) => this.#replaceWasmInstance(module))
    this.#initialization = this.#createContextFromWasm(modulePromise, 0)
    void this.#initialization.catch((error: unknown) => {
      if (!this.destroyed && this.moduleGeneration === 0) reportRejection(error)
    })
  }

  get wasmInstancePromise() {
    return this.modulePromise
  }

  /** Replace a crashed runtime, never the execution cache of a live runtime. */
  async #replaceWasmInstance(
    modulePromise: Promise<ModuleType>
  ): Promise<void> {
    if (this.destroyed)
      return Promise.reject(new Error('Rust context has been destroyed.'))
    const changed = this.contextChanged
    this.contextChanged = new AbortController()
    this.modulePromise = modulePromise
    this.moduleGeneration += 1
    // Published wrappers may still be held by in-flight AST calls. Their
    // wasm-bindgen finalizer frees them after those references are released.
    this.#ctxInstance = null
    this._defaultPlanes = null
    this.#planePublicationReceipt = undefined
    this.hasOpenedProject = false
    this.restoredProjectRevision = -1
    this.#initialization = this.#createContextFromWasm(
      modulePromise,
      this.moduleGeneration
    )
    changed.abort()
    await this.#_checkContextInstance()
  }

  async #createContextFromWasm(
    modulePromise: Promise<ModuleType>,
    generation: number
  ): Promise<Context> {
    const instance = await modulePromise
    if (this.destroyed || generation !== this.moduleGeneration)
      return this.#_checkContextInstance()
    const context = this.nativeHost
      ? await this.nativeHost.create()
      : createNativeContext(
          instance,
          this.engineCommandManager,
          projectFsManager,
          undefined
        )
    if (this.nativeHost) {
      if (this.destroyed || generation !== this.moduleGeneration)
        return this.#_checkContextInstance()
      this.#ctxInstance = context
      return context
    }
    try {
      let revision: number
      do {
        revision = this.projectRevision
        const snapshot = this.projectSnapshot
        if (snapshot) {
          await context.open_project(
            this.projectId,
            JSON.stringify(snapshot.files),
            snapshot.files.find(
              (file) => file.path === snapshot.currentFilePath
            )?.id ?? -1
          )
        }
        if (this.destroyed || generation !== this.moduleGeneration) {
          this.#releaseUnpublishedContext(context)
          return this.#_checkContextInstance()
        }
        // Edits received while replay was pending belong in the replacement
        // too. Reopen only this unpublished context, never an existing model.
      } while (revision !== this.projectRevision)
      this.#ctxInstance = context
      this.restoredProjectRevision = revision
      this.hasOpenedProject = this.projectSnapshot !== null
      return context
    } catch (error) {
      this.#releaseUnpublishedContext(context)
      if (this.destroyed || generation !== this.moduleGeneration)
        return this.#_checkContextInstance()
      return Promise.reject(error)
    }
  }

  #releaseUnpublishedContext(context: Context) {
    try {
      context.free()
    } catch (error) {
      reportRejection(error)
    }
  }

  async #applyProjectChange(
    snapshot: ProjectSnapshot | null,
    revision: number,
    apply: (context: Context) => Promise<void>
  ): Promise<boolean> {
    return await this.withContext(async (context) => {
      if (snapshot !== this.projectSnapshot) return false
      if (snapshot && revision <= this.restoredProjectRevision)
        return this.hasOpenedProject
      await apply(context)
      return context === this.#ctxInstance && snapshot === this.projectSnapshot
    })
  }

  public hasOpenedProject = false

  /** Project lifecycle method for WASM, setting up initial snapshot of project */
  async sendOpenProject(currentFilePath: string | null, kclFiles: ApiFile[]) {
    this.namedViewsInvalidated.dispatch()
    const snapshot = {
      currentFilePath,
      files: kclFiles.map((file) => ({ ...file })),
    }
    this.projectSnapshot = snapshot
    this.hasOpenedProject = false
    const applied = await this.#applyProjectChange(
      snapshot,
      ++this.projectRevision,
      (context) =>
        context.open_project(
          this.projectId,
          JSON.stringify(snapshot.files),
          snapshot.files.find((file) => file.path === currentFilePath)?.id ?? -1
        )
    )
    if (applied) this.hasOpenedProject = true
  }

  /** The current project source, including edits awaiting registration in Wasm. */
  get projectSourceFiles(): readonly Readonly<ApiFile>[] {
    return this.projectSnapshot?.files ?? []
  }

  /** Helper to verify the state on the WASM side, useful for testing */
  async getProjectState() {
    return await this.withContext(async (context) => {
      return context.get_project(this.projectId)
    })
  }

  /** Helper to verify the state on the WASM side, useful for testing */
  async getFileState(fileId: number) {
    return await this.withContext(async (context) => {
      return context.get_file(this.projectId, fileId)
    })
  }

  async sendAddFile(file: ApiFile) {
    const snapshot = this.projectSnapshot
    const ownedFile = { ...file }
    if (snapshot)
      snapshot.files = [
        ...snapshot.files.filter((current) => current.id !== file.id),
        ownedFile,
      ]
    await this.#applyProjectChange(
      snapshot,
      ++this.projectRevision,
      (context) => context.add_file(this.projectId, JSON.stringify(ownedFile))
    )
  }

  async sendUpdateFile(fileId: number, code: string) {
    const snapshot = this.projectSnapshot
    if (!snapshot && (!this.nativeHost || !this.hasOpenedProject)) return
    if (snapshot)
      snapshot.files = snapshot.files.map((file) =>
        file.id === fileId ? { ...file, text: code } : file
      )
    await this.#applyProjectChange(
      snapshot,
      ++this.projectRevision,
      (context) => context.update_file(this.projectId, fileId, code)
    )
  }

  async sendRemoveFile(fileId: number) {
    const snapshot = this.projectSnapshot
    if (snapshot)
      snapshot.files = snapshot.files.filter((file) => file.id !== fileId)
    await this.#applyProjectChange(
      snapshot,
      ++this.projectRevision,
      (context) => context.remove_file(this.projectId, fileId)
    )
  }

  get usesEngineKclExecution() {
    return this.#ctxInstance?.usesEngineExecution?.() ?? false
  }

  /** Execute a program. */
  async execute(
    node: Node<Program>,
    settings: DeepPartial<Configuration>,
    path?: string,
    callbacks?: ExecCallbacks,
    source?: string
  ): Promise<ExecState> {
    return await this.withContext(async (instance) => {
      const planeOwner = this.#capturePlaneOwner(instance)
      const executionContext = callbacks
        ? instance.cloneWithExecuteCallbacks(callbacks)
        : instance

      try {
        const result: SceneGraphDelta = await executionContext.execute(
          JSON.stringify(node),
          path,
          JSON.stringify(settings),
          this.engineCommandManager.geometryOnly &&
            executeKclOnEngine(settings),
          source
        )
        const outcome = execStateFromRust(result.exec_outcome)

        // Set the default planes, safe to call after execute.
        this.setDefaultPlanes(
          outcome.defaultPlanes,
          outcome.engineSceneGeneration,
          planeOwner
        )

        // Return the result.
        return outcome
      } catch (e: any) {
        this.namedViewsInvalidated.dispatch()
        const err = errFromErrWithOutputs(e)
        this.setDefaultPlanes(
          err.defaultPlanes,
          err.engineSceneGeneration,
          planeOwner
        )
        return Promise.reject(err)
      }
    })
  }

  /** Execute a program with in mock mode. */
  async executeMock(
    node: Node<Program>,
    settings: DeepPartial<Configuration>,
    path?: string,
    usePrevMemory?: boolean,
    callbacks?: ExecCallbacks
  ): Promise<ExecState> {
    return await this.withContext(async (instance) => {
      const planeOwner = this.#capturePlaneOwner(instance)
      const executionContext = callbacks
        ? instance.cloneWithExecuteCallbacks(callbacks)
        : instance

      if (usePrevMemory === undefined) {
        usePrevMemory = true
      }

      try {
        const result = await executionContext.executeMock(
          JSON.stringify(node),
          path,
          JSON.stringify(settings),
          usePrevMemory
        )
        const outcome = execStateFromRust(result)
        this.setDefaultPlanes(
          outcome.defaultPlanes,
          outcome.engineSceneGeneration,
          planeOwner
        )
        return outcome
      } catch (e: any) {
        const err = errFromErrWithOutputs(e)
        this.setDefaultPlanes(
          err.defaultPlanes,
          err.engineSceneGeneration,
          planeOwner
        )
        return Promise.reject(err)
      }
    })
  }

  /** Parse the active entry point. Rust owns scene/cache behavior for invalid files. */
  async parseForExecution(
    code: string,
    settings: DeepPartial<Configuration>,
    path?: string
  ): Promise<ParseResult | Error> {
    return await this.withContext(async (instance) => {
      const planeOwner = this.#capturePlaneOwner(instance)
      try {
        const parsed: ParsedExecutionSource = await instance.parseForExecution(
          code,
          JSON.stringify(settings),
          path
        )
        this.setDefaultPlanes(
          parsed.default_planes,
          parsed.engine_scene_generation,
          planeOwner
        )
        return new ParseResult(
          parsed.program?.ast ?? null,
          parsed.program?.kcl_version ?? null,
          parsed.issues.filter((issue) => issue.severity !== 'Warning'),
          parsed.issues.filter((issue) => issue.severity === 'Warning')
        )
      } catch (error) {
        const failure = errFromErrWithOutputs(error)
        this.setDefaultPlanes(
          failure.defaultPlanes,
          failure.engineSceneGeneration,
          planeOwner
        )
        return failure
      }
    })
  }

  /** Evaluate an input expression with the current Rust model's settings. */
  async evaluateExpression(node: Node<Program>): Promise<ExecState> {
    return await this.withContext(async (instance) => {
      try {
        const result = await instance.evaluateExpression(
          JSON.stringify(node),
          JSON.stringify(jsAppSettings(this.settingsActor))
        )
        return execStateFromRust(result)
      } catch (e: any) {
        return Promise.reject(errFromErrWithOutputs(e))
      }
    })
  }

  /** Export a scene to a file. */
  async export(
    format: DeepPartial<OutputFormat3d>,
    settings: DeepPartial<Configuration>,
    toastId?: string
  ): Promise<ModelingAppFile[] | undefined> {
    try {
      return await this.withContext(async (instance) => {
        return await instance.export(
          JSON.stringify(format),
          JSON.stringify(settings)
        )
      })
    } catch (cause) {
      const error = exportError(cause)
      if (!toastId) return Promise.reject(error)
      toast.error(error.message, { id: toastId })
    }
  }

  /** Export a KCL project to a SolidWorks part. */
  async exportSolidWorks(
    format: Extract<Export3dFormat, { type: 'sldprt' }>,
    settings: DeepPartial<Configuration>,
    kclSource: KclProject
  ): Promise<ModelingAppFile[]> {
    return await this.withContext(async (instance) => {
      try {
        const files: ModelingAppFile[] = await instance.export(
          JSON.stringify(format),
          JSON.stringify(settings),
          JSON.stringify(kclSource)
        )
        if (files.length === 0) {
          return Promise.reject(new Error('The export returned no files.'))
        }
        return files
      } catch (cause) {
        return Promise.reject(exportError(cause))
      }
    })
  }

  /**
   * Wait for all modeling commands sent to the engine
   */
  async waitForAllEngineModelingCommands() {
    await this.engineCommandManager.waitForAllModelingCommands()
  }

  get defaultPlanes() {
    return this._defaultPlanes
  }

  /** The executor opened this borrowed native project; adopt its file/plane readiness without opening a second project. */
  async adoptExecutedProject(
    planes: DefaultPlanes | null,
    generation: number | null | undefined
  ) {
    const context = await this.#_checkContextInstance()
    if (this.destroyed) return
    this.hasOpenedProject = true
    this.setDefaultPlanes(planes, generation, this.#capturePlaneOwner(context))
  }

  #capturePlaneOwner(context: Context): PlanePublicationOwner {
    return {
      context,
      sessionId: this.engineCommandManager.engineSessionId,
      // File edits retain this snapshot; opening a project replaces its owner.
      project: this.projectSnapshot,
    }
  }

  /** Notify visibility consumers only for a new Rust-owned scene receipt. */
  private setDefaultPlanes(
    planes: DefaultPlanes | null,
    generation: number | null | undefined,
    owner: PlanePublicationOwner
  ) {
    if (
      this.destroyed ||
      owner.context !== this.#ctxInstance ||
      owner.sessionId !== this.engineCommandManager.engineSessionId ||
      owner.project !== this.projectSnapshot
    )
      return

    const previous = this.#planePublicationReceipt
    const sameOwner =
      previous &&
      previous.owner.context === owner.context &&
      previous.owner.sessionId === owner.sessionId &&
      previous.owner.project === owner.project
    if (sameOwner && generation != null && generation < previous.generation)
      return

    this._defaultPlanes = planes
    if (!planes || generation == null) {
      // Unknown provenance cannot justify suppressing a required replay.
      this.#planePublicationReceipt = undefined
      if (planes) this.planesCreated.dispatch()
      return
    }
    if (
      sameOwner &&
      generation === previous.generation &&
      planes.xy === previous.planes.xy &&
      planes.xz === previous.planes.xz &&
      planes.yz === previous.planes.yz &&
      planes.negXy === previous.planes.negXy &&
      planes.negXz === previous.planes.negXz &&
      planes.negYz === previous.planes.negYz
    )
      return

    this.#planePublicationReceipt = {
      owner,
      generation,
      planes: { ...planes },
    }
    this.planesCreated.dispatch()
  }

  getDefaultPlaneId(name: DefaultPlaneStr): string | Error {
    const key = defaultPlaneStrToKey(name)
    if (!this.defaultPlanes) {
      return new Error('Default planes not initialized')
    } else if (err(key)) {
      return key
    }
    return this.defaultPlanes[key]
  }

  /** Send a response back to the rust side, that we got back from the engine. */
  async sendResponse(response: WebSocketResponse): Promise<void> {
    const deliver = async () => {
      const instance = await this.#_checkContextInstance()

      try {
        const serialized = msgpackEncode(response)
        await instance.sendResponse(serialized)
      } catch (e: any) {
        const err = errFromErrWithOutputs(e)
        return Promise.reject(err)
      }
    }
    return this.nativeHost
      ? this.nativeHost.deliverResponse(deliver)
      : deliver()
  }

  /**
   * Temporary hack. Set the program AST used by the frontend layer of the API
   * and execute it with a real engine so that state is updated and ready for
   * the next API call.
   */
  async hackSetProgram(
    program_ast: Node<Program>,
    settings: DeepPartial<Configuration>,
    source?: string
  ): Promise<SetProgramOutcome> {
    return await this.withContext(async (instance) => {
      try {
        const result: RustSetProgramOutcome & {
          checkpointId?: bigint | number | null
        } = await instance.hack_set_program(
          JSON.stringify(program_ast),
          JSON.stringify(settings),
          source
        )
        if (result.type !== 'Success') {
          this.namedViewsInvalidated.dispatch()
          return result
        }

        const checkpointId = normalizeSketchCheckpointId(result.checkpointId)
        if (checkpointId instanceof Error) {
          this.namedViewsInvalidated.dispatch()
          return Promise.reject(checkpointId)
        }

        return {
          ...result,
          checkpointId,
        }
      } catch (e: any) {
        this.namedViewsInvalidated.dispatch()
        const err = errFromErrWithOutputs(e)
        return Promise.reject(err)
      }
    })
  }

  /**
   * Execute the sketch in mock mode, without changing anything. This is
   * useful after editing segments, and the user releases the mouse button.
   */
  async sketchExecuteMock(
    version: ApiVersion,
    sketch: ApiObjectId
  ): Promise<SketchMutationResult> {
    return await this.withContext(async (instance) => {
      try {
        const result: {
          sourceDelta: SourceDelta
          sceneGraphDelta: SceneGraphDelta
          checkpointId?: number | null
        } = await instance.sketch_execute_mock(
          JSON.stringify(version),
          JSON.stringify(sketch),
          JSON.stringify(jsAppSettings(this.settingsActor))
        )
        const checkpointId = normalizeSketchCheckpointId(result.checkpointId)
        if (checkpointId instanceof Error) {
          return Promise.reject(checkpointId)
        }
        return {
          kclSource: result.sourceDelta,
          sceneGraphDelta: result.sceneGraphDelta,
          checkpointId,
        }
      } catch (e: any) {
        const err = errFromErrWithOutputs(e)
        return Promise.reject(err)
      }
    })
  }

  /** Call once before a tool first generates source, never between draft mutations. */
  async prepareForSketchInsertion() {
    await this.beforeSketchInsertion?.()
  }

  /** Add a new sketch and enter sketch mode. */
  async newSketch(
    project: ApiProjectId,
    file: ApiFileId,
    version: ApiVersion,
    sketchArgs: SketchCtor
  ): Promise<NewSketchResult> {
    return await this.withContext(async (instance) => {
      try {
        const result: {
          sourceDelta: SourceDelta
          sceneGraphDelta: SceneGraphDelta
          sketchId: ApiObjectId
          checkpointId?: number | null
        } = await instance.new_sketch(
          JSON.stringify(project),
          JSON.stringify(file),
          JSON.stringify(version),
          JSON.stringify(sketchArgs),
          JSON.stringify(jsAppSettings(this.settingsActor))
        )
        const checkpointId = normalizeSketchCheckpointId(result.checkpointId)
        if (checkpointId instanceof Error) {
          this.namedViewsInvalidated.dispatch()
          return Promise.reject(checkpointId)
        }
        return {
          kclSource: result.sourceDelta,
          sceneGraphDelta: result.sceneGraphDelta,
          sketchId: result.sketchId,
          checkpointId,
        }
      } catch (e: any) {
        this.namedViewsInvalidated.dispatch()
        const err = errFromErrWithOutputs(e)
        return Promise.reject(err)
      }
    })
  }

  /** Enter sketch mode for an existing sketch. */
  async editSketch(
    project: ApiProjectId,
    file: ApiFileId,
    version: ApiVersion,
    sketch: ApiObjectId
  ): Promise<EditSketchResult> {
    return await this.withContext(async (instance) => {
      try {
        const result: {
          sceneGraphDelta: SceneGraphDelta
          checkpointId?: number | null
        } = await instance.edit_sketch(
          JSON.stringify(project),
          JSON.stringify(file),
          JSON.stringify(version),
          JSON.stringify(sketch),
          JSON.stringify(jsAppSettings(this.settingsActor))
        )
        const checkpointId = normalizeSketchCheckpointId(result.checkpointId)
        if (checkpointId instanceof Error) {
          return Promise.reject(checkpointId)
        }
        return {
          sceneGraphDelta: result.sceneGraphDelta,
          checkpointId,
        }
      } catch (e: any) {
        const err = errFromErrWithOutputs(e)
        return Promise.reject(err)
      }
    })
  }

  /** Exit sketch mode. */
  async exitSketch(
    version: ApiVersion,
    sketch: ApiObjectId
  ): Promise<SceneGraphDelta> {
    return await this.withContext(async (instance) => {
      try {
        const result: SceneGraphDelta = await instance.exit_sketch(
          JSON.stringify(version),
          JSON.stringify(sketch),
          JSON.stringify(jsAppSettings(this.settingsActor))
        )
        return result
      } catch (e: any) {
        this.namedViewsInvalidated.dispatch()
        const err = errFromErrWithOutputs(e)
        return Promise.reject(err)
      }
    })
  }

  /** Delete a sketch. */
  async deleteSketch(
    version: ApiVersion,
    sketch: ApiObjectId,
    settings: DeepPartial<Configuration>
  ): Promise<{
    kclSource: SourceDelta
    sceneGraphDelta: SceneGraphDelta
  }> {
    return await this.withContext(async (instance) => {
      try {
        const result: [SourceDelta, SceneGraphDelta] =
          await instance.delete_sketch(
            JSON.stringify(version),
            JSON.stringify(sketch),
            JSON.stringify(settings)
          )
        return {
          kclSource: result[0],
          sceneGraphDelta: result[1],
        }
      } catch (e: any) {
        this.namedViewsInvalidated.dispatch()
        const err = errFromErrWithOutputs(e)
        return Promise.reject(err)
      }
    })
  }

  /** Add a segment to a sketch. */
  async addSegment(
    version: ApiVersion,
    sketch: ApiObjectId,
    segment: SegmentCtor,
    label: string | undefined,
    settings: DeepPartial<Configuration>,
    createCheckpoint = false
  ): Promise<SketchMutationResult> {
    return await this.withContext(async (instance) => {
      try {
        const result: {
          sourceDelta: SourceDelta
          sceneGraphDelta: SceneGraphDelta
          checkpointId?: number | null
        } = await instance.add_segment(
          JSON.stringify(version),
          JSON.stringify(sketch),
          JSON.stringify(segment),
          label,
          JSON.stringify(settings),
          createCheckpoint
        )
        const checkpointId = normalizeSketchCheckpointId(result.checkpointId)
        if (checkpointId instanceof Error) {
          return Promise.reject(checkpointId)
        }
        return {
          kclSource: result.sourceDelta,
          sceneGraphDelta: result.sceneGraphDelta,
          checkpointId,
        }
      } catch (e: any) {
        const err = errFromErrWithOutputs(e)
        return Promise.reject(err)
      }
    })
  }

  async previewSketchDrag(
    sketch: ApiObjectId,
    segments: ExistingSegmentCtor[],
    anchors: ApiObjectId[],
    bodyAnchors: SegmentDragAnchor[]
  ): Promise<Pick<
    SketchMutationResult,
    'kclSource' | 'sceneGraphDelta'
  > | null> {
    return this.withContext(async (instance) => {
      const preview: [SourceDelta, SceneGraphDelta] | null =
        await instance.previewSketchDrag(
          sketch,
          JSON.stringify(segments),
          JSON.stringify(anchors),
          JSON.stringify(bodyAnchors)
        )
      return preview && { kclSource: preview[0], sceneGraphDelta: preview[1] }
    })
  }

  async previewConstraintLabelDrag(
    sketch: ApiObjectId,
    constraint: ApiObjectId,
    position: ApiPoint2d<Number>
  ): Promise<Pick<
    SketchMutationResult,
    'kclSource' | 'sceneGraphDelta'
  > | null> {
    return this.withContext(async (instance) => {
      const preview: [SourceDelta, SceneGraphDelta] | null =
        await instance.previewConstraintLabelDrag(
          sketch,
          constraint,
          JSON.stringify(position)
        )
      return preview && { kclSource: preview[0], sceneGraphDelta: preview[1] }
    })
  }

  /** Preview endpoint edits with the solver prepared for this gesture. */
  async previewPreparedPointDrag(
    gestureId: string,
    sketch: ApiObjectId,
    segments: ExistingSegmentCtor[],
    anchorIds: ApiObjectId[],
    settings: DeepPartial<Configuration>,
    bodyAnchors?: SegmentDragAnchor[]
  ): Promise<{
    kclSource: SourceDelta
    sceneGraphDelta: SceneGraphDelta
  } | null> {
    return await this.withContext(async (instance) => {
      if (typeof instance.previewPreparedPointDrag !== 'function') return null
      const result: [SourceDelta, SceneGraphDelta] | null =
        await instance.previewPreparedPointDrag(
          gestureId,
          sketch,
          JSON.stringify(segments),
          JSON.stringify(anchorIds),
          JSON.stringify(settings),
          bodyAnchors && JSON.stringify(bodyAnchors)
        )
      return result && { kclSource: result[0], sceneGraphDelta: result[1] }
    })
  }

  /** Commit an eligible prepared drag using the engine's retained sketch. */
  async commitPreparedPointDragOnEngine(
    gestureId: string,
    sketch: ApiObjectId,
    segments: ExistingSegmentCtor[],
    anchorIds: ApiObjectId[],
    settings: DeepPartial<Configuration>,
    bodyAnchors?: SegmentDragAnchor[],
    labelEdits?: ConstraintLabelPositionEdit[]
  ): Promise<SketchMutationResult | null> {
    return await this.withContext(async (instance) => {
      const result: {
        sourceDelta: SourceDelta
        sceneGraphDelta: SceneGraphDelta
        checkpointId?: number | null
      } | null = await instance.commitPreparedPointDragOnEngine(
        gestureId,
        sketch,
        JSON.stringify(segments),
        JSON.stringify(anchorIds),
        JSON.stringify(settings),
        bodyAnchors && JSON.stringify(bodyAnchors),
        labelEdits && JSON.stringify(labelEdits)
      )
      if (!result) return null
      const checkpointId = normalizeSketchCheckpointId(result.checkpointId)
      if (checkpointId instanceof Error) return Promise.reject(checkpointId)
      return {
        kclSource: result.sourceDelta,
        sceneGraphDelta: result.sceneGraphDelta,
        checkpointId,
      }
    })
  }

  /** Edit segments and optional constraint label positions in one sketch execution. */
  async editSegments(
    version: ApiVersion,
    sketch: ApiObjectId,
    segments: ExistingSegmentCtor[],
    settings: DeepPartial<Configuration>,
    createCheckpoint = false,
    anchorSegmentIds?: ApiObjectId[],
    commitSolverResults = true,
    dragAnchors: SegmentDragAnchor[] = [],
    constraintLabelEdits: ConstraintLabelPositionEdit[] = [],
    commitDragPose = false
  ): Promise<SketchMutationResult> {
    return await this.withContext(async (instance) => {
      try {
        if (!commitSolverResults && createCheckpoint) {
          return Promise.reject(
            new Error('Preview segment edits cannot create sketch checkpoints')
          )
        }

        const result: {
          sourceDelta: SourceDelta
          sceneGraphDelta: SceneGraphDelta
          checkpointId?: number | null
        } = await instance.edit_segments(
          JSON.stringify(version),
          JSON.stringify(sketch),
          JSON.stringify(segments),
          JSON.stringify(settings),
          createCheckpoint,
          JSON.stringify(anchorSegmentIds ?? null),
          JSON.stringify(dragAnchors),
          commitSolverResults,
          JSON.stringify(constraintLabelEdits),
          commitDragPose
        )
        const checkpointId = normalizeSketchCheckpointId(result.checkpointId)
        if (checkpointId instanceof Error) {
          return Promise.reject(checkpointId)
        }
        return {
          kclSource: result.sourceDelta,
          sceneGraphDelta: result.sceneGraphDelta,
          checkpointId,
        }
      } catch (e: any) {
        const err = errFromErrWithOutputs(e)
        return Promise.reject(err)
      }
    })
  }

  /** Delete objects in a sketch. */
  async deleteObjects(
    version: ApiVersion,
    sketch: ApiObjectId,
    constraintIds: ApiObjectId[],
    segmentIds: ApiObjectId[],
    settings: DeepPartial<Configuration>,
    createCheckpoint = false
  ): Promise<SketchMutationResult> {
    return await this.withContext(async (instance) => {
      try {
        const result: {
          sourceDelta: SourceDelta
          sceneGraphDelta: SceneGraphDelta
          checkpointId?: number | null
        } = await instance.delete_objects(
          JSON.stringify(version),
          JSON.stringify(sketch),
          JSON.stringify(constraintIds),
          JSON.stringify(segmentIds),
          JSON.stringify(settings),
          createCheckpoint
        )
        const checkpointId = normalizeSketchCheckpointId(result.checkpointId)
        if (checkpointId instanceof Error) {
          return Promise.reject(checkpointId)
        }
        return {
          kclSource: result.sourceDelta,
          sceneGraphDelta: result.sceneGraphDelta,
          checkpointId,
        }
      } catch (e: any) {
        const err = errFromErrWithOutputs(e)
        return Promise.reject(err)
      }
    })
  }

  /** Add a constraint to a sketch. */
  async addConstraint(
    version: ApiVersion,
    sketch: ApiObjectId,
    constraint: ApiConstraint,
    settings: DeepPartial<Configuration>,
    createCheckpoint = false
  ): Promise<SketchMutationResult> {
    return await this.withContext(async (instance) => {
      try {
        const result: {
          sourceDelta: SourceDelta
          sceneGraphDelta: SceneGraphDelta
          checkpointId?: number | null
        } = await instance.add_constraint(
          JSON.stringify(version),
          JSON.stringify(sketch),
          JSON.stringify(constraint),
          JSON.stringify(settings),
          createCheckpoint
        )
        const checkpointId = normalizeSketchCheckpointId(result.checkpointId)
        if (checkpointId instanceof Error) {
          return Promise.reject(checkpointId)
        }
        return {
          kclSource: result.sourceDelta,
          sceneGraphDelta: result.sceneGraphDelta,
          checkpointId,
        }
      } catch (e: any) {
        const err = errFromErrWithOutputs(e)
        return Promise.reject(err)
      }
    })
  }

  /** Edit a constraint value in a sketch. */
  async editConstraintValue(
    version: ApiVersion,
    sketch: ApiObjectId,
    constraintId: ApiObjectId,
    valueExpression: string,
    settings: DeepPartial<Configuration>,
    createCheckpoint = false
  ): Promise<SketchMutationResult> {
    return await this.withContext(async (instance) => {
      try {
        const result: {
          sourceDelta: SourceDelta
          sceneGraphDelta: SceneGraphDelta
          checkpointId?: number | null
        } = await instance.edit_constraint_value(
          JSON.stringify(version),
          JSON.stringify(sketch),
          JSON.stringify(constraintId),
          valueExpression,
          JSON.stringify(settings),
          createCheckpoint
        )
        const checkpointId = normalizeSketchCheckpointId(result.checkpointId)
        if (checkpointId instanceof Error) {
          return Promise.reject(checkpointId)
        }
        return {
          kclSource: result.sourceDelta,
          sceneGraphDelta: result.sceneGraphDelta,
          checkpointId,
        }
      } catch (e: any) {
        const err = errFromErrWithOutputs(e)
        return Promise.reject(err)
      }
    })
  }

  async editAngleConstraint(
    version: ApiVersion,
    sketch: ApiObjectId,
    constraintId: ApiObjectId,
    constraint: Extract<ApiConstraint, { type: 'Angle' }>,
    settings: DeepPartial<Configuration>,
    createCheckpoint = false,
    commitSolverResults = true
  ): Promise<SketchMutationResult> {
    return this.withContext(async (context) => {
      const instance = context as ContextWithAngleConstraintEdit

      try {
        if (!commitSolverResults && createCheckpoint) {
          return Promise.reject(
            new Error('Preview angle edits cannot create sketch checkpoints')
          )
        }

        const result = await instance.edit_angle_constraint(
          JSON.stringify(version),
          JSON.stringify(sketch),
          JSON.stringify(constraintId),
          JSON.stringify(constraint),
          JSON.stringify(settings),
          createCheckpoint,
          commitSolverResults
        )
        const checkpointId = normalizeSketchCheckpointId(result.checkpointId)
        if (checkpointId instanceof Error) {
          return Promise.reject(checkpointId)
        }
        return {
          kclSource: result.sourceDelta,
          sceneGraphDelta: result.sceneGraphDelta,
          checkpointId,
        }
      } catch (e: any) {
        const err = errFromErrWithOutputs(e)
        return Promise.reject(err)
      }
    })
  }

  async editDistanceConstraint(
    version: ApiVersion,
    sketch: ApiObjectId,
    constraintId: ApiObjectId,
    constraint: Extract<
      ApiConstraint,
      { type: 'Distance' | 'HorizontalDistance' | 'VerticalDistance' }
    >,
    settings: DeepPartial<Configuration>,
    createCheckpoint = false,
    commitSolverResults = true
  ): Promise<SketchMutationResult> {
    return this.withContext(async (context) => {
      const instance = context as ContextWithDistanceConstraintEdit

      try {
        if (!commitSolverResults && createCheckpoint) {
          return Promise.reject(
            new Error('Preview distance edits cannot create sketch checkpoints')
          )
        }

        const result = await instance.edit_distance_constraint(
          JSON.stringify(version),
          JSON.stringify(sketch),
          JSON.stringify(constraintId),
          JSON.stringify(constraint),
          JSON.stringify(settings),
          createCheckpoint,
          commitSolverResults
        )
        const checkpointId = normalizeSketchCheckpointId(result.checkpointId)
        if (checkpointId instanceof Error) {
          return Promise.reject(checkpointId)
        }
        return {
          kclSource: result.sourceDelta,
          sceneGraphDelta: result.sceneGraphDelta,
          checkpointId,
        }
      } catch (e: any) {
        const err = errFromErrWithOutputs(e)
        return Promise.reject(err)
      }
    })
  }

  async editDistanceConstraintLabelPosition(
    version: ApiVersion,
    sketch: ApiObjectId,
    constraintId: ApiObjectId,
    labelPosition: ApiPoint2d<Number>,
    settings: DeepPartial<Configuration>,
    createCheckpoint = false,
    anchorSegmentIds: ApiObjectId[] = [],
    commitSolverResults = true
  ): Promise<SketchMutationResult> {
    return await this.withContext(async (instance) => {
      try {
        if (!commitSolverResults && createCheckpoint) {
          return Promise.reject(
            new Error('Preview label edits cannot create sketch checkpoints')
          )
        }

        const result: {
          sourceDelta: SourceDelta
          sceneGraphDelta: SceneGraphDelta
          checkpointId?: number | null
        } = await instance.edit_distance_constraint_label_position(
          JSON.stringify(version),
          JSON.stringify(sketch),
          JSON.stringify(constraintId),
          JSON.stringify(labelPosition),
          JSON.stringify(settings),
          createCheckpoint,
          JSON.stringify(anchorSegmentIds),
          commitSolverResults
        )
        const checkpointId = normalizeSketchCheckpointId(result.checkpointId)
        if (checkpointId instanceof Error) {
          return Promise.reject(checkpointId)
        }
        return {
          kclSource: result.sourceDelta,
          sceneGraphDelta: result.sceneGraphDelta,
          checkpointId,
        }
      } catch (e: any) {
        const err = errFromErrWithOutputs(e)
        return Promise.reject(err)
      }
    })
  }

  /** Chain a segment to a previous segment by adding it and creating a coincident constraint. */
  async chainSegment(
    version: ApiVersion,
    sketch: ApiObjectId,
    previousSegmentEndPointId: ApiObjectId,
    segment: SegmentCtor,
    label: string | undefined,
    settings: DeepPartial<Configuration>,
    createCheckpoint = false
  ): Promise<SketchMutationResult> {
    return await this.withContext(async (instance) => {
      try {
        const result: {
          sourceDelta: SourceDelta
          sceneGraphDelta: SceneGraphDelta
          checkpointId?: number | null
        } = await instance.chain_segment(
          JSON.stringify(version),
          JSON.stringify(sketch),
          JSON.stringify(previousSegmentEndPointId),
          JSON.stringify(segment),
          label,
          JSON.stringify(settings),
          createCheckpoint
        )
        const checkpointId = normalizeSketchCheckpointId(result.checkpointId)
        if (checkpointId instanceof Error) {
          return Promise.reject(checkpointId)
        }
        return {
          kclSource: result.sourceDelta,
          sceneGraphDelta: result.sceneGraphDelta,
          checkpointId,
        }
      } catch (e: any) {
        const err = errFromErrWithOutputs(e)
        return Promise.reject(err)
      }
    })
  }

  async restoreSketchCheckpoint(
    checkpointId: number
  ): Promise<RestoreSketchCheckpointResult> {
    return await this.withContext(async (instance) => {
      try {
        const result: {
          sourceDelta: SourceDelta
          sceneGraphDelta: SceneGraphDelta
        } = await instance.restore_sketch_checkpoint(
          JSON.stringify(checkpointId),
          JSON.stringify(jsAppSettings(this.settingsActor))
        )
        return {
          kclSource: result.sourceDelta,
          sceneGraphDelta: result.sceneGraphDelta,
        }
      } catch (e: any) {
        const err = { message: e }
        return Promise.reject(err)
      }
    })
  }

  async clearSketchCheckpoints(): Promise<void> {
    return await this.withContext(async (instance) => {
      try {
        await instance.clear_sketch_checkpoints()
      } catch (e: any) {
        const err = { message: e }
        return Promise.reject(err)
      }
    })
  }

  /** Execute trim operations on a sketch. Runs the full trim loop in Rust. */
  async executeTrim(
    version: ApiVersion,
    sketch: ApiObjectId,
    points: Array<[number, number]>,
    settings: DeepPartial<Configuration>
  ): Promise<{
    kclSource: SourceDelta
    sceneGraphDelta: SceneGraphDelta
    operationsPerformed: boolean
    checkpointId?: number | null
  }> {
    return await this.withContext(async (instance) => {
      try {
        // Flatten array of [x, y] tuples into a Float64Array [x1, y1, x2, y2, ...]
        // wasm-bindgen expects a typed array for Vec<f64>
        const flattenedPoints = new Float64Array(points.flat())

        const result: {
          source_delta: SourceDelta
          scene_graph_delta: SceneGraphDelta
          operations_performed: boolean
          checkpoint_id?: number | null
        } = await instance.execute_trim(
          JSON.stringify(version),
          JSON.stringify(sketch),
          flattenedPoints,
          JSON.stringify(settings)
        )
        const checkpointId = normalizeSketchCheckpointId(result.checkpoint_id)
        if (checkpointId instanceof Error) {
          return Promise.reject(checkpointId)
        }
        return {
          kclSource: result.source_delta,
          sceneGraphDelta: result.scene_graph_delta,
          operationsPerformed: result.operations_performed,
          checkpointId,
        }
      } catch (e: any) {
        const err = errFromErrWithOutputs(e)
        return Promise.reject(err)
      }
    })
  }

  /** Helper to check if context instance exists */
  /** Borrowed operations share the scene's queue, including result conversion. */
  private withContext<T>(work: (context: Context) => Promise<T>): Promise<T> {
    const run = async () => {
      const context = await this.#_checkContextInstance()
      if (this.destroyed)
        return Promise.reject(new Error('Rust context has been destroyed.'))
      return work(context)
    }
    return this.nativeHost ? this.nativeHost.run(run) : run()
  }

  async #_checkContextInstance(): Promise<Context> {
    while (!this.destroyed) {
      if (this.#ctxInstance) return this.#ctxInstance
      const initialization = this.#initialization
      if (!initialization) break
      const signal = this.contextChanged.signal
      const changed = Promise.withResolvers<null>()
      const onChanged = () => changed.resolve(null)
      signal.addEventListener('abort', onChanged, { once: true })
      try {
        const context = await Promise.race([initialization, changed.promise])
        if (context && initialization === this.#initialization) return context
      } catch (error) {
        if (initialization === this.#initialization && !this.destroyed)
          return Promise.reject(error)
      } finally {
        signal.removeEventListener('abort', onChanged)
      }
    }
    return Promise.reject(new Error('Rust context has been destroyed.'))
  }

  /** Clean up resources */
  destroy() {
    this.destroyed = true
    this.moduleGeneration += 1
    this.#ctxInstance = null
    this.#initialization = undefined
    this.projectSnapshot = null
    this._defaultPlanes = null
    this.#planePublicationReceipt = undefined
    this.hasOpenedProject = false
    this.contextChanged.abort()
  }
}

export type { RustContext as default }

export function createRustContext(
  module: Promise<ModuleType>,
  manager: ConnectionManager,
  settings: SettingsActorType,
  projectId = 0,
  beforeSketchInsertion?: () => Promise<void>,
  nativeHost?: NativeContextHost
): RustContext {
  return new RustContext(
    constructionKey,
    module,
    manager,
    settings,
    projectId,
    beforeSketchInsertion,
    nativeHost
  )
}

/** Privileged crash recovery; ordinary context users never receive this capability. */
export function recoverRustContext(
  owner: object,
  module: Promise<ModuleType>
): Promise<void> {
  const recover = recoveries.get(owner)
  return recover
    ? recover(module)
    : Promise.reject(new Error('Cannot recover an unowned RustContext.'))
}

function normalizeSketchCheckpointId(
  checkpointId: bigint | number | null | undefined
): number | null | undefined | Error {
  if (checkpointId == null) return checkpointId
  if (typeof checkpointId === 'number') return checkpointId

  const normalized = Number(checkpointId)
  if (!Number.isSafeInteger(normalized)) {
    return new Error(
      `Sketch checkpoint id is outside the safe integer range: ${checkpointId.toString()}`
    )
  }

  return normalized
}

type SketchMutationResult = {
  kclSource: SourceDelta
  sceneGraphDelta: SceneGraphDelta
  checkpointId?: number | null
}

type ContextWithAngleConstraintEdit = Context & {
  edit_angle_constraint(
    versionJson: string,
    sketchJson: string,
    constraintIdJson: string,
    constraintJson: string,
    settings: string,
    createCheckpoint: boolean,
    commitSolverResults: boolean
  ): Promise<{
    sourceDelta: SourceDelta
    sceneGraphDelta: SceneGraphDelta
    checkpointId?: number | null
  }>
}

type ContextWithDistanceConstraintEdit = Context & {
  edit_distance_constraint(
    versionJson: string,
    sketchJson: string,
    constraintIdJson: string,
    constraintJson: string,
    settings: string,
    createCheckpoint: boolean,
    commitSolverResults: boolean
  ): Promise<{
    sourceDelta: SourceDelta
    sceneGraphDelta: SceneGraphDelta
    checkpointId?: number | null
  }>
}

type SetProgramOutcome =
  | (Omit<
      Extract<RustSetProgramOutcome, { type: 'Success' }>,
      'checkpointId'
    > & {
      checkpointId?: number | null
    })
  | Exclude<RustSetProgramOutcome, { type: 'Success' }>

type NewSketchResult = SketchMutationResult & {
  sketchId: ApiObjectId
}

type EditSketchResult = {
  sceneGraphDelta: SceneGraphDelta
  checkpointId?: number | null
}

type RestoreSketchCheckpointResult = {
  kclSource: SourceDelta
  sceneGraphDelta: SceneGraphDelta
}
