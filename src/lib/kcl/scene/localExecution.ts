import { signal as createSignal } from '@preact/signals-core'
import type { KclVersion } from '@rust/kcl-lib/bindings/KclVersion'
import type { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import { sameSource } from '@src/lib/kcl/execution/inspectGeometry'
import type { KclRuntime } from '@src/lib/kcl/execution/runtime'
import {
  type KclSourceSnapshot,
  sourceCapture,
} from '@src/lib/kcl/execution/sources'
import type {
  ConnectionDisposition,
  SceneTransportLease,
} from '@src/lib/kcl/scene/connectionHandoff'
import { SceneExecutionEvents } from '@src/lib/kcl/scene/execution'
import { reportRejection } from '@src/lib/trap'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'

type Model = SceneTransportLease & { runtime: KclRuntime }
type Open = (signal: AbortSignal) => Promise<Model | Error>
type Borrow = Exclude<ReturnType<KclRuntime['borrowModel']>, Error>
type Invalidate = () => Promise<void>

/** Each editor executor has one live geometry session. A failed or disconnected
 * generation must never be handed to a reconnecting viewport. */
export function createLocalExecutions() {
  interface Entry {
    wasm: ModuleType
    version?: KclVersion
    token?: string
    users: number
    pending: Promise<ReturnType<typeof shareModel> | Error>
    controller: AbortController
    model?: Model
  }
  const entries = new WeakMap<object, Entry>()
  return async (
    key: object,
    wasm: ModuleType,
    version: KclVersion | undefined,
    token: string | undefined,
    open: Open,
    signal: AbortSignal,
    revision: () => string
  ) => {
    let entry = entries.get(key)
    if (
      !entry ||
      entry.wasm !== wasm ||
      entry.version !== version ||
      entry.token !== token ||
      (entry.model && !entry.model.manager.isReady)
    ) {
      const controller = new AbortController()
      const created: Entry = {
        wasm,
        version,
        token,
        controller,
        users: 0,
        pending: open(controller.signal).then((model) => {
          if (model instanceof Error) return model
          created.model = model
          if (created.users > 1 || signal.aborted)
            model.detachFromPresentation?.()
          return shareModel(model, revision, () => {
            // Reserve the sole viewport's warm model before any sketch mutation.
            // A viewport opened mid-sketch must acquire a complete model of its own.
            if (created.users !== 1 || entries.get(key) !== created) return
            entries.delete(key)
            return () => {
              if (entries.has(key)) return false
              entries.set(key, created)
              return true
            }
          })
        }),
      }
      entry = created
      entries.set(key, entry)
    }
    const current = entry
    current.users++
    if (current.users === 2) current.model?.detachFromPresentation?.()
    let released = false
    const release = async (disposition: ConnectionDisposition = 'drop') => {
      if (released) return
      released = true
      if (--current.users) return
      if (entries.get(key) === current) entries.delete(key)
      if (!current.model) current.controller.abort()
      const shared = await current.pending.catch(() => undefined)
      if (shared && !(shared instanceof Error))
        await close(shared.model, disposition)
    }
    const cancel = () => {
      void release().catch(reportRejection)
    }
    signal.addEventListener('abort', cancel, { once: true })
    try {
      if (signal.aborted) cancel()
      const shared = await current.pending
      if (shared instanceof Error || signal.aborted) {
        await release()
        return shared instanceof Error
          ? shared
          : new Error('The KCL scene closed')
      }
      return { shared, release }
    } catch (error) {
      await release()
      return error instanceof Error
        ? error
        : new Error('Unable to open local geometry', { cause: error })
    } finally {
      signal.removeEventListener('abort', cancel)
    }
  }
}
export type LocalExecutions = ReturnType<typeof createLocalExecutions>

function close(model: Model, disposition: ConnectionDisposition = 'drop') {
  return model.release(model.runtime.dispose(), disposition)
}

/** Idle machines observe one native model. A full execution retires every
 * attached machine before replacing its artifact graph. */
function shareModel(
  model: Model,
  revision: () => string,
  reserve: () => (() => boolean) | undefined
) {
  const { runtime } = model
  const readers = new Set<Invalidate>()
  let lease: Borrow | undefined
  let previous:
    | {
        capture: symbol
        revision: string
        result: ReturnType<KclRuntime['execute']>
      }
    | undefined
  return {
    model,
    reserve() {
      const restore = reserve()
      if (!restore) return
      return () => {
        // The same capture may have returned a sketch-only result during the
        // edit. Let the runtime match it against the completed model again.
        previous = undefined
        return restore()
      }
    },
    attach(invalidate: Invalidate) {
      if (!lease) {
        const borrowed = runtime.borrowModel(async () => {
          await Promise.all([...readers].map((stop) => stop()))
        })
        if (borrowed instanceof Error) return borrowed
        lease = borrowed
      }
      readers.add(invalidate)
      return {
        ...lease,
        release() {
          readers.delete(invalidate)
          if (!readers.size) {
            lease?.release()
            lease = undefined
          }
        },
      }
    },
    execute(snapshot: KclSourceSnapshot, configuration?: object) {
      const capture = sourceCapture(snapshot)
      const key = revision()
      if (previous?.capture === capture && previous.revision === key)
        return previous.result
      const result = runtime.execute(snapshot, configuration)
      void result.catch(() => {
        if (previous?.result === result) previous = undefined
      })
      previous = { capture, revision: key, result }
      return result
    },
  }
}

/** Keep the viewport and its interaction bindings stable while the native
 * context changes. Only the active model can publish events to this area. */
export function localView(
  shared: ReturnType<typeof shareModel>,
  manager: ConnectionManager,
  open: Open,
  signal: AbortSignal,
  editorText?: () => string,
  replaceScene?: () => void
) {
  const base = shared.model
  const active = createSignal(base.runtime)
  const events = new EventTarget()
  let draft: Model | undefined
  let restore: (() => boolean) | undefined
  let owner: Invalidate | undefined
  let lease: Borrow | undefined
  let disposed = false
  let joining: Promise<void> | undefined
  let lastConfiguration: object | undefined
  let received = false
  let forkSource: KclSourceSnapshot | undefined
  let lastCapture: KclSourceSnapshot | undefined
  const done = (event: Event) => {
    received = true
    events.dispatchEvent(
      new CustomEvent(SceneExecutionEvents.ExecutionDone, {
        detail: (event as CustomEvent).detail,
      })
    )
  }
  const progress = () =>
    events.dispatchEvent(new Event(SceneExecutionEvents.ModelingResponse))
  let detachPreviews: (() => void) | undefined
  function detach() {
    detachPreviews?.()
    const { events } = active.peek()
    events.removeEventListener(SceneExecutionEvents.ExecutionDone, done)
    events.removeEventListener(SceneExecutionEvents.ModelingResponse, progress)
  }
  function activate(model: Model) {
    detach()
    detachPreviews = manager.useLocalTransport(model.manager)
    active.value = model.runtime
    received = false
    model.runtime.events.addEventListener(
      SceneExecutionEvents.ExecutionDone,
      done
    )
    model.runtime.events.addEventListener(
      SceneExecutionEvents.ModelingResponse,
      progress
    )
  }
  activate(base)
  function replay() {
    if (
      received ||
      disposed ||
      !active.peek().sources.peek() ||
      active.peek().executing.peek()
    )
      return
    done(
      new CustomEvent(SceneExecutionEvents.ExecutionDone, {
        detail: {
          successful: !active.peek().failed.peek(),
          hasErrors: active.peek().failed.peek(),
          isInterrupted: false,
        },
      })
    )
  }
  async function fork() {
    const invalidate = owner
    const snapshot = base.runtime.sources.peek()
    if (draft) return draft.runtime.state.peek()
    if (restore) return
    if (!invalidate || !snapshot || disposed || signal.aborted)
      return Promise.reject(
        new Error('The model is no longer available for sketching')
      )
    restore = shared.reserve()
    if (restore) return
    const model = await open(signal)
    if (model instanceof Error) return Promise.reject(model)
    try {
      await model.runtime.execute(snapshot, lastConfiguration)
      if (
        signal.aborted ||
        disposed ||
        owner !== invalidate ||
        base.runtime.sources.peek() !== snapshot
      )
        return Promise.reject(
          new Error('The model changed while entering sketch mode')
        )
      const edit = model.runtime.borrowModel(invalidate)
      if (edit instanceof Error) return Promise.reject(edit)
      lease?.release()
      lease = edit
      forkSource = snapshot
      draft = model
      activate(model)
      return model.runtime.state.peek()
    } finally {
      if (draft !== model) await close(model)
    }
  }
  function finishInPlaceEdit() {
    const restoreModel = restore
    restore = undefined
    // If another viewport established the shared model, reconnect to it
    // through the session so its transport and disconnect watcher agree.
    if (restoreModel && !disposed && !signal.aborted && !restoreModel())
      replaceScene?.()
  }
  async function join(publish: boolean) {
    const privateModel = draft
    if (!privateModel) return
    const snapshot = privateModel.runtime.sources.peek()
    await owner?.()
    if (disposed) return
    draft = undefined
    activate(base)
    await close(privateModel)
    if (disposed || !publish || !snapshot) return
    // The editor may already have sent this capture to a sibling. Never
    // replace a newer shared model with the outgoing sketch's private copy.
    const current = base.runtime.sources.peek()
    const latest = editorText
      ? new TextDecoder().decode(snapshot.files.get(snapshot.src)) ===
        editorText()
      : current === forkSource
    if (current && latest && !sameSource(current, snapshot)) {
      const capture =
        lastCapture && sameSource(snapshot, lastCapture)
          ? lastCapture
          : snapshot
      await shared.execute(capture, lastConfiguration)
    }
    replay()
  }
  const runtime: KclRuntime = {
    get state() {
      return active.value.state
    },
    get ast() {
      return active.value.ast
    },
    get sources() {
      return active.value.sources
    },
    get executedSource() {
      return active.value.executedSource
    },
    get version() {
      return active.value.version
    },
    get parseDiagnostics() {
      return active.value.parseDiagnostics
    },
    get fileSettings() {
      return active.value.fileSettings
    },
    get executionRevision() {
      return active.value.executionRevision
    },
    get executionElapsedMs() {
      return active.value.executionElapsedMs
    },
    get executing() {
      return active.value.executing
    },
    get logs() {
      return active.value.logs
    },
    get machineFailure() {
      return active.value.machineFailure
    },
    get failed() {
      return active.value.failed
    },
    events,
    nativeContextHost: {
      forkForSketch: fork,
      create: () => active.peek().nativeContextHost.create(),
      projectSourceFiles: () =>
        active.peek().nativeContextHost.projectSourceFiles(),
      run: (work) => active.peek().nativeContextHost.run(work),
      deliverResponse: (work) =>
        active.peek().nativeContextHost.deliverResponse(work),
    },
    exportModel: (...args) => active.peek().exportModel(...args),
    runExport: (visibility, work) => active.peek().runExport(visibility, work),
    interrupt: () => active.peek().interrupt(),
    borrowModel(invalidate) {
      if (owner || disposed)
        return new Error('This area already owns a machine')
      if (draft) return new Error('The sketch is still closing')
      const borrowed = shared.attach(invalidate)
      if (borrowed instanceof Error) return borrowed
      owner = invalidate
      lease = borrowed
      return {
        source: (text, result) => {
          if (owner === invalidate) lease?.source(text, result)
        },
        editSketchSource: (text) =>
          owner === invalidate ? lease?.editSketchSource(text) : 'defer',
        rebuild: (live) =>
          owner === invalidate && lease
            ? lease.rebuild(live)
            : Promise.resolve(undefined),
        publish: (text, state) => {
          if (owner === invalidate) lease?.publish(text, state)
        },
        completed: (detail, error) => {
          if (owner === invalidate) lease?.completed(detail, error)
        },
        release() {
          if (owner !== invalidate) return
          lease?.release()
          lease = undefined
          owner = undefined
          finishInPlaceEdit()
          if (draft && !joining && !disposed) {
            joining = join(false).finally(() => {
              joining = undefined
            })
            void joining.catch(reportRejection)
          }
        },
      }
    },
    async execute(snapshot, configuration) {
      if (joining) await joining
      if (disposed) return Promise.reject(new Error('The KCL scene closed'))
      lastCapture = snapshot
      lastConfiguration = configuration
      if (draft) {
        const privateModel = draft
        // A change to imports or settings can retire the machine during
        // execute. Finish that request on the shared runtime after cleanup.
        try {
          const result = await privateModel.runtime.execute(
            snapshot,
            configuration
          )
          if (owner && draft === privateModel) return result
        } catch (error) {
          if (disposed || (owner && draft === privateModel))
            return Promise.reject(error)
        }
        if (joining) await joining
      }
      if (disposed) return Promise.reject(new Error('The KCL scene closed'))
      const result = await shared.execute(snapshot, configuration)
      replay()
      return result
    },
    async dispose() {
      disposed = true
      detach()
      await owner?.()
      if (draft) await close(draft)
    },
  }
  return {
    runtime,
    isDraft: () => draft !== undefined || restore !== undefined,
    rejoin: () => {
      finishInPlaceEdit()
      if (draft && !joining && !disposed)
        joining = Promise.resolve()
          .then(() => join(true))
          .finally(() => {
            joining = undefined
          })
      return joining
    },
  }
}
