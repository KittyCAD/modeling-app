import { deepEqual, throws } from 'node:assert/strict'
import { test } from 'node:test'
import { effect, signal } from '@preact/signals-core'
import { contract, contribute, contributeFrom, facet, factory } from './architecture.ts'
import { createRegistry } from './registry.ts'

test('closing a registry disposes its live and static factories before their shared dependency', () => {
  const disposed: string[] = []
  const labels = facet((items: readonly string[]) => items)
  const shared = factory({
    create: () => ({
      exports: 'workspace',
      dispose: () => { disposed.push('shared') },
    }),
  })
  const staticFactory = factory({
    dependencies: { shared },
    create: ({ shared }) => ({
      exports: undefined,
      items: [contribute(labels, shared)],
      dispose: () => { disposed.push('static') },
    }),
  })
  const liveFactory = factory({
    dependencies: { shared },
    create: ({ shared }) => ({
      exports: undefined,
      items: [contribute(labels, `${shared} plugin`)],
      dispose: () => { disposed.push('live') },
    }),
  })

  const registry = createRegistry(contract({ labels }), [staticFactory])
  registry.replaceLive('plugin', liveFactory)
  deepEqual(registry.read(labels), ['workspace', 'workspace plugin'])
  registry.dispose()
  registry.dispose()

  deepEqual(disposed, ['live', 'static', 'shared'])
  throws(() => registry.replaceLive('plugin', liveFactory), /disposed/)
})

test('a changing contribution updates its facet until the view unsubscribes', () => {
  const subscriptions: string[] = []
  const label = signal('Load extension', {
    watched: () => { subscriptions.push('watching') },
    unwatched: () => { subscriptions.push('released') },
  })
  const header = facet((items: readonly string[]) => items)
  const status = facet((items: readonly string[]) => items)
  const controls = factory({
    create: () => ({
      exports: undefined,
      items: [
        contributeFrom(header, () => label.value),
        contribute(status, 'Local workspace'),
      ],
    }),
  })
  const registry = createRegistry(contract({ header, status }), [controls])
  const headerItems = registry.observe(header)
  const statusItems = registry.observe(status)
  const renderedHeaders: (readonly string[])[] = []
  const renderedStatuses: (readonly string[])[] = []
  const stopHeader = effect(() => { renderedHeaders.push(headerItems.value) })
  const stopStatus = effect(() => { renderedStatuses.push(statusItems.value) })

  label.value = 'Loading…'
  label.value = 'Unload extension'
  deepEqual(renderedHeaders, [['Load extension'], ['Loading…'], ['Unload extension']])
  deepEqual(renderedStatuses, [['Local workspace']])

  stopHeader()
  stopStatus()
  registry.dispose()
  label.value = 'Load extension'
  deepEqual(subscriptions, ['watching', 'released'])
  deepEqual(renderedHeaders, [['Load extension'], ['Loading…'], ['Unload extension']])
})
