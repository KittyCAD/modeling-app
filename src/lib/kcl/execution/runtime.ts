import type { KclValueView } from '@src/lang/wasm'
import { batch, signal } from '@preact/signals-core'
import type { SceneGraphDelta } from '@rust/kcl-lib/bindings/FrontendApi'
import type { Node } from '@rust/kcl-lib/bindings/Node'
import type {
  FirstFrameTiming,
  ImplicitFieldView,
  LocalRendererHost,
} from '@src/clientSideScene/localRenderer/host'
import { packFieldScene } from '@src/clientSideScene/localRenderer/implicit/field'
import {
  compilationIssuesToDiagnostics,
  KCLError,
  KclParseFailure,
  kclErrorsToDiagnostics,
} from '@src/lang/errors'
import { isExecutionInterruption } from '@src/lang/executionInterruption'
import { getSettingsAnnotation } from '@src/lang/queryAst'
import type { Program } from '@src/lang/wasm'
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
  | 'sendModelingCommandFromWasm'
  | 'fireModelingCommandFromWasm'
  | 'startNewSession'
  | 'trackExecution'
  | 'executionIsStale'
  | 'rejectAllModelingCommands'
  | 'waitForAllModelingCommands'
> &
  Partial<
    Pick<ConnectionManager, 'implicitFieldEnabled' | 'pullImplicitSnapshot'>
  >

/** The scene owner may replay this captured input once on a fresh native scene. */
export class ImplicitFieldFallback extends Error {
  constructor(
    readonly reason: 'unsupported' | 'unrenderable',
    cause?: unknown
  ) {
    super('Implicit execution requires a fresh native scene', { cause })
  }
}

/** An unpublished Wasm owner can have cached a revision that the viewport never received. */
export class ImplicitFieldReplayRequired extends Error {
  constructor() {
    super('The implicit scene requires a fresh execution owner')
  }
}

const interrupted = () =>
  new DOMException('Modeling execution interrupted', 'AbortError')

// WASM can reject with a serialized KCL error containing partial geometry.
// Keep that rejection intact for `executionProgram` to pass to `errFromErrWithOutputs`.
const fromPromise = <A>(work: () => Promise<A>) =>
  Effect.tryPromise({ try: work, catch: (cause) => cause })

const nativeReplayCaptures = new WeakMap<
  KclRuntime,
  (
    token: string
  ) =>
    | { sources: KclSourceSnapshot; configuration: object; revision: number }
    | undefined
>()

export const captureNativeReplay = (runtime: KclRuntime, token: string) =>
  nativeReplayCaptures.get(runtime)?.(token)

/**
 * `openKclScene` creates one WASM `Context` per connection. Its filesystem reads
 * the current execution's captured bytes. The Promise queue orders all native
 * execution/exports, and `dispose` waits for that queue before calling `free`.
 */
