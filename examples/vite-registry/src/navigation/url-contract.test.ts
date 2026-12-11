import { equal } from 'node:assert/strict'
import { test } from 'node:test'
import { contribute, factory } from '../core/architecture.ts'
import { createRegistry } from '../core/registry.ts'
import { workspaceUrl } from '../workspace/url.ts'
import { viewUrl } from './url-contract.ts'

test('URL contributions can hydrate a view and publish independent changes together', () => {
  const sourceTag = factory({
    create: () => ({
      exports: undefined,
      items: [
        contribute(viewUrl.loaders, () => undefined),
        contribute(viewUrl.publishers, (_view, current) => {
          const next = new URL(current)
          next.searchParams.set('source', 'prototype')
          return next
        }),
      ],
    }),
  })
  const registry = createRegistry(viewUrl, [sourceTag, workspaceUrl])
  const hydrate = registry.read(viewUrl.loaders)
  const publish = registry.read(viewUrl.publishers)
  const incoming = new URL('https://example.test/demo?theme=dark')

  equal(hydrate(incoming), 'landing')
  const shared = publish('workspace', incoming)
  equal(shared.href, 'https://example.test/demo?theme=dark&source=prototype#workspace')
  equal(hydrate(shared), 'workspace')
  equal(publish('landing', shared).href, 'https://example.test/demo?theme=dark&source=prototype')
  equal(incoming.href, 'https://example.test/demo?theme=dark')
})
