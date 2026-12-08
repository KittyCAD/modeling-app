import * as Effect from 'effect/Effect'
import * as Scope from 'effect/Scope'
import * as Exit from 'effect/Exit'
import * as ExecutionStrategy from 'effect/ExecutionStrategy'
import { effect, signal, untracked } from '@preact/signals-core'
import { acquireAutomaticExecution } from '@src/lib/executors/automatic'
import type {
  ExecutionInput,
  Executor,
} from '@src/lib/executors/registry/contract'
import type { KclExecutionCapability } from '@src/lib/kcl/execution/executor'
import type { KclViewExecution } from '@src/lib/kcl/modeling/viewExecution'
import { SceneExecutionDeferredOffline } from '@src/lib/kcl/scene/recovery'
import { reportRejection } from '@src/lib/trap'

const explicitRequests = new WeakSet<ExecutionInput>()

/** Render commands request a fresh capture even with automatic render disabled. */
export function requestKclRender(
  executor: Executor,
  capability: KclExecutionCapability
) {
  const before = executor.result(capability).peek().requested
  const result = executor.run(capability)
  const requested = executor.result(capability).peek().requested
  if (requested && requested !== before) explicitRequests.add(requested)
  return result
}

/** Source requests are shared; each scene independently consumes explicitly completed captures and settings policy. */
export function acquireKclExecutionPolicy(
  executor: Executor,
  capability: KclExecutionCapability,
  view: KclViewExecution,
  automatic: () => boolean,
  readRevision: () => unknown
) {
  const release = acquireAutomaticExecution(executor, capability, automatic)
  // Opening a model is an explicit initial request, including when automatic rendering is disabled.
  const initial = executor.result(capability).peek()
  if (!initial.completed && !initial.running)
    void requestKclRender(executor, capability).catch(reportRejection)
  let previous:
    | { completed: symbol; revision: unknown; explicit: boolean }
    | undefined
  const stop = effect(() => {
    const source = executor.result(capability).value
    const enabled = automatic()
    const revision = readRevision()
    const state = view.state.value
    if (state.running || (enabled && source.stale)) return
    if (!source.completed || !source.data || source.error) return
    if (
      previous?.completed === source.completed &&
      (!enabled || Object.is(state.revision, revision))
    )
      return
    previous = {
      completed: source.completed,
      revision,
      explicit:
        (!!source.input && explicitRequests.has(source.input)) ||
        (previous?.explicit === true &&
          state.error instanceof SceneExecutionDeferredOffline),
    }
    untracked(() => view.run(source.data!.sources))
  })
  const online = signal(navigator.onLine)
  let resumed = false
  const networkChanged = () => {
    if (!navigator.onLine) resumed = false
    online.value = navigator.onLine
  }
  window.addEventListener('online', networkChanged)
  window.addEventListener('offline', networkChanged)
  const stopResume = effect(() => {
    const state = view.state.value
    const enabled = automatic()
    // Request a fresh document capture, since the source or its dependencies
    // can change after the offline attempt. Track both the result and browser
    // connectivity so an online event during that attempt also releases it.
    if (
      !online.value ||
      state.running ||
      !(state.error instanceof SceneExecutionDeferredOffline) ||
      resumed ||
      (!enabled && !previous?.explicit)
    )
      return
    resumed = true
    untracked(() => {
      const request = previous?.explicit
        ? requestKclRender(executor, capability)
        : executor.run(capability)
      void request.catch(reportRejection)
    })
  })
  const lifetime = Effect.runSync(
    Scope.fork(executor.scope, ExecutionStrategy.sequential)
  )
  Effect.runSync(
    Scope.addFinalizer(
      lifetime,
      Effect.sync(() => {
        window.removeEventListener('online', networkChanged)
        window.removeEventListener('offline', networkChanged)
        stopResume()
        stop()
        release()
      })
    )
  )
  return () => {
    Effect.runSync(Scope.close(lifetime, Exit.void))
  }
}
