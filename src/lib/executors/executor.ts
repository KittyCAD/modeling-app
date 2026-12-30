import {
  computed,
  effect,
  signal,
  untracked,
  type ReadonlySignal,
} from '@preact/signals-core'
import { editorMatchContext, matchesEditor } from '@src/lib/editors/matching'
import type { Editor } from '@src/lib/editors/registry/contract'
import { createExecutorResources } from '@src/lib/executors/resources'
import { createExecutorOutput } from '@src/lib/executors/output'
import type {
  CapabilityData,
  ExecutionInput,
  ExecutionResult,
  Executor,
  ExecutorCapability,
  ResourceCapability,
} from '@src/lib/executors/registry/contract'
import { isErr } from '@src/lib/trap'
import * as Effect from 'effect/Effect'
import * as Scope from 'effect/Scope'
import * as Exit from 'effect/Exit'

/** One explicit `run` request; input equality does not make two requests the same attempt. */
type Attempt = {
  input: ExecutionInput
  id: symbol
  controller: AbortController
  settled: PromiseWithResolvers<undefined>
  // Explicit requests continue even when all dependent readers leave.
  readers?: number
  waitingFor?: ExecutorCapability
  borrowed: Map<ExecutorCapability, () => void>
}

/**
 * Runs registry-contributed computations for one editor and retains their results.
 *
 * `input` observes the live document and capability dependencies; `run` captures
 * them for an attempt. An edit makes an older result stale without cancelling
 * that attempt or starting another. `acquireAutomaticExecution` supplies the
 * separate policy that requests work in response to input changes.
 *
 * Each capability has at most one active attempt and one completed result.
 * A newer request replaces only that capability's active attempt. Withdrawing
 * its registry contribution removes both; disposing ends all active attempts.
 */
