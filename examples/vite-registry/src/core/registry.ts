import type { Contract, Facet, Factory, Instance } from './architecture.ts'

export function createRegistry(contract: Contract, staticFactories: readonly Factory[]) {
  let liveFactories = new Map<string, Factory>()
  let instances = new Map<Factory, Instance<unknown>>()
  let published = new Map<symbol, unknown>()
  const listeners = new Set<() => void>()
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
    const inputs = new Map(Object.values(contract).map((facet) => [facet.key, [] as unknown[]]))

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

    try {
      staticFactories.forEach(acquire)
      for (const factory of nextLive.values()) acquire(factory)
      for (const instance of next.values()) {
        for (const binding of instance.items ?? []) {
          binding.register((facet, value) => {
            const items = inputs.get(facet.key)
            if (!items) throw new Error('Contribution targets an unknown facet')
            items.push(value)
          })
        }
      }
      published = new Map(
        Object.values(contract).map((facet) => [
          // A binding records a value alongside the exact facet that typed it.
          facet.key, facet.combine(inputs.get(facet.key) as never[]),
        ]),
      )
    } catch (error) {
      disposeRemoved(next, instances)
      throw error
    }

    const previous = instances
    instances = next
    liveFactories = nextLive
    disposeRemoved(previous, next)
    for (const listener of listeners) listener()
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
      if (!published.has(facet.key)) throw new Error('Cannot read an unknown facet')
      return published.get(facet.key) as Output
    },
    observe(listener: () => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    replaceLive,
    dispose() {
      if (disposed) return
      disposed = true
      const previous = instances
      instances = new Map()
      liveFactories.clear()
      published.clear()
      listeners.clear()
      disposeRemoved(previous, instances)
    },
  }
}
