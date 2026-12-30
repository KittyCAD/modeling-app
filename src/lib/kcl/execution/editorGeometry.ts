import {
  computed,
  effect,
  untracked,
  type ReadonlySignal,
} from '@preact/signals-core'
import { getAutomaticallyRenderEnabledFromSettings } from '@src/lib/automaticRendering'
import type { ExecState } from '@src/lang/wasm'
import type { KclSourceSnapshot } from '@src/lib/kcl/execution/sources'
import type { Editor } from '@src/lib/editors/registry/contract'
import {
  defineExecutorCapability,
  type ExecutorRunContext,
  type Executor,
  type ExecutorsService,
} from '@src/lib/executors/registry/contract'
import {
  KclConnectionError,
  type KclExecutionCapability,
} from '@src/lib/kcl/execution/executor'
import type { BindGeometry } from '@src/lib/kcl/execution/geometry'
import { readKclVersion } from '@src/lib/kcl/execution/nativeInputs'
import { acquireKclExecutionPolicy } from '@src/lib/kcl/modeling/executionPolicy'
import { createKclSession } from '@src/lib/kcl/modeling/session'
import {
  createKclViewExecution,
  type KclViewExecution,
  type KclViewExecutionState,
} from '@src/lib/kcl/modeling/viewExecution'
import type { SceneExecutionSettings } from '@src/lib/kcl/scene/executionSettings'
import { openKclGeometryExecution } from '@src/lib/kcl/scene/open'
import { isErr } from '@src/lib/trap'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { SettingsRegistryService } from '@src/registry/contracts/settings'

/** The evaluation capability alone owns this geometry session. */
export function createEvaluationResource({
  bind,
  capability,
  getSettings,
  getWasm,
  getToken,
  nativeSettings,
  attachRender,
}: {
  bind: BindGeometry
  capability: KclExecutionCapability
  getSettings: () => SettingsRegistryService | undefined
  getWasm: () => Promise<ModuleType> | undefined
  getToken: () => string | undefined
  nativeSettings: SceneExecutionSettings
  attachRender: (editor: Editor, render: () => Promise<void>) => () => void
}) {
  return (executor: Executor, onDispose: (dispose: () => void) => void) => {
    const { editor } = executor
    const revision = nativeSettings.revision(() => true)
    const available = () => !!getSettings() && !!getWasm()
    const readRevision = () => (available() ? revision.value : undefined)
    const automatic = () => {
      const settings = getSettings()
      return (
        !!settings &&
        !!getWasm() &&
        getAutomaticallyRenderEnabledFromSettings(settings.current.value, {
          reactive: true,
        })
      )
    }
    let viewExecution: KclViewExecution | undefined
    const session = createKclSession(
      async (size, signal, onDisconnect) => {
        const wasm = getWasm()
        const settings = getSettings()
        if (!wasm || !settings) {
          return new Error('KCL runtime is unavailable')
        }
        const version = await readKclVersion(
          executor.result(capability).peek().requested?.contents ??
            editor.contents.peek(),
          wasm
        )
        if (signal.aborted) {
          return new Error('The geometry consumer closed')
        }
        return openKclGeometryExecution({
          wasm,
          settings,
          nativeSettings,
          token: getToken(),
          size,
          signal,
          onDisconnect,
          kclVersion: isErr(version) ? undefined : version,
        })
      },
      () => viewExecution?.refresh(automatic()),
      undefined,
      { width: 256, height: 256 }
    )
    const geometry = bind(session, 'live')
    viewExecution = createKclViewExecution(
      executor,
      capability,
      geometry,
      readRevision,
      () => (available() ? nativeSettings.configuration.peek() : undefined)
    )
    onDispose(viewExecution.dispose)
    onDispose(
      acquireKclExecutionPolicy(
        executor,
        capability,
        viewExecution,
        automatic,
        readRevision
      )
    )
    const view = viewExecution
    // A replacement connection cannot use the old native model, even if
    // the document did not change. Borrowers need only refresh their lease.
    let initialized = false
    onDispose(
      effect(() => {
        if (!available()) {
          return
        }
        void getToken()
        if (initialized) {
          untracked(() => {
            const connection = session.state.peek().type
            if (connection === 'preparing') {
              view.refresh(automatic())
            } else if (connection !== 'idle') {
              session.replaceScene()
            }
          })
        }
        initialized = true
      })
    )
    // A borrowed scene can close or move to another model before our source
    // changes. Reacquire geometry once without publishing a new file render.
    let recovering = false
    onDispose(
      effect(() => {
        if (!available()) {
          return
        }
        const state = view.state.value
        if (state.stale || state.running || state.error || !state.result) {
          return
        }
        if (geometry.runtimeFor(state.result)) {
          recovering = false
          return
        }
        const connection = session.state.value.type
        if (recovering || connection === 'idle' || connection === 'error') {
          return
        }
        recovering = true
        untracked(() => view.refresh())
      })
    )
    const render = () => executor.run(capability)
    onDispose(attachRender(editor, render))
    const currentResult = computed(() => {
      const state = viewExecution.state.value
      return !state.running &&
        !state.stale &&
        !state.error &&
        state.result &&
        geometry.runtimeFor(state.result)
        ? state.result
        : undefined
    })
    return {
      execution: viewExecution.state,
      currentResult,
      session,
      executor,
      // Only the owner of this exact evaluation can supply its AST and solids.
      access(model: ExecState) {
        const runtime = geometry.runtimeFor(model)
        if (!runtime || currentResult.value !== model) return
        const current = () =>
          currentResult.value === model &&
          geometry.runtimeFor(model) === runtime
        const exportModel: typeof runtime.exportModel = async (format) => {
          if (!current())
            return Promise.reject(
              new Error('The current scene could not be exported.')
            )
          const files = await runtime.exportModel(format)
          if (!current())
            return Promise.reject(
              new Error('The current scene could not be exported.')
            )
          return files
        }
        return {
          program: runtime.ast.peek() ?? undefined,
          exportModel,
          current,
        }
      },
      render,
    }
  }
}

