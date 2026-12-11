import { batch, computed, signal } from '@preact/signals-core'
import type { ReadonlySignal } from '@preact/signals-core'
import type { Contract, Facet, Factory, Instance } from './architecture.ts'

export function createRegistry(contract: Contract, staticFactories: readonly Factory[]) {
  let liveFactories = new Map<string, Factory>()
  let instances = new Map<Factory, Instance<unknown>>()
  const published = signal(new Map<symbol, ReadonlySignal<unknown>>())
  let disposed = false

  function disposeRemoved(
    previous: Map<Factory, Instance<unknown>>,
    retained: Map<Factory, Instance<unknown>>,
  ) {
    // Dependencies are inserted before consumers and disposed after them.
    for (const [factory, instance] of [...previous].reverse()) {
      if (retained.has(factory)) continue
      try {
        instance.dispose?.()
      } catch (error) {
        console.error('Could not dispose a factory', error)
      }
    }
  }

  function reconcile(nextLive: Map<string, Factory>) {
    const next = new Map<Factory, Instance<unknown>>()
    const acquiring = new Set<Factory>()
    const inputs = new Map(Object.values(contract).map((facet) => [
      facet.key, [] as (() => unknown)[],
    ]))

    function acquire(factory: Factory): Instance<unknown> {
      const shared = next.get(factory)
      if (shared) return shared
      if (acquiring.has(factory)) throw new Error('Circular factory dependency')
      acquiring.add(factory)
      const dependencies = Object.fromEntries(
        Object.entries(factory.dependencies).map(([key, dependency]) => [key, acquire(dependency).exports]),
      )
      const instance = instances.get(factory) ?? factory.create(dependencies)
      next.set(factory, instance)
      acquiring.delete(factory)
      return instance
    }

    const outputs = new Map<symbol, ReadonlySignal<unknown>>()
    try {
      staticFactories.forEach(acquire)
      for (const factory of nextLive.values()) acquire(factory)
      for (const instance of next.values()) {
        for (const binding of instance.items ?? []) {
          binding.register((facet, source) => {
            const items = inputs.get(facet.key)
            if (!items) throw new Error('Contribution targets an unknown facet')
            items.push(source)
          })
        }
      }
      for (const facet of Object.values(contract)) {
        // Each source belongs to the exact facet that typed its output.
        const sources = inputs.get(facet.key) as (() => never)[]
        const output = computed(() => facet.combine(sources.map((source) => source())))
        output.peek()
        outputs.set(facet.key, output)
      }
    } catch (error) {
      disposeRemoved(next, instances)
      throw error
    }

    const previous = instances
    instances = next
    liveFactories = nextLive
    batch(() => {
      published.value = outputs
      disposeRemoved(previous, next)
    })
  }

  function replaceLive(id: string, factory?: Factory) {
    if (disposed) throw new Error('The registry has been disposed')
    const nextLive = new Map(liveFactories)
    if (factory) nextLive.set(id, factory)
    else nextLive.delete(id)
    reconcile(nextLive)
  }

  reconcile(liveFactories)
  return {
    read<Output>(facet: Facet<never, Output>): Output {
      const output = published.value.get(facet.key)
      if (!output) throw new Error('Cannot read an unknown facet')
      return output.value as Output
    },
    observe<Output>(facet: Facet<never, Output>): ReadonlySignal<Output> {
      if (!published.peek().has(facet.key)) throw new Error('Cannot observe an unknown facet')
      return computed(() => {
        const output = published.value.get(facet.key)
        return output ? output.value as Output : facet.combine([])
      })
    },
    replaceLive,
    dispose() {
      if (disposed) return
      disposed = true
      const previous = instances
      instances = new Map()
      liveFactories.clear()
      batch(() => {
        published.value = new Map()
        disposeRemoved(previous, instances)
      })
    },
  }
}
