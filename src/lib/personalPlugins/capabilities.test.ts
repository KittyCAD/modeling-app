import { expect, it, afterEach } from 'vitest'
import { requireSuccess } from '@src/lib/editors/testViews'
import { createPluginInstallations } from '@src/lib/personalPlugins/installations'
import { compilePlugin } from '@src/lib/personalPlugins/source'
import { pluginStorageFixture } from '@src/lib/personalPlugins/testSupport'
import type { PluginRuntime } from '@src/lib/personalPlugins/runtime'

function source(
  id: string,
  provides: string[] = [],
  requires: string[] = [],
  version = '1.0.0'
) {
  const metadata = {
    id,
    name: id,
    version,
    apiVersion: 1,
    permissions: [],
    provides,
    requires,
  }
  return compilePlugin(`export default { metadata: ${JSON.stringify(metadata)}, activate(zds) {
    zds.contribute('command', {id:'test',title:'Test',run() {}})
  }}`)
}
const catalog = 'fasteners/catalog'
const prices = 'fasteners/prices'
const furniture = 'furniture/parts'

function open(fixture = pluginStorageFixture()) {
  const live = new Map<string, PluginRuntime>()
  const manager = createPluginInstallations({
    storage: async () => fixture.storage,
    readSource: async () => '',
    notify: () => {},
    publish: async (id, runtime) => {
      if (runtime) live.set(id, runtime)
      else live.delete(id)
      return undefined
    },
  })
  const install = async (
    id: string,
    provides: string[] = [],
    requires: string[] = [],
    version?: string
  ) =>
    manager.install(
      requireSuccess(await source(id, provides, requires, version)),
      { kind: 'snapshot' },
      new Set()
    )
  const active = () =>
    manager.entries.value
      .filter((e) => live.has(e.installation.id))
      .map((e) => e.installation.pluginId)
      .sort()
  const entry = (id: string) =>
    manager.entries.value.find((e) => e.installation.pluginId === id)!
  cleanups.push(manager.dispose)
  return { manager, fixture, install, active, entry, live }
}
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const dispose of cleanups.splice(0)) await dispose()
})

it.each([
  'catalog',
  'fasteners/catalog@1',
  'fasteners/catalog/extra',
  'fasteners/catalog@0',
  'fasteners/catalog@latest',
  'fasteners/catalog@^1',
  'fasteners/catalog@1.2.3',
  'fasteners/catalog@01',
])('rejects malformed or versioned capability %s', async (id) => {
  expect(await source('furniture', [], [id])).toBeInstanceOf(Error)
  expect(await source('fasteners', [id])).toBeInstanceOf(Error)
})
it('rejects impersonated providers and self-dependencies', async () => {
  expect(await source('other', [catalog])).toBeInstanceOf(Error)
  expect(await source('fasteners', [catalog], [prices])).toBeInstanceOf(Error)
})
it('keeps one provider across releases and blocks updates that strand either consumer', async () => {
  const h = open()
  requireSuccess(await h.manager.restore())
  expect((await h.install('sheet', [], [prices]))?.message).toContain(prices)
  expect(h.fixture.contents).toBeUndefined()
  requireSuccess(await h.install('fasteners', [catalog, prices], [], '2.4.0'))
  requireSuccess(await h.install('furniture', [furniture], [catalog]))
  requireSuccess(await h.install('sheet', [], [prices]))
  const saved = h.fixture.contents
  expect(
    (await h.install('fasteners', [prices], [], '3.0.0'))?.message
  ).toContain('furniture')
  expect(
    (await h.install('fasteners', [catalog, prices], [furniture]))?.message
  ).toMatch(/Circular/)
  expect(h.fixture.contents).toBe(saved)
  expect(h.active()).toEqual(['fasteners', 'furniture', 'sheet'])
  requireSuccess(await h.install('fasteners', [catalog, prices], [], '3.0.1'))
  await h.manager.settled()
  expect(h.active()).toEqual(['fasteners', 'furniture', 'sheet'])
  expect(h.entry('fasteners').installation.version).toBe('3.0.1')
})
it('stops transitive consumers and restores them in dependency order even after reinstalling the provider last', async () => {
  const h = open()
  requireSuccess(await h.manager.restore())
  requireSuccess(await h.install('fasteners', [catalog]))
  requireSuccess(await h.install('furniture', [furniture], [catalog]))
  requireSuccess(await h.install('shop', [], [furniture]))
  const old = h.live.get(h.entry('shop').installation.id)!
  const id = h.entry('fasteners').installation.id
  const disabling = h.manager.setEnabled(id, false)
  expect(old.invoke(0)).toBeInstanceOf(Error)
  requireSuccess(await disabling)
  await h.manager.settled()
  expect(h.active()).toEqual([])
  requireSuccess(await h.manager.uninstall(id))
  requireSuccess(await h.install('fasteners', [catalog]))
  await h.manager.settled()
  expect(h.active()).toEqual(['fasteners', 'furniture', 'shop'])
  await h.manager.dispose()
  const next = open(h.fixture)
  requireSuccess(await next.manager.restore())
  await next.manager.settled()
  expect(next.active()).toEqual(['fasteners', 'furniture', 'shop'])
})

it('keeps a consumer blocked when its provider cannot start and recovers on retry', async () => {
  const h = open()
  requireSuccess(await h.manager.restore())
  requireSuccess(await h.install('fasteners', [catalog]))
  requireSuccess(await h.install('furniture', [], [catalog]))
  const provider = h.entry('fasteners').installation
  if (provider.source.kind !== 'snapshot') throw new Error('Expected snapshot')
  const path = h.fixture.snapshotPath(provider.source.reference)
  const saved = h.fixture.files.get(path)!
  await h.manager.dispose()
  h.fixture.files.delete(path)
  const restarted = open(h.fixture)
  requireSuccess(await restarted.manager.restore())
  await restarted.manager.settled()
  expect(restarted.active()).toEqual([])
  expect(restarted.entry('furniture').status.value).toContain(catalog)
  h.fixture.files.set(path, saved)
  requireSuccess(await restarted.manager.retry(provider.id))
  await restarted.manager.settled()
  expect(restarted.active()).toEqual(['fasteners', 'furniture'])
})

it('matches the named capability and keeps the provider’s grants private', async () => {
  const h = open()
  requireSuccess(await h.manager.restore())
  const provider = requireSuccess(
    await compilePlugin(`export default {
    metadata:{id:"fasteners",name:"Fasteners",apiVersion:1,permissions:["ui.notify"],provides:["fasteners/prices"]},
    activate(){}
  }`)
  )
  requireSuccess(
    await h.manager.install(
      provider,
      { kind: 'snapshot' },
      new Set(['ui.notify'])
    )
  )
  expect((await h.install('furniture', [], [catalog]))?.message).toContain(
    catalog
  )
  requireSuccess(await h.install('sheet', [], [prices]))
  expect(h.entry('sheet').granted.value).toEqual([])
  requireSuccess(
    await h.manager.revokePermissions(h.entry('fasteners').installation.id)
  )
  await h.manager.settled()
  expect(h.active()).toEqual([])
})