export async function createKclRuntime(
  wasmPromise: Promise<ModuleType>,
  engine: NativeEngine,
  getSettings: () => object,
  fieldSupported?: () => boolean | null | undefined
) {
  const wasm = await wasmPromise
  let files: ReadonlyMap<string, Uint8Array> = new Map()
  let entrypoint: string | undefined
  let executedConfiguration: string | undefined
  let disposed = false
  let disposing: Promise<void> | undefined
  let nativeFreed = false
  const pendingResponses = new Set<Promise<unknown>>()
  let queue: Promise<unknown> = Promise.resolve()
  const sources = signal<KclSourceSnapshot | undefined>(undefined)
  const state = signal<ExecState>(emptyExecState())
  const executing = signal(false)
  const logs = signal<string[]>([])
  const program = signal<Node<Program> | null>(null)
  const fileSettings = signal<KclSettingsAnnotation>({})
  const firstFrame =
    import.meta.env.DEV && import.meta.env.VITE_ZOO_IMPLICIT_FIELD === '1'
      ? signal<FirstFrameTiming | null>(null)
      : undefined
  const executionRevision = signal(0)
  const implicitField = signal<ImplicitFieldView | null>(null)
  let currentField: Extract<ImplicitFieldView, { kind: 'ready' }> | undefined
  let fieldGeneration: number | null | undefined
  let inputRevision = 0
  const isImplicit = () => engine.implicitFieldEnabled?.() === true
  const executionElapsedMs = signal<number | null>(null)
  let elapsedTimer: ReturnType<typeof setInterval> | undefined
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
      if (!contents)
        return Promise.reject(new Error(`KCL import not found: ${path}`))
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
        if (isImplicit() && !executing.peek())
          return Promise.reject(
            new Error('No guarded implicit execution owns this command')
          )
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
        if (isImplicit() && !executing.peek()) {
          // The Wasm import catches synchronous failures from this void callback.
          // eslint-disable-next-line suggest-no-throw/suggest-no-throw
          return Promise.reject(
            new Error('No guarded implicit execution owns this command')
          )
        }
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
  // A rejected operation must not poison later runs. Only the caller receives
  // its rejection; `queue` settles so disposal and subsequent operations can proceed.
  const enqueue = <T>(work: () => Promise<T>): Promise<T> => {
    const result = queue.then(() =>
      disposed ? Promise.reject<T>(new Error('The KCL scene closed')) : work()
    )
    queue = result.catch(() => undefined)
    return result
  }
  interface ModelOwner {
    configuration: string
    invalidate: () => Promise<void>
    incomplete?: { text: string; error: Error }
    implicitSession?: string
    revoked?: boolean
    ownedSource?: string
  }
  let sketch: ModelOwner | undefined
  const matchesSketch = (
    snapshot: KclSourceSnapshot,
    configuration: object
  ) => {
    if (
      !sketch ||
      sketch.configuration !== JSON.stringify(configuration) ||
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
  const acceptField = (
    snapshot: { field: string | null; execution_token: string },
    result: ExecState
  ) => {
    currentField = {
      kind: 'ready',
      token: snapshot.execution_token,
      field:
        snapshot.field === null
          ? null
          : packFieldScene(JSON.parse(snapshot.field) as unknown),
    }
    fieldGeneration = result.engineSceneGeneration
  }
  const executionProgram = (
    snapshot: KclSourceSnapshot,
    configuration: string,
    sourceRevision: number
  ) =>
    Effect.suspend(() => {
      const fieldMode = isImplicit()
      const connection = engine.engineSessionId
      const fieldIsCurrent = () =>
        !disposed &&
        inputRevision === sourceRevision &&
        engine.engineSessionId === connection
      return Effect.gen(function* () {
        sources.value = undefined
        const path = fsZds.join(snapshot.src)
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
        if (fieldMode && !fieldIsCurrent())
          return yield* Effect.fail(interrupted())
        const source = files.get(fsZds.join(snapshot.src))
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
            new KclParseFailure(
              compilationIssuesToDiagnostics(ast.errors, code)
            )
          )
        }
        const annotation = getSettingsAnnotation(ast.program, wasm)
        if (disposed)
          return yield* Effect.fail(new Error('The KCL scene closed'))
        const delta: SceneGraphDelta = yield* fromPromise(async () => {
          const program = JSON.stringify(ast.program)
          if (fieldMode && !fieldIsCurrent())
            return Promise.reject(interrupted())
          try {
            return await native.execute(
              program,
              snapshot.src,
              configuration,
              fieldMode || undefined
            )
          } catch (cause) {
            if (
              fieldMode &&
              fieldIsCurrent() &&
              !isExecutionInterruption(cause)
            ) {
              // A failure-only pull cannot publish a field. It preserves the
              // server's typed first failure across the Wasm error envelope.
              const outcome = await engine
                .pullImplicitSnapshot?.('failed')
                .catch(() => undefined)
              if (!fieldIsCurrent()) return Promise.reject(interrupted())
              if (
                outcome?.type === 'implicit_snapshot_error' &&
                outcome.reason === 'unsupported'
              )
                return Promise.reject(
                  new ImplicitFieldFallback('unsupported', cause)
                )
            }
            return Promise.reject(cause)
          }
        })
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
        const result = execStateFromRust(delta.exec_outcome)
        if (fieldMode) {
          if (!fieldIsCurrent()) return yield* Effect.fail(interrupted())
          const snapshot = yield* fromPromise(() =>
            engine.pullImplicitSnapshot!('succeeded_and_drained')
          )
          if (!fieldIsCurrent()) return yield* Effect.fail(interrupted())
          if (snapshot?.type === 'implicit_snapshot_error') {
            if (snapshot.reason === 'empty_scene') {
              acceptField({ ...snapshot, field: null }, result)
            } else if (
              snapshot.reason === 'unsupported' ||
              snapshot.reason === 'unrenderable'
            ) {
              return yield* Effect.fail(
                new ImplicitFieldFallback(snapshot.reason)
              )
            } else {
              return yield* Effect.fail(
                new Error(`Implicit snapshot rejected: ${snapshot.reason}`)
              )
            }
          } else if (snapshot) {
            if (fieldSupported?.() === false)
              return yield* Effect.fail(
                new ImplicitFieldFallback('unrenderable')
              )
            acceptField(snapshot, result)
          } else if (
            !currentField ||
            result.engineSceneGeneration !== fieldGeneration
          ) {
            return yield* Effect.fail(new ImplicitFieldReplayRequired())
          }
          if (!fieldIsCurrent()) return yield* Effect.fail(interrupted())
          implicitField.value = currentField ?? null
        }
        if (disposed)
          return yield* Effect.fail(new Error('The KCL scene closed'))
        executedConfiguration = configuration
        batch(() => {
          state.value = result
          program.value = ast.program
          fileSettings.value = isErr(annotation) ? {} : annotation
          logs.value = executionWarningMessages(result.issues)
          failed.value = false
        })
        sources.value = publishedSources(snapshot, files)
        return result
      })
    }).pipe(
      // Native error output can contain newly created planes/artifacts. Preserve
      // that output for the renderer while rejecting the failed execution itself.
      Effect.catchAllCause((cause) =>
        Effect.suspend(() => {
          const failure = Cause.squash(cause)
          if (
            failure instanceof ImplicitFieldFallback ||
            failure instanceof ImplicitFieldReplayRequired
          )
            return Effect.fail(failure)
          if (isErr(failure)) return Effect.fail(failure)
          if (isExecutionInterruption(failure))
            return Effect.fail(
              new DOMException('Modeling execution interrupted', 'AbortError')
            )
          const error = errFromErrWithOutputs(failure)
          if (!disposed && !isImplicit())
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
    configuration: object = getSettings()
  ) => {
    const capturedSettings = JSON.stringify(configuration)
    const sourceRevision = ++inputRevision
    return enqueue(async () => {
      const fieldMode = isImplicit()
      if (fieldMode && sourceRevision !== inputRevision)
        return Promise.reject(interrupted())
      // The WASM Promise cannot be interrupted safely. Keep this Effect
      // uninterruptible so `enqueue` waits for native execution to settle before
      // `dispose` frees the context. Successful runs also drain engine commands;
      // rejected runs go directly to error handling without that drain.
      const exit = await Effect.runPromiseExit(
        Effect.acquireUseRelease(
          Effect.sync(() => {
            const stopTracking = engine.trackExecution()
            if (firstFrame)
              firstFrame.value = {
                mode: fieldMode ? 'implicit' : 'brep',
                started: performance.now(),
              }
            executionRevision.value++
            batch(() => {
              logs.value = []
              executing.value = true
              if (fieldMode) implicitField.value = { kind: 'pending' }
            })
            const started = performance.now()
            executionElapsedMs.value = 0
            elapsedTimer = setInterval(() => {
              executionElapsedMs.value = performance.now() - started
            }, 100)
            return { stopTracking, started }
          }),
          () => executionProgram(snapshot, capturedSettings, sourceRevision),
          ({ stopTracking, started }, exit) =>
            Effect.sync(() => {
              const successful = Exit.isSuccess(exit)
              const failure = Exit.isFailure(exit)
                ? Cause.squash(exit.cause)
                : undefined
              const fallback =
                failure instanceof ImplicitFieldFallback ||
                failure instanceof ImplicitFieldReplayRequired
              const isInterrupted = isExecutionInterruption(failure)
              if (!successful && firstFrame) firstFrame.value = null
              clearInterval(elapsedTimer)
              executionElapsedMs.value = performance.now() - started
              if (!disposed && !fallback) failed.value = !successful
              if (
                fieldMode &&
                !successful &&
                !fallback &&
                sourceRevision === inputRevision
              )
                implicitField.value = { kind: 'failed' }
              engine.executionIsStale = false
              executing.value = false
              stopTracking()
              if (!disposed && !fallback)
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
  function implicitLeaseHost(owner: ModelOwner): NativeContextHost {
    const current = () =>
      sketch === owner &&
      !owner.revoked &&
      !disposed &&
      engine.engineSessionId === owner.implicitSession &&
      isImplicit()

    return {
      ...nativeContextHost,
      implicitReplay: true,
      run: <T>(
        work: () => Promise<T>,
        evaluated?: (value: T) => ExecState | null
      ) =>
        enqueue(async () => {
          if (!current()) return Promise.reject(interrupted())
          if (!evaluated) {
            const value = await work()
            return current() ? value : Promise.reject(interrupted())
          }

          const stopTracking = engine.trackExecution()
          const sourceRevision = inputRevision
          batch(() => {
            executionRevision.value++
            executing.value = true
            implicitField.value = { kind: 'pending' }
          })
          let acknowledged = false
          try {
            const value = await work()
            await engine.waitForAllModelingCommands()
            if (!current()) return await Promise.reject(interrupted())
            const output = evaluated(value)
            if (!output) {
              await engine.pullImplicitSnapshot?.('failed')
              acknowledged = true
              return value
            }
            const outcome = await engine.pullImplicitSnapshot?.(
              'succeeded_and_drained'
            )
            acknowledged = true
            if (!current()) return await Promise.reject(interrupted())
            if (outcome?.type === 'implicit_snapshot_error') {
              if (outcome.reason !== 'empty_scene') {
                return await Promise.reject(
                  new Error(
                    `Implicit sketch execution rejected: ${outcome.reason}`
                  )
                )
              }
              acceptField({ ...outcome, field: null }, output)
            } else if (outcome) {
              acceptField(outcome, output)
            }
            const field = currentField
            if (!field || output.engineSceneGeneration !== fieldGeneration)
              return await Promise.reject(new ImplicitFieldReplayRequired())
            batch(() => {
              state.value = output
              implicitField.value = field
              failed.value = false
            })
            return value
          } finally {
            if (
              !acknowledged &&
              engine.engineSessionId === owner.implicitSession
            ) {
              // Let Rust send End even on a rejected or superseded operation.
              await engine.waitForAllModelingCommands().catch(() => undefined)
              await engine
                .pullImplicitSnapshot?.('failed')
                .catch(() => undefined)
            }
            if (
              !disposed &&
              engine.engineSessionId === owner.implicitSession &&
              sourceRevision === inputRevision &&
              implicitField.peek()?.kind === 'pending'
            ) {
              failed.value = true
              implicitField.value = { kind: 'failed' }
            }
            executing.value = false
            stopTracking()
          }
        }),
    }
  }

  const runtime = {
    nativeContextHost,
    // The native call must unwind before the queue advances. Reject only
    // modeling RPCs so camera and scene commands remain usable.
    interrupt: (documentText?: () => string) => {
      if (isImplicit()) {
        if (
          sketch?.implicitSession &&
          documentText !== undefined &&
          sketch.ownedSource === documentText() &&
          !sketch.revoked
        ) {
          sketch.ownedSource = undefined
          return
        }
        if (sketch?.implicitSession) sketch.revoked = true
        // Let the guarded queue see the actual ordered End from Wasm; rejecting
        // its inflight promises could strand the previous execution scope.
        inputRevision++
        implicitField.value = { kind: 'pending' }
        return
      }
      if (!executing.peek() || engine.executionIsStale) return
      engine.executionIsStale = true
      engine.rejectAllModelingCommands()
    },
    /** The machine owns interactive edits until external input requires a full execution. */
    borrowModel: (
      invalidate: () => Promise<void>,
      selectionToken?: string | null
    ) => {
      const implicitSession = isImplicit() ? engine.engineSessionId : undefined
      const field = implicitField.peek()
      if (
        isImplicit() &&
        (!implicitSession ||
          executing.peek() ||
          failed.peek() ||
          !sources.peek() ||
          field?.kind !== 'ready' ||
          (selectionToken !== field.token &&
            (field.field !== null || selectionToken != null)))
      )
        return new Error(
          'Sketch editing requires the current selectable implicit scene'
        )
      if (disposed || disposing || sketch)
        return new Error('The native model already has an editing owner')
      const owner: ModelOwner = {
        configuration: executedConfiguration ?? settings(),
        invalidate,
        implicitSession,
      }
      sketch = owner
      const current = () =>
        sketch === owner &&
        !owner.revoked &&
        !disposed &&
        (!implicitSession ||
          (isImplicit() && engine.engineSessionId === implicitSession))
      const source = (text: string, result?: ReturnType<typeof parse>) => {
        if (!current() || !entrypoint) return false
        const parsed = result ?? parse(text, wasm)
        owner.incomplete = undefined
        files = new Map(files).set(entrypoint, new TextEncoder().encode(text))
        if (!isErr(parsed) && resultIsOk(parsed)) {
          program.value = parsed.program
          const annotation = getSettingsAnnotation(parsed.program, wasm)
          if (!isErr(annotation)) fileSettings.value = annotation
        }
        sources.value = { src: entrypoint, files: new Map(files) }
        if (implicitSession) owner.ownedSource = text
      }
      return {
        source,
        nativeHost: implicitSession
          ? implicitLeaseHost(owner)
          : nativeContextHost,
        isCurrent: current,
        revoke: () => {
          if (implicitSession) owner.revoked = true
        },
        // A partial edit in Code cannot identify which sketch was removed.
        // Keep the last native model until a complete program replaces it.
        editSketchSource: (text: string): 'defer' | undefined => {
          if (!current() || implicitSession) return 'defer'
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
        publish: (output: ExecState) => {
          if (current() && !implicitSession) state.value = output
        },
        completed: (detail: SceneExecutionDoneDetail) => {
          if (!current() || implicitSession) return
          executionRevision.value++
          failed.value = !detail.successful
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
    fileSettings,
    sources,
    executionRevision,
    firstFrame,
    executionElapsedMs,
    executing,
    logs,
    failed,
    implicitField,
    events,
    execute: async (
      snapshot: KclSourceSnapshot,
      configuration: object = getSettings()
    ) => {
      if (disposed || disposing)
        return Promise.reject(new Error('The KCL scene closed'))
      if (sketch) {
        if (
          !sketch.revoked &&
          !(sketch.implicitSession && failed.peek()) &&
          matchesSketch(snapshot, configuration) &&
          fsZds.join(snapshot.src) === entrypoint
        )
          return state.peek()
        const incomplete = sketch.incomplete
        if (
          incomplete &&
          fsZds.join(snapshot.src) === entrypoint &&
          new TextDecoder().decode(snapshot.files.get(entrypoint)) ===
            incomplete.text
        )
          return Promise.reject(incomplete.error)
        if (sketch.implicitSession) sketch.revoked = true
        await sketch.invalidate()
      }
      return execute(snapshot, configuration)
    },
    exportModel: (
      format: Parameters<LocalRendererHost['exportModel']>[0]
    ): ReturnType<LocalRendererHost['exportModel']> =>
      enqueue(async () => {
        if (isImplicit())
          return Promise.reject(new Error('Export requires a native scene'))
        return native.export(JSON.stringify(format), settings())
      }),
    dispose() {
      if (disposing) return disposing
      disposing = (async () => {
        try {
          await sketch?.invalidate()
        } finally {
          disposed = true
          inputRevision++
          if (isImplicit()) implicitField.value = { kind: 'failed' }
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
  nativeReplayCaptures.set(runtime, (token) => {
    const field = implicitField.peek()
    const snapshot = sources.peek()
    if (
      disposed ||
      executing.peek() ||
      field?.kind !== 'ready' ||
      !field.field ||
      field.token !== token ||
      !snapshot ||
      executedConfiguration === undefined
    )
      return
    return {
      sources: snapshot,
      configuration: JSON.parse(executedConfiguration) as object,
      revision: executionRevision.peek(),
    }
  })
  return runtime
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
        if (!contents)
          return Promise.reject(new Error(`KCL import not found: ${path}`))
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
    return { variables: execStateFromRust(result).variables, wasm }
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
    Object.values(values.variables).some(containsModelGeometry)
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
