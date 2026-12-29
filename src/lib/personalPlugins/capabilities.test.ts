import { runtimeAccess } from '@src/lib/personalPlugins/testCommand'
import { firstCommand } from '@src/lib/personalPlugins/testCommand'
import { isErr } from '@src/lib/trap'
import catalogSource from '@src/lib/personalPlugins/examples/fasteners.zds.ts?raw'
import boltSource from '@src/lib/personalPlugins/examples/bolt.zds.ts?raw'
import { expect, it, afterEach } from 'vitest'
import { requireSuccess } from '@src/lib/editors/testViews'
import { createPluginInstallations } from '@src/lib/personalPlugins/installations'
import { compilePlugin } from '@src/lib/personalPlugins/source'
import { pluginStorageFixture } from '@src/lib/personalPlugins/testSupport'
import {
  createPluginRuntime,
  type PluginRuntime,
} from '@src/lib/personalPlugins/runtime'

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
  const messages: string[] = []
  const live = new Map<string, PluginRuntime>()
  const manager = createPluginInstallations({
    storage: fixture.storage,
    notify: (message) => messages.push(message),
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
  return { manager, fixture, install, active, entry, live, messages }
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

async function pair(provider = catalogSource, caller = boltSource) {
  const h = open()
  requireSuccess(await h.manager.restore())
  for (const text of [provider, caller]) {
    const plugin = requireSuccess(await compilePlugin(text))
    requireSuccess(
      await h.manager.install(
        plugin,
        { kind: 'snapshot' },
        new Set(plugin.manifest.permissions.permissions)
      )
    )
    await h.manager.settled()
  }
  const run = firstCommand(h.live.get(h.entry('bolt').installation.id)!)
  return { ...h, run }
}

it('routes the example command across two sandboxes and stops on revocation', async () => {
  const h = await pair()
  expect(h.run()).toBeUndefined()
  expect(h.messages).toEqual(['M4 × 20 mm'])
  requireSuccess(
    await h.manager.settings.revokePermissions(
      h.entry('fasteners').installation.id
    )
  )
  expect(h.run()).toBeInstanceOf(Error)
  expect(h.messages).toHaveLength(1)
})

it('projects requests and replies to the declared fields', async () => {
  const h = await pair(
    catalogSource
      .replace('({ diameter }) =>', '(query) =>')
      .replace('diameter === 4', "!('secret' in query)")
      .replace('length: 20', 'length: 20, extra: 5'),
    boltSource
      .replace('diameter: 4', 'diameter: 4, secret: 3')
      .replace('bolts.length ?', "bolts.length && !('extra' in bolts[0]) ?")
  )
  expect(h.run()).toBeUndefined()
  expect(h.messages).toEqual(['M4 × 20 mm'])
})

it.each([
  [
    catalogSource,
    boltSource.replace('diameter: 4', "diameter: '4'"),
    'does not match',
  ],
  [
    catalogSource.replace('length: 20', "length: '20'"),
    boltSource,
    'does not match',
  ],
  [catalogSource, boltSource.replace("'find',", "'other',"), 'unavailable'],
  [catalogSource, boltSource.replace("'plugin.call', ", ''), 'approved'],
  [
    catalogSource.replace(
      'diameter === 4',
      "(() => {throw new Error('private details')})()"
    ),
    boltSource,
    'could not complete',
  ],
])(
  'rejects unsafe calls without notifying the user (#%#)',
  async (provider, caller, reason) => {
    const h = await pair(provider, caller)
    const error = h.run()
    expect(error?.message).toContain(reason)
    expect(error?.message).not.toContain('private details')
    expect(h.messages).toEqual([])
  }
)

it('keeps document access and onward calls out of the service boundary', async () => {
  expect(
    await compilePlugin(boltSource.replace('ui.notify', 'document.read'))
  ).toBeInstanceOf(Error)
  expect(
    await compilePlugin(
      catalogSource.replace("'plugin.serve'", "'plugin.serve', 'plugin.call'")
    )
  ).toBeInstanceOf(Error)
})

it('keeps the catalog callable after restart when an update drops service access', async () => {
  const h = await pair()
  await h.manager.dispose()
  const restarted = open(h.fixture)
  requireSuccess(await restarted.manager.restore())
  await restarted.manager.settled()
  const update = requireSuccess(
    await compilePlugin(catalogSource.replace("'plugin.serve'", ''))
  )
  const error = await restarted.manager.install(
    update,
    { kind: 'snapshot' },
    new Set()
  )
  expect(error?.message).toContain('Bolt finder')
  const bolt = restarted.live.get(restarted.entry('bolt').installation.id)!
  expect(firstCommand(bolt)()).toBeUndefined()
  expect(restarted.messages).toEqual(['M4 × 20 mm'])
})

it('rejects a method that copies a callback slot from another field', async () => {
  const text = catalogSource.replace(
    'find: ({ diameter }) => (diameter === 4 ? [{ length: 20 }] : []),',
    'find: { callback: 0, unrelated: () => [] },'
  )
  const source = requireSuccess(await compilePlugin(text))
  const runtime = await createPluginRuntime(
    runtimeAccess(source, new Set(['plugin.serve'])),
    () => {}
  )
  if (!isErr(runtime)) runtime.dispose()
  expect(runtime).toEqual(
    new Error(
      'Register each declared service method exactly once during activation.'
    )
  )
})

it('rejects service registration without a grant or with missing handlers', async () => {
  for (const [text, grants] of [
    [catalogSource, []],
    [
      catalogSource.replace('find: ({ diameter })', 'other: ({ diameter })'),
      ['plugin.serve'],
    ],
  ] as const) {
    const source = requireSuccess(await compilePlugin(text))
    const result = await createPluginRuntime(
      runtimeAccess(source, new Set(grants)),
      () => {}
    )
    expect(result).toBeInstanceOf(Error)
  }
})

it('refuses calls before a command runs and after four requests in one command', async () => {
  for (const [insertion, expected] of [
    ['activate(zds) {', 0],
    ['run() {', 4],
  ] as const) {
    let requests = 0
    const text = boltSource.replace(
      insertion,
      insertion +
        `
      for(let i=0;i<5;i++) zds.services().call('fasteners/catalog','find',{diameter:4})
    `
    )
    const source = requireSuccess(await compilePlugin(text))
    const runtime = await createPluginRuntime(
      runtimeAccess(source, new Set(source.manifest.permissions.permissions)),
      () => {},
      undefined,
      () => {
        requests++
        return { value: [] }
      }
    )
    if (isErr(runtime)) {
      expect(expected).toBe(0)
      expect(runtime.message).toContain('approved installed command')
    } else {
      try {
        expect(firstCommand(runtime)()?.message).toContain('calls remaining')
      } finally {
        runtime.dispose()
      }
    }
    expect(requests).toBe(expected)
  }
})
