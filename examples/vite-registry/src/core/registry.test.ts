import { deepEqual, throws } from 'node:assert/strict'
import { test } from 'node:test'
import { contract, contribute, facet, factory } from './architecture.ts'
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