export function createExecutor(
  editor: Editor,
  contributions: ReadonlySignal<readonly ExecutorCapability[]>,
  onEditorDestroyed: () => void,
  requested?: ReadonlySignal<readonly ExecutorCapability[]>
): { executor: Executor; dispose: () => void } {
  let disposed = false
  const scope = Effect.runSync(Scope.make())
  const resources = createExecutorResources(scope)
  // Key by the contributed object, not its public `id`: a replacement with the
  // same `id` must not inherit the old contribution's work or result.
  const active = new Map<ExecutorCapability, Attempt>()
  const completed = new Map<
    ExecutorCapability,
    {
      input: ExecutionInput
      id: symbol
      value: Record<string, unknown> | Error
    }
  >()
  // The maps are ordinary mutable collections. Publishing, starting, removing,
  // or disposing work increments this signal so result observations recompute.
  const changed = signal(0)
  const inputs = new WeakMap<
    ExecutorCapability,
    ReadonlySignal<ExecutionInput | undefined>
  >()
  // Cache a lazy observation per capability. Reading inputs never calls `execute`;
  // an installed contribution can also become ineligible as the editor changes.
  const input = (capability: ExecutorCapability) => {
    let observation = inputs.get(capability)
    if (!observation) {
      observation = computed(() => {
        const context = editorMatchContext(editor)
        if (
          !contributions.value.includes(capability) ||
          !(
            matchesEditor(capability.matches, context) ||
            (!editor.src.value &&
              (requested?.value.includes(capability) ?? false))
          )
        )
          return undefined
        return {
          src: context.src,
          contents: context.contents,
          revision:
            typeof capability.revision === 'function'
              ? capability.revision(executor)
              : capability.revision?.value,
        }
      })
      inputs.set(capability, observation)
    }
    return observation
  }
  const results = new WeakMap<
    ExecutorCapability,
    ReadonlySignal<ExecutionResult>
  >()
  const result = <C extends ExecutorCapability>(
    capability: C
  ): ReadonlySignal<ExecutionResult<CapabilityData<C>>> => {
    let observation = results.get(capability)
    if (!observation) {
      observation = computed(() => {
        void changed.value
        const last = completed.get(capability)
        const current = input(capability).value
        // Keep the last completion visible during a replacement run. Freshness
        // compares that completion with live inputs, not the pending request.
        // A returned error is also a completion; `stale` does not mean success.
        return {
          requested: active.get(capability)?.input ?? last?.input,
          input: last?.input,
          completed: last?.id,
          data: last?.value && !isErr(last.value) ? last.value : undefined,
          error: isErr(last?.value) ? last.value : undefined,
          running: active.has(capability),
          stale: !last || !current || !sameExecutionInput(last.input, current),
        } satisfies ExecutionResult
      })
      results.set(capability, observation)
    }
    // `results` stores observations for capabilities with different return types.
    // The map erases that relationship; each observation above reads only the
    // completion written for this same capability object by `publish`.
    // This assertion restores the type relationship; it performs no runtime check.
    return observation as ReadonlySignal<ExecutionResult<CapabilityData<C>>>
  }
  const initial = {
    src: editor.src.peek() ?? '',
    contents: editor.contents.peek(),
  }
  // The summary names the most recently requested document text. Individual
  // capability completions can describe older inputs; `result` exposes those.
  let latest = initial
  const output = computed(() => {
    void changed.value
    return createExecutorOutput(
      { ...latest, running: active.size > 0 },
      [...completed].map(
        ([capability, attempt]) => [capability, attempt.value] as const
      )
    )
  })
  function start(
    capability: ExecutorCapability,
    currentInput: ExecutionInput,
    forReader: boolean
  ) {
    // A repeated request for unchanged text still has its own identity.
    // Consumers can capture additional inputs once for each `requested` value.
    const captured = { ...currentInput }
    active.get(capability)?.controller.abort()
    const attempt: Attempt = {
      input: captured,
      id: Symbol(),
      controller: new AbortController(),
      settled: Promise.withResolvers<undefined>(),
      borrowed: new Map(),
      readers: forReader ? 0 : undefined,
    }
    active.set(capability, attempt)
    latest = captured
    changed.value++
    if (attempt.controller.signal.aborted) attempt.settled.resolve(undefined)
    else void execute(capability, attempt)
    return attempt
  }

  async function execute(capability: ExecutorCapability, attempt: Attempt) {
    const captured = attempt.input
    const signal = attempt.controller.signal
    function releaseResources() {
      for (const release of attempt.borrowed.values()) release()
      attempt.borrowed.clear()
    }
    function borrow<R extends object>(
      dependency: ResourceCapability<R>
    ): R | Error {
      if (signal.aborted || active.get(capability) !== attempt)
        return new Error('Execution has ended.')
      if (attempt.borrowed.has(dependency))
        return (
          executor.currentResource(dependency) ?? new Error('Resource closed.')
        )
      const lease = executor.retain(dependency)
      if (isErr(lease)) return lease
      if (signal.aborted) {
        lease.release()
        return new Error('Execution was cancelled.')
      }
      attempt.borrowed.set(dependency, lease.release)
      return lease.resource
    }
    let abort = () => {}
    // Let `run` settle on cancellation even if `execute` ignores its signal.
    // This does not stop the underlying promise; `publish` rejects late replies.
    const cancelled = new Promise<undefined>((resolve) => {
      abort = () => {
        resolve(undefined)
        releaseResources()
      }
      signal.addEventListener('abort', abort, { once: true })
    })
    // Cancellation can leave `execute` running. Only the attempt still stored
    // in `active` may replace the retained completion, including with an error.
    const publish = (value: Record<string, unknown> | Error) => {
      if (disposed || signal.aborted || active.get(capability) !== attempt)
        return
      active.delete(capability)
      completed.set(capability, { input: captured, id: attempt.id, value })
      changed.value++
    }
    try {
      // Call `execute` before the first `await`: adapters can capture imports
      // or settings while they still correspond to this request. Only text,
      // path, and the dependency revision are captured by this executor.
      const value = await Promise.race([
        Promise.resolve(
          capability.execute(captured.contents, {
            executor,
            borrow,
            requireResult: (dependency) => requireResult(attempt, dependency),
            editor,
            src: captured.src,
            signal,
          })
        ),
        cancelled,
      ])
      if (value !== undefined) publish(value)
    } catch (cause) {
      publish(isErr(cause) ? cause : new Error(String(cause)))
    } finally {
      signal.removeEventListener('abort', abort)
      releaseResources()
      attempt.settled.resolve(undefined)
    }
  }

  async function requireResult<C extends ExecutorCapability>(
    reader: Attempt,
    capability: C
  ): Promise<CapabilityData<C> | Error> {
    const signal = reader.controller.signal
    const current = input(capability).peek()
    if (
      disposed ||
      signal.aborted ||
      !current ||
      reader.input.src !== current.src ||
      reader.input.contents !== current.contents
    )
      return new Error(`Cannot request ${capability.id} for this editor.`)
    const state = result(capability)
    const last = state.peek()
    const value = (result: ExecutionResult<CapabilityData<C>>) =>
      result.error ??
      result.data ??
      new Error(`Missing result for ${capability.id}.`)
    // A later request may retry a transient failure. Readers joining the same
    // attempt still receive its single completion, including an error.
    if (!last.running && !last.stale && !last.error) return value(last)

    if (reader.waitingFor)
      return new Error('Await the previous dependency first.')
    const pending = active.get(capability)
    // Install the edge before starting work: execute can request its own input synchronously.
    const visited = new Set([reader])
    for (
      let next = pending;
      next;
      next = next.waitingFor && active.get(next.waitingFor)
    ) {
      if (visited.has(next))
        return new Error(`Cyclic execution dependency on ${capability.id}.`)
      visited.add(next)
    }
    if (pending && !sameExecutionInput(pending.input, current))
      return new Error(`A different input is running for ${capability.id}.`)
    reader.waitingFor = capability
    const attempt = pending ?? start(capability, current, true)
    if (attempt.readers !== undefined) attempt.readers++
    const cancelled = Promise.withResolvers<undefined>()
    const abort = () => cancelled.resolve(undefined)
    signal.addEventListener('abort', abort, { once: true })
    try {
      if (!signal.aborted)
        await Promise.race([attempt.settled.promise, cancelled.promise])
      const completed = state.peek()
      if (
        signal.aborted ||
        disposed ||
        completed.completed !== attempt.id ||
        completed.stale ||
        completed.running
      )
        return new Error(
          `The request for ${capability.id} is no longer current.`
        )
      return value(completed)
    } finally {
      reader.waitingFor = undefined
      signal.removeEventListener('abort', abort)
      if (
        attempt.readers !== undefined &&
        --attempt.readers === 0 &&
        active.get(capability) === attempt
      ) {
        active.delete(capability)
        attempt.controller.abort()
        changed.value++
      }
    }
  }

  const executor: Executor = {
    id: Symbol(editor.src.peek()),
    editor,
    scope,
    output,
    input,
    result,
    currentResource: resources.currentResource,
    retain: (capability) =>
      resources.retain(
        executor,
        capability,
        () => !disposed && !editor.signal.aborted && !!input(capability).peek()
      ),
    run: async (capability) => {
      if (disposed || editor.signal.aborted) return
      const current = input(capability).peek()
      if (current) await start(capability, current, false).settled.promise
    },
  }
  // Removing a registry contribution cancels and forgets its work. A matcher
  // becoming false instead makes `input` undefined and the retained result stale.
  // Mode leases also grant eligibility before a document has a filename.
  // Releasing the last such lease cancels otherwise ineligible pending work.
  let previousRequests: readonly ExecutorCapability[] = []
  const stop = effect(() => {
    const installed = contributions.value
    const modeRequests = requested?.value ?? []
    const withdrawn = previousRequests.filter(
      (capability) => !modeRequests.includes(capability)
    )
    previousRequests = modeRequests
    untracked(() => {
      let removed = false
      for (const [capability, attempt] of active) {
        if (
          [...attempt.borrowed.keys()].some(
            (dependency) => !installed.includes(dependency)
          )
        ) {
          active.delete(capability)
          attempt.controller.abort()
          removed = true
        }
      }
      for (const capability of new Set([
        ...resources.keys(),
        ...active.keys(),
        ...completed.keys(),
      ])) {
        if (installed.includes(capability)) {
          if (
            !editor.src.peek() &&
            withdrawn.includes(capability) &&
            !matchesEditor(capability.matches, editorMatchContext(editor))
          ) {
            active.get(capability)?.controller.abort()
            removed = active.delete(capability) || removed
          }
          continue
        }
        active.get(capability)?.controller.abort()
        active.delete(capability)
        resources.remove(capability)
        completed.delete(capability)
        inputs.delete(capability)
        removed = true
      }
      if (removed) changed.value++
    })
  })
  editor.signal.addEventListener('abort', onEditorDestroyed, { once: true })
  return {
    executor,
    dispose: () => {
      if (disposed) return
      disposed = true
      stop()
      editor.signal.removeEventListener('abort', onEditorDestroyed)
      for (const attempt of active.values()) attempt.controller.abort()
      active.clear()
      for (const capability of resources.keys()) resources.remove(capability)
      changed.value++
      // Stop accepting replies before starting asynchronous resource cleanup.
      // Policies such as `acquireAutomaticExecution` register cleanup in `scope`;
      // this synchronous disposer does not wait for their finalizers to finish.
      Effect.runFork(Scope.close(scope, Exit.void))
    },
  }
}

/**
 * Revisions are opaque dependency tokens, not values for this module to inspect.
 * A capability must change its revision identity when those dependencies change;
 * that producer contract makes `Object.is` sufficient for freshness comparisons.
 */
export function sameExecutionInput(a: ExecutionInput, b: ExecutionInput) {
  return (
    a.src === b.src &&
    a.contents === b.contents &&
    Object.is(a.revision, b.revision)
  )
}
