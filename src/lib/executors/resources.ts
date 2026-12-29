import { signal } from '@preact/signals-core'
import { createEditorCleanup } from '@src/lib/editors/lifecycle'
import type {
  Executor,
  ExecutorCapability,
  ResourceCapability,
} from '@src/lib/executors/registry/contract'
import { isErr } from '@src/lib/trap'
import * as Effect from 'effect/Effect'
import * as ExecutionStrategy from 'effect/ExecutionStrategy'
import * as Exit from 'effect/Exit'
import * as Scope from 'effect/Scope'

/** Each entry belongs to one executor and one installed contribution identity. */
export function createExecutorResources(scope: Scope.Scope) {
  type Entry = {
    resource: object
    readers: number
    close: () => void
  }
  const entries = new Map<ExecutorCapability, Entry>()
  const acquiring = new Set<ExecutorCapability>()
  const changed = signal(0)

  function remove(capability: ExecutorCapability) {
    const entry = entries.get(capability)
    if (!entry) return
    entries.delete(capability)
    entry.close()
    changed.value++
  }

  function currentResource<R extends object>(
    capability: ResourceCapability<R>
  ) {
    void changed.value
    // Only this exact contribution's acquire function can populate its entry.
    return entries.get(capability)?.resource as R | undefined
  }

  function retain<R extends object>(
    executor: Executor,
    capability: ResourceCapability<R>,
    eligible: () => boolean
  ) {
    if (!eligible()) return new Error(`Cannot retain ${capability.id}.`)
    let entry = entries.get(capability)
    if (!entry) {
      if (acquiring.has(capability))
        return new Error(`Recursive acquisition of ${capability.id}.`)
      acquiring.add(capability)
      const lifetime = Effect.runSync(
        Scope.fork(scope, ExecutionStrategy.sequential)
      )
      const cleanup = createEditorCleanup()
      Effect.runSync(Scope.addFinalizer(lifetime, Effect.sync(cleanup.dispose)))
      const close = () => Effect.runSync(Scope.close(lifetime, Exit.void))
      try {
        const resource = capability.acquire(executor, cleanup.onDispose)
        if (resource instanceof Error) return resource
        if (!eligible() || cleanup.closed)
          return new Error(`${capability.id} closed during acquisition.`)
        entry = { resource, readers: 0, close }
        entries.set(capability, entry)
      } catch (cause) {
        return isErr(cause) ? cause : new Error(String(cause))
      } finally {
        acquiring.delete(capability)
        if (!entry) close()
      }
    }
    const owner = entry
    if (++owner.readers === 1) changed.value++
    let released = false
    return {
      resource: owner.resource as R,
      release: () => {
        if (released || entries.get(capability) !== owner) return
        released = true
        if (--owner.readers === 0) remove(capability)
      },
    }
  }

  return { retain, currentResource, remove, keys: () => entries.keys() }
}