export function createLiveEditorGeometry(
  acquire: ReturnType<typeof createEvaluationResource>,
  capability: KclExecutionCapability,
  getExecutors: () => ExecutorsService,
  detached: (sources: KclSourceSnapshot) => ExecState | undefined,
  inputs: ReadonlySignal<unknown>
) {
  type View = Exclude<ReturnType<typeof acquire>, Error>
  // An explicit executor request can also come from outside a mounted Area.
  async function waitForEvaluation(view: View, signal: AbortSignal) {
    const ready = Promise.withResolvers<KclViewExecutionState>()
    const cancel = () => ready.reject(signal.reason)
    signal.throwIfAborted()
    signal.addEventListener('abort', cancel, { once: true })
    const stop = effect(() => {
      const state = view.execution.value
      if (!state.running && (state.error || state.result)) {
        ready.resolve(state)
      }
    })
    try {
      return await ready.promise
    } finally {
      signal.removeEventListener('abort', cancel)
      stop()
    }
  }

  function ready(view: View, signal: AbortSignal) {
    const previous = view.execution.peek()
    if ((previous.stale || previous.error) && !previous.running) {
      void view.render()
    }
    return waitForEvaluation(view, signal)
  }

  // A live operation borrows from its own executor, even if no Area is mounted.
  function borrowView(context: ExecutorRunContext): View | Error {
    return context.borrow(evaluation)
  }
  function revision(executor: Executor): unknown {
    const view = executor.currentResource(evaluation)
    // Until a live model exists the request describes the captured sources.
    // Closing the last Area mid-evaluation must preserve that same input.
    return view?.currentResult.value ?? inputs.value
  }
  const evaluation = defineExecutorCapability({
    id: 'kcl.evaluation',
    matches: capability.matches,
    revision,
    acquire,
    async execute(contents: string, context: ExecutorRunContext) {
      const { editor, signal, src } = context
      if (!context.executor.currentResource(evaluation)) {
        const before = inputs.peek()
        const capture = await context.requireResult(capability)
        signal.throwIfAborted()
        if (isErr(capture)) return capture
        if (inputs.peek() !== before)
          return new Error('KCL inputs changed during capture.')
        const model = detached(capture.sources)
        if (model) return { model, sources: capture.sources }
      }
      const view = borrowView(context)
      if (isErr(view)) return view
      const state = await ready(view, signal)
      signal.throwIfAborted()
      if (state.error) {
        const connection = view.session.state.peek()
        return connection.type === 'error'
          ? new KclConnectionError(connection.error.message, {
              cause: connection.error,
            })
          : state.error
      }
      const model = state.result
      if (
        !model ||
        state.stale ||
        view.currentResult.peek() !== model ||
        editor.contents.peek() !== contents ||
        (editor.src.peek() ?? '') !== src
      ) {
        return new Error('KCL changed during evaluation.')
      }
      return { model, sources: state.successfulSources }
    },
  })
  // A live refresh replaces the revision with its new model identity.
  // Join it before capturing that revision. With no live view, let the
  // evaluation satisfy the request from detached data first.
  async function requireData(context: ExecutorRunContext) {
    const existing = context.executor.currentResource(evaluation)
    if (existing && !existing.currentResult.peek()) {
      const view = context.borrow(evaluation)
      if (isErr(view)) return view
      const state = await ready(view, context.signal)
      context.signal.throwIfAborted()
      if (state.error) return state.error
      if (state.stale || !view.currentResult.peek())
        return new Error('No current KCL model.')
    }
    return context.requireResult(evaluation)
  }

  return {
    evaluation,
    // A detached reader depends on files and execution settings. Releasing
    // the live runtime does not invalidate an already extracted sheet.
    dataRevision: inputs,
    requireData,
    // An operation starting without an Area must retain the scene before
    // requesting the snapshot. Its first live model establishes the revision.
    async requireLive(context: ExecutorRunContext) {
      const view = context.borrow(evaluation)
      if (isErr(view)) return view
      const result = await requireData(context)
      if (isErr(result)) return result
      const access = view.access(result.model)
      return access
        ? { ...result, ...access }
        : new Error('The KCL model was replaced.')
    },
    acquire(editor: Editor, onDispose: Parameters<typeof acquire>[1]) {
      // Grant both source capture and evaluation eligibility to untitled Areas.
      const executors = getExecutors()
      const source = executors.acquireExecutor(editor, capability)
      if (isErr(source)) return source
      onDispose(source.release)
      const lease = executors.acquireExecutor(editor, evaluation)
      if (isErr(lease)) return lease
      onDispose(lease.release)
      const live = lease.executor.retain(evaluation)
      if (isErr(live)) return live
      onDispose(live.release)
      return live.resource
    },
  }
}
