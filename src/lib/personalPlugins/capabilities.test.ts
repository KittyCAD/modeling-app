import { firstCommand } from '@src/lib/personalPlugins/testCommand'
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
    storage: fixture.storage,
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
    manager.settings.entries.value
      .filter((e) => live.has(e.installation.id))
      .map((e) => e.installation.pluginId)
      .sort()
  const entry = (id: string) =>
    manager.settings.entries.value.find((e) => e.installation.pluginId === id)!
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
  expect((await h.install('sheet', [], [prices]))?.message).toContain(
    'Install the “fasteners” plugin first'
  )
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
  ).toMatch(/wait for each other/)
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
  const disabling = h.manager.settings.setEnabled(id, false)
  expect(firstCommand(old)()).toBeInstanceOf(Error)
  requireSuccess(await disabling)
  await h.manager.settled()
  expect(h.active()).toEqual([])
  requireSuccess(await h.manager.settings.uninstall(id))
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
  expect(restarted.entry('furniture').status).toContain('Waiting for fasteners')
  h.fixture.files.set(path, saved)
  requireSuccess(await restarted.manager.settings.retry(provider.id))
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
    'Fasteners does not provide'
  )
  requireSuccess(await h.install('sheet', [], [prices]))
  expect(h.entry('sheet').grants).toEqual([])
  requireSuccess(
    await h.manager.settings.revokePermissions(
      h.entry('fasteners').installation.id
    )
  )
  await h.manager.settled()
  expect(h.active()).toEqual([])
})

it('checks each consumer of one catalog against the fields it uses', async () => {
  const h = open()
  requireSuccess(await h.manager.restore())
  async function install(id: string, fields: string) {
    const declaration = id === 'fasteners' ? 'provides' : 'requires'
    const plugin = requireSuccess(
      await compilePlugin(`
      export interface PluginContracts {
        'fasteners/catalog': { find: (q: { diameter: number }) => { ${fields} }[] }
      }
      export default {
        metadata: { id: '${id}', name: '${id}', apiVersion: 1, permissions: [],
          ${declaration}: ['fasteners/catalog'] },
        activate() {}
      }`)
    )
    return h.manager.install(plugin, { kind: 'snapshot' }, new Set())
  }

  requireSuccess(await install('fasteners', 'length: number; price: number'))
  requireSuccess(await install('furniture', 'length: number'))
  requireSuccess(await install('estimator', 'price: number'))
  const saved = h.fixture.contents
  expect((await install('fasteners', 'length: number'))?.message).toContain(
    'would stop estimator'
  )
  expect((await install('fasteners', 'price: number'))?.message).toContain(
    'would stop furniture'
  )
  expect(h.fixture.contents).toBe(saved)
  expect(h.active()).toEqual(['estimator', 'fasteners', 'furniture'])
})

it('protects an installed consumer after restart even when the provider keeps its name and version', async () => {
  const h = open()
  requireSuccess(await h.manager.restore())
  async function typed(id: string, method: string) {
    const key = id === 'fasteners' ? 'provides' : 'requires'
    return requireSuccess(
      await compilePlugin(`export interface PluginContracts { "fasteners/catalog": { find: ${method} } }
 export default { metadata: { id:"${id}", name:"${id}", apiVersion:1, permissions:[], ${key}:["fasteners/catalog"] }, activate(){} }`)
    )
  }
  const original = '(query:{diameter:number})=>{length:number}[]'
  const add = (
    app: ReturnType<typeof open>,
    plugin: Awaited<ReturnType<typeof typed>>
  ) => app.manager.install(plugin, { kind: 'snapshot' }, new Set())
  requireSuccess(await add(h, await typed('fasteners', original)))
  requireSuccess(await add(h, await typed('furniture', original)))
  await h.manager.dispose()
  const restarted = open(h.fixture)
  requireSuccess(await restarted.manager.restore())
  await restarted.manager.settled()
  const before = h.fixture.contents
  for (const changed of [
    '(q:{diameter:number;material:string})=>{length:number}[]',
    '(q:{diameter:number})=>{length?:number}[]',
    '(q:{diameter:string})=>{length:number}[]',
  ]) {
    const error = await add(restarted, await typed('fasteners', changed))
    expect(error?.message).toContain('would stop furniture')
    expect(h.fixture.contents).toBe(before)
  }
  requireSuccess(
    await add(
      restarted,
      await typed(
        'fasteners',
        '(q:{material?:string;diameter:number})=>{length:number;id:string}[]'
      )
    )
  )
  await restarted.manager.settled()
  expect(restarted.active()).toEqual(['fasteners', 'furniture'])
})

it.each([
  'any',
  'unknown',
  'Promise<number>',
  'string | number',
  '{ [key:string]:number }',
])('rejects an unsupported declared return type %s', async (type) => {
  expect(
    await compilePlugin(`export interface PluginContracts { "fasteners/catalog": { find: (q:{}) => ${type} } }
 export default { metadata: { id:"fasteners",name:"Fasteners",apiVersion:1,permissions:[],provides:["fasteners/catalog"] },activate(){} }`)
  ).toBeInstanceOf(Error)
})
