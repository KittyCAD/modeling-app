import type { Diagnostic } from '@codemirror/lint'
import { batch, signal } from '@preact/signals-core'
import type { SceneGraphDelta } from '@rust/kcl-lib/bindings/FrontendApi'
import type { Node } from '@rust/kcl-lib/bindings/Node'
import type { LocalRendererHost } from '@src/clientSideScene/localRenderer/host'
import {
  compilationIssuesToDiagnostics,
  KCLError,
  KclParseFailure,
  kclErrorsToDiagnostics,
} from '@src/lang/errors'
import {
  isExecutionInterruption,
  staleExecutionError,
} from '@src/lang/executionInterruption'
import { getSettingsAnnotation } from '@src/lang/queryAst'
import type { KclValueView, ParseResult, Program } from '@src/lang/wasm'
import {
  type ExecState,
  emptyExecState,
  errFromErrWithOutputs,
  execStateFromRust,
  parse,
  resultIsOk,
} from '@src/lang/wasm'
import { FILE_EXT } from '@src/lib/constants'
import type { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import fsZds from '@src/lib/fs-zds'
import {
  type KclSourceSnapshot,
  publishedSources,
} from '@src/lib/kcl/execution/sources'
import {
  executionDiagnosticMessages,
  executionWarningMessages,
} from '@src/lib/kcl/logs/diagnosticMessages'
import {
  type SceneExecutionDoneDetail,
  SceneExecutionEvents,
} from '@src/lib/kcl/scene/execution'
import type { NativeContextHost } from '@src/lib/rustContext/nativeHost'
import { executeKclOnEngine } from '@src/lib/settings/settingsUtils'
import type { KclSettingsAnnotation } from '@src/lib/settings/settingsTypes'
import { isErr } from '@src/lib/trap'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { createNativeContext } from '@src/lib/wasmRuntime'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'

type NativeEngine = Pick<
  ConnectionManager,
  | 'engineSessionId'
  | 'geometryOnly'
  | 'getObjectsHidden'
  | 'setObjectsHidden'
  | 'tearDown'
  | 'sendModelingCommandFromWasm'
  | 'fireModelingCommandFromWasm'
  | 'startNewSession'
  | 'trackExecution'
  | 'executionIsStale'
  | 'rejectAllModelingCommands'
  | 'waitForAllModelingCommands'
>

function missingImport(path: string, entrypoint: string | undefined) {
  const name = entrypoint
    ? fsZds.relative(fsZds.dirname(entrypoint), path)
    : path
  return new Error(`KCL import not found: ${name}`)
}

// WASM can reject with a serialized KCL error containing partial geometry.
// Keep that rejection intact for `executionProgram` to pass to `errFromErrWithOutputs`.
const fromPromise = <A>(work: () => Promise<A>) =>
  Effect.tryPromise({ try: work, catch: (cause) => cause })

/**
 * `openKclScene` creates one WASM `Context` per connection. Its filesystem reads
 * the current execution's captured bytes. The Promise queue orders all native
 * execution/exports, and `dispose` waits for that queue before calling `free`.
 */
export async function createKclRuntime(
  wasmPromise: Promise<ModuleType>,
  engine: NativeEngine,
  getSettings: () => object
) {
  const wasm = await wasmPromise
  let files: ReadonlyMap<string, Uint8Array> = new Map()
  let entrypoint: string | undefined
  // A sketch borrows the configuration that produced its geometry. Enabling
  // Engine execution later must not change where that sketch sends its source.
  const captureSettings = (configuration: object) => ({
    json: JSON.stringify(configuration),
    remote: executeKclOnEngine(configuration),
  })
  type ExecutionSettings = ReturnType<typeof captureSettings>
  let executedConfiguration: ExecutionSettings | undefined
  let disposed = false
  let disposing: Promise<void> | undefined
  let nativeFreed = false
  const pendingResponses = new Set<Promise<unknown>>()
  let queue: Promise<unknown> = Promise.resolve()
  const sources = signal<KclSourceSnapshot | undefined>(undefined)
  const executedSource = signal('')
  const state = signal<ExecState>(emptyExecState())
  const executing = signal(false)
  const logs = signal<string[]>([])
  const version = signal<ParseResult['kclVersion']>(null)
  const parseDiagnostics = signal<Diagnostic[]>([])
  const program = signal<Node<Program> | null>(null)
  const fileSettings = signal<KclSettingsAnnotation>({})
  const executionRevision = signal(0)
  const executionElapsedMs = signal<number | null>(null)
  let elapsedTimer: ReturnType<typeof setInterval> | undefined
  // Modeling commands execute against a borrowed native model outside the
  // executor queue. Keep the failure paired with the exact source they edited.
  const machineFailure = signal<{
    error: KCLError
    failedSources: KclSourceSnapshot
  }>()
  const failed = signal(false)
  const events = new EventTarget()
  const reportModelingResponse = () => {
    if (executing.peek() && !disposed) {
      events.dispatchEvent(new Event(SceneExecutionEvents.ModelingResponse))
    }
  }
  const fileSystem = {
    async readFile(path: string) {
      const contents = files.get(fsZds.join(path))
      if (!contents) return Promise.reject(missingImport(path, entrypoint))
      return contents.slice()
    },
    async exists(path: string) {
      return files.has(fsZds.join(path))
    },
    async getAllFiles() {
      return JSON.stringify([...files.keys()])
    },
  }
  // Most commands return their own response. Async commands such as STEP
  // imports return immediately and Rust waits separately for the reply.
  const native = createNativeContext(
    wasm,
    {
      get engineSessionId() {
        return engine.engineSessionId
      },
      get geometryOnly() {
        return engine.geometryOnly
      },
      startNewSession: engine.startNewSession.bind(engine),
      async sendModelingCommandFromWasm(
        ...args: Parameters<NativeEngine['sendModelingCommandFromWasm']>
      ) {
        const response = await engine.sendModelingCommandFromWasm(...args)
        reportModelingResponse()
        return response
      },
      fireModelingCommandFromWasm(
        id: string,
        range: string,
        command: string,
        ranges: string
      ) {
        return engine.fireModelingCommandFromWasm(
          id,
          range,
          command,
          ranges,
          (bytes) =>
            nativeContextHost.deliverResponse(async () => {
              reportModelingResponse()
              await native.sendResponse(bytes)
            })
        )
      },
    },
    fileSystem
  )
  const settings = () => JSON.stringify(getSettings())
  // The caller receives the rejection. The queue settles so disposal and
  // subsequent operations can proceed while the runtime remains usable.
  const enqueue = <T>(work: () => Promise<T>): Promise<T> => {
    const result = queue.then(() =>
      disposed ? Promise.reject<T>(new Error('The KCL scene closed')) : work()
    )
    queue = result.catch(() => undefined)
    return result
  }

  const session = engine.engineSessionId
  // A failed visibility batch may have applied some commands. Restore every
  // affected object before another execution can reuse cached hide calls.
  async function restoreVisibility(previous: ReadonlyMap<string, boolean>) {
    if (engine.engineSessionId !== session) return
    try {
      await engine.setObjectsHidden(previous)
    } catch (cause) {
      const reason = 'Failed to restore object visibility after export'
      if (engine.engineSessionId === session) {
        // Reject queued work and let scene recovery replace this connection.
        disposed = true
        engine.tearDown({
          route: 'websocket-closed',
          initiatedBy: 'client',
          reason,
        })
      }
      return Promise.reject(new Error(reason, { cause }))
    }
  }

  // A local viewport can share the engine with other tabs. Keep visibility
  // changes and the native export in one operation on the execution queue.
  function runExport<T>(
    visibility: Record<string, boolean> | 'all' | undefined,
    exportScene: () => Promise<T>
  ): Promise<T> {
    if (!visibility || !engine.geometryOnly) return enqueue(exportScene)
    return enqueue(async () => {
      const connectionChanged = () =>
        new Error('The engine connection changed during export')
      const modelChanged = () =>
        new Error('The model changed before export. Please retry.')
      if (engine.engineSessionId !== session)
        return Promise.reject(connectionChanged())
      const views = state.peek().namedViews?.batch
      if (visibility !== 'all') {
        // An edit can replace the IDs while the user's export waits in the queue.
        if (
          failed.peek() ||
          !views?.namedViews.some((view) => view.visibility === visibility)
        )
          return Promise.reject(modelChanged())
      }
      if (failed.peek() || !views?.namedViews.length) return exportScene()

      // The engine can hide construction geometry independently of KCL hide().
      // Use the KCL default only to identify candidates for a visibility change.
      const requested = (id: string) =>
        visibility === 'all' ? false : visibility[id]
      const candidates = Object.keys(views.defaultView).filter(
        (id) => requested(id) !== views.defaultView[id]
      )
      if (!candidates.length) return exportScene()
      const current = await engine.getObjectsHidden(candidates)
      if (engine.engineSessionId !== session)
        return Promise.reject(connectionChanged())
      if (failed.peek() || state.peek().namedViews?.batch !== views)
        return Promise.reject(modelChanged())

      const changes = new Map<string, boolean>()
      const previous = new Map<string, boolean>()
      for (const [id, isHidden] of current) {
        const next = requested(id)
        if (next === isHidden) continue
        changes.set(id, next)
        previous.set(id, isHidden)
      }
      if (!changes.size) return exportScene()

      let result: T
      try {
        await engine.setObjectsHidden(changes)
        if (engine.engineSessionId !== session)
          return Promise.reject(connectionChanged())
        result = await exportScene()
      } finally {
        await restoreVisibility(previous)
      }
      if (engine.engineSessionId !== session)
        return Promise.reject(connectionChanged())
      return result
    })
  }

  // Only a renderer that applies visibility locally can use the complete GLB.
  const exportModel = (
    format: Parameters<LocalRendererHost['exportModel']>[0],
    options?: { includeNamedViewGeometry: boolean }
  ): ReturnType<LocalRendererHost['exportModel']> => {
    const complete =
      options?.includeNamedViewGeometry &&
      format.type === 'gltf' &&
      format.storage === 'binary'
    return runExport(complete ? 'all' : undefined, () =>
      native.export(JSON.stringify(format), settings())
    )
  }

  interface ModelOwner {
    configuration: ExecutionSettings
    invalidate: () => Promise<void>
    incomplete?: { text: string; error: Error }
  }
  let sketch: ModelOwner | undefined
  const matchesSketch = (
    snapshot: KclSourceSnapshot,
    configuration: object
  ) => {
    if (
      !sketch ||
      sketch.configuration.json !== JSON.stringify(configuration) ||
      snapshot.files.size !== files.size
    )
      return false
    for (const [path, bytes] of snapshot.files) {
      const expected = files.get(fsZds.join(path))
      if (
        !expected ||
        expected.length !== bytes.length ||
        bytes.some((byte, index) => expected[index] !== byte)
      )
        return false
    }
    return true
  }
  const executionProgram = (
    snapshot: KclSourceSnapshot,
    configuration: ExecutionSettings,
    current?: () => boolean
  ) =>
    Effect.gen(function* () {
      machineFailure.value = undefined
      const path = fsZds.join(snapshot.src)
      // Sketch exit keeps the existing project, imports and native checkpoints.
      if (!current) {
        sources.value = undefined
        entrypoint = path
        files = new Map(
          [...snapshot.files].map(([path, bytes]) => [
            fsZds.join(path),
            bytes.slice(),
          ])
        )
        yield* fromPromise(() =>
          native.open_project(
            0,
            JSON.stringify([
              {
                id: 0,
                path,
                text: new TextDecoder().decode(files.get(path)),
              },
            ]),
            0
          )
        )
      }
      const source = files.get(path)
      if (!source)
        return yield* Effect.fail(
          new Error('The KCL entrypoint is missing from its snapshot')
        )
      const code = new TextDecoder().decode(source)
      const ast = parse(code, wasm)
      if (ast instanceof KCLError) {
        if (!disposed) logs.value = executionDiagnosticMessages([ast])
        return yield* Effect.fail(
          new KclParseFailure(kclErrorsToDiagnostics([ast], code))
        )
      }
      if (isErr(ast)) return yield* Effect.fail(ast)
      if (!resultIsOk(ast)) {
        if (!disposed) logs.value = executionDiagnosticMessages(ast.errors)
        return yield* Effect.fail(
          new KclParseFailure(compilationIssuesToDiagnostics(ast.errors, code))
        )
      }
      const annotation = getSettingsAnnotation(ast.program, wasm)
      if (disposed) return yield* Effect.fail(new Error('The KCL scene closed'))
      const delta: SceneGraphDelta = yield* fromPromise(() =>
        native.execute(
          JSON.stringify(ast.program),
          snapshot.src,
          configuration.json,
          // An opt-out takes effect even while a sketch or queued build owns
          // an older configuration. Check again before handing source to Wasm.
          configuration.remote && executeKclOnEngine(getSettings())
            ? code
            : undefined
        )
      )
      yield* fromPromise(() => engine.waitForAllModelingCommands()).pipe(
        // Unexpected command-drain rejections use the legacy Logs fallback.
        Effect.tapError((error) =>
          Effect.sync(() => {
            if (
              !disposed &&
              !(error instanceof KCLError) &&
              !isExecutionInterruption(error)
            )
              logs.value = [String(error)]
          })
        )
      )
      if (current && !current())
        return yield* Effect.fail(staleExecutionError())
      const result = execStateFromRust(delta.exec_outcome)
      if (disposed) return yield* Effect.fail(new Error('The KCL scene closed'))
      executedConfiguration = configuration
      batch(() => {
        state.value = result
        executedSource.value = code
        program.value = ast.program
        version.value = ast.kclVersion
        parseDiagnostics.value = []
        fileSettings.value = isErr(annotation) ? {} : annotation
        logs.value = executionWarningMessages(result.issues)
        failed.value = false
      })
      if (!current) sources.value = publishedSources(snapshot, files)
      return result
    }).pipe(
      // Native error output can contain newly created planes/artifacts. Preserve
      // that output for the renderer while rejecting the failed execution itself.
      Effect.catchAllCause((cause) =>
        Effect.suspend(() => {
          if (current && !current()) return Effect.fail(staleExecutionError())
          const failure = Cause.squash(cause)
          if (isErr(failure)) return Effect.fail(failure)
          if (isExecutionInterruption(failure))
            return Effect.fail(
              new DOMException('Modeling execution interrupted', 'AbortError')
            )
          const error = errFromErrWithOutputs(failure)
          if (!disposed)
            state.value = {
              ...state.peek(),
              artifactGraph: error.artifactGraph,
              defaultPlanes: error.defaultPlanes,
              engineSceneGeneration: error.engineSceneGeneration,
            }
          return Effect.fail(error)
        })
      ),
      Effect.tapError((error) =>
        Effect.sync(() => {
          if (
            !disposed &&
            error instanceof KCLError &&
            !isExecutionInterruption(error)
          )
            logs.value = executionDiagnosticMessages([error])
        })
      )
    )
  const execute = (
    snapshot: KclSourceSnapshot,
    capturedSettings: ExecutionSettings,
    current?: () => boolean
  ) => {
    return enqueue(async () => {
      if (current && !current()) return Promise.reject(staleExecutionError())
      // The WASM Promise cannot be interrupted safely. Keep this Effect
      // uninterruptible so `enqueue` waits for native execution to settle before
      // `dispose` frees the context. Successful runs also drain engine commands;
      // rejected runs go directly to error handling without that drain.
      const exit = await Effect.runPromiseExit(
        Effect.acquireUseRelease(
          Effect.sync(() => {
            const stopTracking = engine.trackExecution()
            executionRevision.value++
            batch(() => {
              logs.value = []
              executing.value = true
            })
            const started = performance.now()
            executionElapsedMs.value = 0
            elapsedTimer = setInterval(() => {
              executionElapsedMs.value = performance.now() - started
            }, 100)
            return { stopTracking, started }
          }),
          () => executionProgram(snapshot, capturedSettings, current),
          ({ stopTracking, started }, exit) =>
            Effect.sync(() => {
              const successful = Exit.isSuccess(exit)
              const isInterrupted =
                Exit.isFailure(exit) &&
                isExecutionInterruption(Cause.squash(exit.cause))
              clearInterval(elapsedTimer)
              executionElapsedMs.value = performance.now() - started
              const publish = !disposed && (!current || current())
              if (publish) failed.value = !successful
              engine.executionIsStale = false
              executing.value = false
              stopTracking()
              if (publish)
                events.dispatchEvent(
                  new CustomEvent<SceneExecutionDoneDetail>(
                    SceneExecutionEvents.ExecutionDone,
                    {
                      detail: {
                        successful,
                        isInterrupted,
                        hasErrors: !successful && !isInterrupted,
                      },
                    }
                  )
                )
            })
        ).pipe(Effect.uninterruptible)
      )
      // `runPromiseExit` lets the Promise API reject with the original error,
      // rather than the `FiberFailure` wrapper produced by `Effect.runPromise`.
      return Exit.isSuccess(exit)
        ? exit.value
        : Promise.reject(Cause.squash(exit.cause))
    })
  }
  // Let the legacy RustContext wrapper share this runtime's native state and
  // operation queue. This runtime retains ownership of native.free(); see
  // NativeContextHost for the migration rationale and replacement path.
  const nativeContextHost: NativeContextHost = {
    projectSourceFiles: () => {
      const decoder = new TextDecoder()
      return [...files].flatMap(([path, bytes]) =>
        path.toLowerCase().endsWith(FILE_EXT)
          ? [{ path, text: decoder.decode(bytes) }]
          : []
      )
    },
    create: async () => {
      if (disposed) return Promise.reject(new Error('The KCL scene closed'))
      return native
    },
    run: enqueue,
    deliverResponse: <T>(work: () => Promise<T>) => {
      if (nativeFreed)
        return Promise.reject<T>(new Error('The KCL scene closed'))
      const response = Promise.resolve().then(work)
      pendingResponses.add(response)
      const settled = () => pendingResponses.delete(response)
      response.then(settled, settled)
      return response
    },
  }
  return {
    nativeContextHost,
    // The native call must unwind before the queue advances. Reject only
    // modeling RPCs so camera and scene commands remain usable.
    interrupt: () => {
      if (!executing.peek() || engine.executionIsStale) return
      engine.executionIsStale = true
      engine.rejectAllModelingCommands()
    },
    /** The machine owns native edits until external source/settings changes require a full executor run. */
    borrowModel: (invalidate: () => Promise<void>) => {
      if (disposed || disposing || sketch)
        return new Error('The native model already has an editing owner')
      const owner: ModelOwner = {
        configuration: executedConfiguration ?? captureSettings(getSettings()),
        invalidate,
      }
      sketch = owner
      const current = () => sketch === owner && !disposed
      const source = (text: string, result?: ReturnType<typeof parse>) => {
        if (!current() || !entrypoint) return
        const parsed = result ?? parse(text, wasm)
        machineFailure.value = undefined
        owner.incomplete = undefined
        files = new Map(files).set(entrypoint, new TextEncoder().encode(text))
        version.value = isErr(parsed) ? null : parsed.kclVersion
        parseDiagnostics.value = isErr(parsed)
          ? []
          : compilationIssuesToDiagnostics(parsed.errors, text)
        if (!isErr(parsed) && resultIsOk(parsed)) {
          program.value = parsed.program
          const annotation = getSettingsAnnotation(parsed.program, wasm)
          if (!isErr(annotation)) fileSettings.value = annotation
        }
        sources.value = { src: entrypoint, files: new Map(files) }
      }
      return {
        source,
        /** The shared executor skips matching snapshots during editing. Rebuild
         * once on exit without releasing ownership or reopening the project. */
        async rebuild(isLive: () => boolean) {
          const snapshot = sources.peek()
          const valid = () =>
            current() &&
            isLive() &&
            !owner.incomplete &&
            sources.peek() === snapshot
          if (!snapshot || !valid()) return
          try {
            const result = await execute(snapshot, owner.configuration, valid)
            if (valid()) return result
          } catch (error) {
            if (valid()) {
              if (error instanceof KCLError && !isExecutionInterruption(error))
                machineFailure.value = { error, failedSources: snapshot }
              return Promise.reject(error)
            }
          }
        },
        // A partial edit in Code cannot identify which sketch was removed.
        // Keep the last native model until a complete program replaces it.
        editSketchSource: (text: string): 'defer' | undefined => {
          if (!current()) return 'defer'
          const ast = parse(text, wasm)
          if (!isErr(ast) && resultIsOk(ast)) {
            source(text, ast)
            return undefined
          }
          const error =
            ast instanceof KCLError
              ? new KclParseFailure(kclErrorsToDiagnostics([ast], text))
              : isErr(ast)
                ? ast
                : new KclParseFailure(
                    compilationIssuesToDiagnostics(ast.errors, text)
                  )
          owner.incomplete = { text, error }
          return 'defer'
        },
        publish: (text: string, next: ExecState) => {
          if (!current()) return

          batch(() => {
            state.value = {
              ...next,
              namedViews: next.namedViews ?? state.peek().namedViews,
            }
            executedSource.value = text
          })
        },
        completed: (detail: SceneExecutionDoneDetail, error?: KCLError) => {
          if (!current()) return
          const snapshot = sources.peek()
          batch(() => {
            machineFailure.value =
              detail.hasErrors && !detail.isInterrupted && error && snapshot
                ? { error, failedSources: snapshot }
                : undefined
            executionRevision.value++
            failed.value = !detail.successful
          })
          events.dispatchEvent(
            new CustomEvent<SceneExecutionDoneDetail>(
              SceneExecutionEvents.ExecutionDone,
              { detail }
            )
          )
        },
        release: () => {
          if (sketch === owner) sketch = undefined
        },
      }
    },
    state,
    ast: program,
    executedSource,
    version,
    parseDiagnostics,
    fileSettings,
    sources,
    executionRevision,
    executionElapsedMs,
    executing,
    logs,
    failed,
    machineFailure,
    events,
    execute: async (
      snapshot: KclSourceSnapshot,
      configuration: object = getSettings()
    ) => {
      if (disposed || disposing)
        return Promise.reject(new Error('The KCL scene closed'))
      if (sketch) {
        if (
          matchesSketch(snapshot, configuration) &&
          fsZds.join(snapshot.src) === entrypoint
        ) {
          const failure = machineFailure.peek()
          if (failure) return Promise.reject(failure.error)
          return state.peek()
        }
        const incomplete = sketch.incomplete
        if (
          incomplete &&
          fsZds.join(snapshot.src) === entrypoint &&
          new TextDecoder().decode(snapshot.files.get(entrypoint)) ===
            incomplete.text
        )
          return Promise.reject(incomplete.error)
        await sketch.invalidate()
      }
      return execute(snapshot, captureSettings(configuration))
    },
    exportModel,
    runExport,
    dispose() {
      if (disposing) return disposing
      disposing = (async () => {
        try {
          await sketch?.invalidate()
        } finally {
          disposed = true
          sources.value = undefined
          clearInterval(elapsedTimer)
          await queue
          // A reply must remain deliverable while queued native work is draining.
          // Once both paths settle, reject new replies before releasing memory.
          while (pendingResponses.size)
            await Promise.allSettled([...pendingResponses])
          nativeFreed = true
          native.free()
        }
      })()
      return disposing
    },
  }
}
export type KclRuntime = Awaited<ReturnType<typeof createKclRuntime>>

export async function evaluateVariables(
  snapshot: KclSourceSnapshot,
  wasmPromise: Promise<ModuleType>,
  settings: object,
  signal: AbortSignal
) {
  const wasm = await wasmPromise
  signal.throwIfAborted()
  const { src, files } = snapshot
  const source = files.get(fsZds.join(src))
  if (!source)
    return new Error('The KCL entrypoint is missing from its snapshot')
  const ast = parse(new TextDecoder().decode(source), wasm)
  if (ast instanceof Error) return ast
  if (!resultIsOk(ast)) return new Error('Fix KCL syntax to inspect variables')

  // Mock execution uses the captured imports but does not send engine commands.
  const context = createNativeContext(
    wasm,
    {},
    {
      async readFile(path: string) {
        const contents = files.get(fsZds.join(path))
        if (!contents) return Promise.reject(missingImport(path, src))
        return contents.slice()
      },
      async exists(path: string) {
        return files.has(fsZds.join(path))
      },
      async getAllFiles() {
        return JSON.stringify([...files.keys()])
      },
    }
  )
  try {
    const result = await context.executeMock(
      JSON.stringify(ast.program),
      src,
      JSON.stringify(settings),
      false
    )
    const { variables, artifactGraph } = execStateFromRust(result)
    return { variables, wasm, artifactGraph }
  } catch (cause) {
    return cause instanceof Error ? cause : errFromErrWithOutputs(cause)
  } finally {
    context.free()
  }
}

export async function snapshotHasModelGeometry(
  ...input: Parameters<typeof evaluateVariables>
) {
  const values = await evaluateVariables(...input)
  return (
    !(values instanceof Error) &&
    // An assembly can display a module whose solids are scoped to the imported file.
    (Object.values(values.variables).some(containsModelGeometry) ||
      Array.from(values.artifactGraph.values()).some(
        (artifact) => artifact.type === 'path'
      ))
  )
}

function containsModelGeometry(value: KclValueView | undefined): boolean {
  if (!value) return false
  if (value.type === 'Tuple' || value.type === 'HomArray')
    return value.value.some(containsModelGeometry)
  if (value.type === 'Object')
    return Object.values(value.value).some(containsModelGeometry)
  return (
    value.type === 'Solid' ||
    value.type === 'Sketch' ||
    value.type === 'Helix' ||
    value.type === 'ImportedGeometry'
  )
}
