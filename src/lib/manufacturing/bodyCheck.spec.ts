import { signal } from '@preact/signals-core'
import {
  authService,
  type AuthRegistryService,
} from '@src/lib/auth/registry/contract'
import { provideWasmPromise } from '@src/registry/contracts/wasm'
import { kclGeometryExtension } from '@src/lib/kcl/registry/geometry'
import { kclGeometryService } from '@src/lib/kcl/registry/contract'
import { readFileSync } from 'node:fs'
import {
  Client,
  type BodyType,
  type HiddenState,
  type OkModelingCmdResponse,
  type WebSocketResponse,
} from '@kittycad/lib'
import { encode } from '@msgpack/msgpack'
import type { BindGeometry } from '@src/lib/kcl/execution/geometry'
import { Registry, provide, factory } from 'plankton'
import { afterEach, beforeAll, expect, it, onTestFinished, vi } from 'vitest'
import JSZip from 'jszip'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import * as cloud from '@src/lib/cloudProjects/runtime/api'
import { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import {
  EngineConnectionErrorKind,
  EngineConnectionManagerEvents,
} from '@src/lib/engineConnection/utils'
import * as connection from '@src/lib/kcl/scene/connection'
import { kclExecutionSettingsService } from '@src/lib/kcl/scene/executionSettingsContract'
import { createTestKclExecutionSettings } from '@src/lib/kcl/scene/executionSettingsTestUtils'
import * as geometry from '@src/lib/kcl/scene/open'
import { createTestSettings } from '@src/lib/kcl/testFixtures'
import type { KclGeometryService } from '@src/lib/kcl/execution/inspectGeometry'
import { checkBodies } from '@src/lib/manufacturing/bodyCheck'
import {
  BodyCheckError,
  EngineUnavailableError,
  foreignImportMessage,
  MultipleSolidsError,
  type Part,
} from '@src/lib/manufacturing/part'
import { settingsService } from '@src/registry/contracts/settings'
import { loadWasm } from '@src/unitTestUtils'

let wasmPromise: ReturnType<typeof loadWasm>
beforeAll(async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  wasmPromise = loadWasm()
  await wasmPromise
})
afterEach(() => {
  vi.restoreAllMocks()
})

function reply(result: OkModelingCmdResponse): WebSocketResponse {
  return {
    success: true,
    resp: { type: 'modeling', data: { modeling_response: result } },
  }
}

function ids(values: string[]) {
  return reply({ type: 'scene_get_entity_ids', data: { entity_ids: [values] } })
}

const bodyId = crypto.randomUUID()
const withBody = ids([bodyId])
const solid = reply({
  type: 'solid3d_get_body_type',
  data: { body_type: 'solid' },
})

// Exercise the native KCL runtime; only the engine transport and solids replies are simulated.
async function setup() {
  const registry = new Registry()
  onTestFinished(() => registry.dispose())
  const settings = createTestSettings()
  // This transport only simulates individual modeling commands and batches.
  settings.get().modeling.executeKclOnEngine.user = false
  let bind!: BindGeometry
  await registry.configure([
    factory({
      key: 'viewer-test',
      dependencies: { geometry: kclGeometryExtension },
      create: ({ geometry }) => {
        bind = geometry
        return { items: [] }
      },
    }),
    provide(settingsService, settings),
    provide(authService, { token: signal('test') } as AuthRegistryService),
    provideWasmPromise(() => wasmPromise),
    kclGeometryExtension,
    provide(
      kclExecutionSettingsService,
      createTestKclExecutionSettings(() => settings.current.peek())
    ),
  ])
  const app = { registry, wasmPromise }
  const client = new Client({ token: 'test', baseUrl: 'https://test.invalid' })
  const lifetime = new AbortController()
  const close = vi.fn()
  const send = vi.fn<connection.SceneConnection['send']>()
  vi.spyOn(connection, 'connectScene').mockImplementation(
    async ({ presentation }) => ({
      id: 'factory-test',
      presentation,
      mediaStream: undefined,
      send,
      resize: async () => {},
      attachVideo: () => new Error('No video'),
      dispose: close,
    })
  )
  vi.spyOn(ConnectionManager.prototype, 'isReady', 'get').mockReturnValue(true)
  vi.spyOn(ConnectionManager.prototype, 'geometryOnly', 'get').mockReturnValue(
    true
  )
  vi.spyOn(
    ConnectionManager.prototype,
    'fireModelingCommandFromWasm'
  ).mockImplementation(() => {})
  vi.spyOn(
    ConnectionManager.prototype,
    'sendModelingCommandFromWasm'
  ).mockImplementation(async (id, _range, json) => {
    const request = JSON.parse(json)
    const resp =
      request.type === 'modeling_cmd_batch_req'
        ? {
            type: 'modeling_batch',
            data: {
              responses: Object.fromEntries(
                request.requests.map(({ cmd_id }: { cmd_id: string }) => [
                  cmd_id,
                  { response: { type: 'empty' } },
                ])
              ),
            },
          }
        : { type: 'modeling', data: { modeling_response: { type: 'empty' } } }
    return encode({ success: true, request_id: id, resp })
  })
  return { app, client, lifetime, send, close, bind }
}

const cylinder = readFileSync('rust/kcl-lib/tests/cylinder/input.kcl', 'utf8')

function localPart(entry = 'model.kcl', code = cylinder): Part {
  return {
    entry,
    source: 'Test project',
    files: [{ path: entry, data: new Blob([code]) }],
    project: { root: '/project', pdfs: [] },
  }
}

function bodyReplies(
  types: BodyType[],
  hidden: HiddenState[]
): connection.SceneConnection['send'] {
  return async (request) => {
    if (request.type !== 'modeling_cmd_batch_req') return null
    const visibility = request.requests.find(
      ({ cmd }) => cmd.type === 'object_is_hidden'
    )?.cmd
    if (visibility?.type !== 'object_is_hidden') return null
    const responses: Record<string, { response: OkModelingCmdResponse }> = {}
    for (const { cmd_id, cmd } of request.requests) {
      if (cmd.type === 'object_is_hidden')
        responses[cmd_id] = { response: { type: cmd.type, data: { hidden } } }
      if (cmd.type === 'solid3d_get_body_type') {
        const type = types[visibility.object_ids.indexOf(cmd.object_id)]
        if (type)
          responses[cmd_id] = {
            response: { type: cmd.type, data: { body_type: type } },
          }
      }
    }
    return {
      success: true,
      resp: { type: 'modeling_batch', data: { responses } },
    }
  }
}

it.each<[string, BodyType[], HiddenState[], string?]>([
  ['an extrusion helper', ['solid', 'solid'], ['hidden', 'visible']],
  ['a construction surface', ['surface', 'solid'], ['visible', 'visible']],
  ['a missing type', ['solid'], ['visible', 'visible']],
  ['unknown visibility', ['solid', 'solid'], []],
  [
    'only surfaces',
    ['surface', 'surface'],
    ['visible', 'hidden'],
    'contains only surfaces',
  ],
  [
    'no confirmed solid',
    ['surface'],
    ['visible', 'visible'],
    'Could not verify',
  ],
  [
    'two solids after a surface',
    ['surface', 'solid', 'solid'],
    ['visible', 'visible', 'visible'],
    'multiple solid bodies',
  ],
])('checks a model with %s', async (_label, types, hidden, error) => {
  const { app, client, lifetime, send, close } = await setup()
  const objects = Array.from(
    { length: Math.max(types.length, hidden.length) },
    () => crypto.randomUUID()
  )
  send
    .mockResolvedValueOnce(ids(objects))
    .mockImplementationOnce(bodyReplies(types, hidden))
  const issue = await checkBodies(app, client, [localPart()], lifetime.signal)
  if (error)
    expect(issue).toMatchObject({ message: expect.stringContaining(error) })
  else expect(issue).toEqual(new Map([['model.kcl', { helpers: [] }]]))
  expect(close).toHaveBeenCalledOnce()
})

it.each(['second solid', 'duplicate', 'unavailable'])(
  'keeps the first confirmed solid when the next page is %s',
  async (nextPage) => {
    const { app, client, lifetime, send } = await setup()
    const page = Array.from({ length: 32 }, () => crypto.randomUUID())
    const types = page.map((_, i): BodyType => (i === 0 ? 'solid' : 'surface'))
    const visibility = page.map((): HiddenState => 'visible')
    send
      .mockResolvedValueOnce(ids(page))
      .mockImplementationOnce(bodyReplies(types, visibility))
    if (nextPage === 'unavailable')
      send.mockRejectedValueOnce(new Error('No further results'))
    else
      send
        .mockResolvedValueOnce(
          ids([nextPage === 'duplicate' ? page[0] : bodyId])
        )
        .mockImplementationOnce(bodyReplies(['solid'], ['visible']))
    const issue = await checkBodies(app, client, [localPart()], lifetime.signal)
    if (nextPage === 'second solid')
      expect(issue).toMatchObject({
        message: expect.stringContaining('multiple solid bodies'),
      })
    else expect(issue).toEqual(new Map([['model.kcl', { helpers: [] }]]))
  }
)

it.each([true, false])(
  'counts a hidden solid only when KCL hides it: %s',
  async (explicit) => {
    const { app, client, lifetime, send, close } = await setup()
    const partId = crypto.randomUUID()
    const open = geometry.openKclGeometryExecution
    vi.spyOn(geometry, 'openKclGeometryExecution').mockImplementationOnce(
      (options) => {
        if (explicit) options.onModelingVisibility?.(partId, true)
        return open(options)
      }
    )
    send
      .mockResolvedValueOnce(ids([partId, bodyId]))
      .mockImplementationOnce(
        bodyReplies(['solid', 'solid'], ['hidden', 'visible'])
      )
    const issue = await checkBodies(app, client, [localPart()], lifetime.signal)
    if (explicit) {
      expect(issue).toBeInstanceOf(MultipleSolidsError)
      expect(issue).toMatchObject({
        entry: 'model.kcl',
        project: { root: '/project' },
        message: expect.stringContaining('multiple solid bodies'),
      })
    } else expect(issue).toEqual(new Map([['model.kcl', { helpers: [] }]]))
    expect(close).toHaveBeenCalledOnce()
  }
)

it('marks a cloud model check retryable when engine acquisition times out', async () => {
  const { app, client, lifetime, send } = await setup()
  const part: Part = {
    ...localPart(),
    files: [],
    project: { id: 'project', version: 'saved', root: '', pdfs: [] },
  }
  const zip = await new JSZip()
    .file(part.entry, cylinder)
    .generateAsync({ type: 'arraybuffer' })
  vi.spyOn(cloud, 'downloadRemoteProjectArchive').mockResolvedValue(zip)
  const connect = vi
    .mocked(connection.connectScene)
    .mockResolvedValueOnce(new Error('Timed out connecting to the scene'))

  const issue = await checkBodies(app, client, [part], lifetime.signal)

  expect(issue).toBeInstanceOf(EngineUnavailableError)
  expect(issue).toMatchObject({ entry: part.entry })
  expect(connect).toHaveBeenCalledOnce()
  expect(send).not.toHaveBeenCalled()
})

it.each(['retryable', 'terminal', 'account closed'])(
  'honors the %s outcome when the engine disconnects during inspection',
  async (outcome) => {
    const { app, client, lifetime, send, close } = await setup()
    const connect = vi.mocked(connection.connectScene)
    const part = localPart()
    send.mockResolvedValueOnce(withBody).mockImplementationOnce(async () => {
      const { manager } = connect.mock.calls[0][0]
      if (!(manager instanceof ConnectionManager))
        throw new Error('Expected a geometry connection manager')
      if (outcome === 'terminal')
        manager.lastConnectionError = {
          kind: EngineConnectionErrorKind.BackendDisconnect,
          message: 'Backend ended the session',
          terminal: true,
        }
      manager.dispatchEvent(
        new Event(EngineConnectionManagerEvents.WebsocketClosed)
      )
      if (outcome === 'account closed') lifetime.abort()
      return solid
    })

    const issue = await checkBodies(app, client, [part], lifetime.signal)

    if (outcome === 'retryable') {
      expect(issue).toBeInstanceOf(EngineUnavailableError)
      expect(issue).toMatchObject({ entry: part.entry })
    } else {
      expect(issue).not.toBeInstanceOf(EngineUnavailableError)
      expect(issue).toMatchObject({
        message: expect.stringContaining('Could not verify'),
      })
    }
    expect(connect).toHaveBeenCalledOnce()
    expect(close).toHaveBeenCalledOnce()
  }
)

it('does not treat a failed batch as evidence of a solid', async () => {
  const { app, client, lifetime, send } = await setup()
  send
    .mockResolvedValueOnce(ids([bodyId, crypto.randomUUID()]))
    .mockRejectedValueOnce(new Error('Engine unavailable'))
  const issue = await checkBodies(app, client, [localPart()], lifetime.signal)
  expect(issue).not.toBeInstanceOf(EngineUnavailableError)
  expect(issue).toMatchObject({
    message: expect.stringContaining('Could not verify'),
  })
})

it('discards an ambiguous batch if the account closes during inspection', async () => {
  const { app, client, lifetime, send, close } = await setup()
  send
    .mockResolvedValueOnce(ids([bodyId, crypto.randomUUID()]))
    .mockImplementationOnce(async (request) => {
      lifetime.abort()
      return bodyReplies(['solid', 'surface'], ['visible', 'visible'])(request)
    })
  const issue = await checkBodies(app, client, [localPart()], lifetime.signal)
  expect(issue).toMatchObject({
    message: expect.stringContaining('Could not verify'),
  })
  expect(close).toHaveBeenCalledOnce()
})

it.each([
  {
    condition: 'a surface',
    response: reply({
      type: 'solid3d_get_body_type',
      data: { body_type: 'surface' },
    }),
    message: 'model.kcl contains only surfaces',
  },
  {
    condition: 'an unavailable body type',
    response: null,
    message: 'Could not verify',
  },
])('blocks a single object with $condition', async ({ response, message }) => {
  const { app, client, lifetime, send, close } = await setup()
  send.mockResolvedValueOnce(withBody).mockResolvedValueOnce(response)
  const issue = await checkBodies(app, client, [localPart()], lifetime.signal)
  expect(issue).toMatchObject({ message: expect.stringContaining(message) })
  expect(close).toHaveBeenCalledOnce()
})

it('discards a late solid result if the account closes during the type check', async () => {
  const { app, client, lifetime, send, close } = await setup()
  send.mockResolvedValueOnce(withBody).mockImplementationOnce(async () => {
    lifetime.abort()
    return solid
  })
  const issue = await checkBodies(app, client, [localPart()], lifetime.signal)
  expect(issue).toMatchObject({
    message: expect.stringContaining('Could not verify'),
  })
  expect(close).toHaveBeenCalledOnce()
})

it('checks each entry in its own scene and distinguishes no body from a failed check', async () => {
  const { app, client, lifetime, send, close } = await setup()
  const empty = ids([])
  const dims = '@settings(kclVersion = 3.0)\nexport length = 10mm'
  const params = localPart('parameters.kcl', dims)
  send
    .mockResolvedValueOnce(withBody)
    .mockResolvedValueOnce(solid)
    .mockResolvedValueOnce(empty)
  const issue = await checkBodies(
    app,
    client,
    [localPart(), params],
    lifetime.signal
  )
  expect(issue).toMatchObject({
    message: expect.stringContaining('parameters.kcl has no 3D body'),
  })
  expect(send).toHaveBeenCalledWith(
    expect.objectContaining({
      cmd: {
        type: 'scene_get_entity_ids',
        filter: ['solid3d'],
        skip: 0,
        take: expect.any(Number),
      },
    })
  )
  expect(close).toHaveBeenCalledTimes(2)
  send.mockResolvedValueOnce(null)
  expect(
    await checkBodies(app, client, [params], lifetime.signal)
  ).toMatchObject({ message: expect.stringContaining('Could not verify') })
  const profile = `@settings(defaultLengthUnit = mm, kclVersion = 3.0)
import length from "parameters.kcl"
profile = sketch(on = XY) {
  perimeter = circle(start = [var 10mm, var 0mm], center = [var 0mm, var 0mm])
  coincident([perimeter.center, ORIGIN])
  radius(perimeter) == 10mm
  horizontal([perimeter.center, perimeter.start])
}
`
  const kcl = (code: string) => ({
    ...params,
    entry: 'model.kcl',
    files: [{ path: 'model.kcl', data: new Blob([code]) }, ...params.files],
  })
  send.mockResolvedValueOnce(empty)
  expect(
    await checkBodies(app, client, [kcl(profile)], lifetime.signal)
  ).toMatchObject({
    message: expect.stringContaining('model.kcl has no 3D body'),
  })
  send.mockResolvedValueOnce(withBody).mockResolvedValueOnce([solid])
  // Use a distinct snapshot so this exercises the single-body engine reply.
  const extrusion = kcl(cylinder + '\n// revised extrusion')
  expect(await checkBodies(app, client, [extrusion], lifetime.signal)).toEqual(
    new Map([['model.kcl', { helpers: [] }]])
  )
  expect(send).toHaveBeenLastCalledWith(
    expect.objectContaining({
      cmd: { type: 'solid3d_get_body_type', object_id: bodyId },
    })
  )
  expect(close).toHaveBeenCalledTimes(5)
})

it('resolves local helpers from the files saved at submission', async () => {
  const { app, client, lifetime, send } = await setup()
  const dimensions = '@settings(kclVersion = 3.0)\nexport length = 10mm'
  const model =
    '@settings(kclVersion = 3.0)\nimport length from "parameters.kcl"\nvalue = length'
  const part = localPart('model.kcl', model)
  const files = [
    { relativePath: part.entry, data: new TextEncoder().encode(model) },
    {
      relativePath: 'parameters.kcl',
      data: new TextEncoder().encode(dimensions),
    },
    { relativePath: 'unused.kcl', data: new Uint8Array() },
  ]
  send.mockResolvedValueOnce(withBody).mockResolvedValueOnce(solid)
  expect(
    await checkBodies(app, client, [part], lifetime.signal, files)
  ).toEqual(
    new Map([
      [
        'model.kcl',
        { helpers: [{ path: 'parameters.kcl', size: dimensions.length }] },
      ],
    ])
  )
})

it('reports saved imports from each pinned revision and skips unrelated assets', async () => {
  const { app, client, lifetime, send } = await setup()
  const submittedHelper = '@settings(kclVersion = 3.0)\nexport length = 10mm'
  const revisedHelper = '@settings(kclVersion = 3.0)\nexport length = 100mm'
  const model =
    '@settings(kclVersion = 3.0)\nimport length from "lib/main.kcl"\nvalue = length'
  const first = await new JSZip()
    .file('lib/main.kcl', submittedHelper)
    .file('unused.step', 'STEP bytes')
    .file('unused.kcl', 'import "unused.step" as unused')
    .file('main.kcl', model)
    .generateAsync({ type: 'arraybuffer' })
  const second = await new JSZip()
    .file('lib/main.kcl', revisedHelper)
    .file('revised.kcl', model)
    .generateAsync({ type: 'arraybuffer' })
  const download = vi
    .spyOn(cloud, 'downloadRemoteProjectArchive')
    .mockResolvedValueOnce(first)
    .mockResolvedValueOnce(second)
  const pinned = (entry: string, version: string): Part => ({
    ...localPart(entry),
    files: [],
    project: { id: 'project', version, root: '', pdfs: [] },
  })
  send
    .mockResolvedValueOnce(withBody)
    .mockResolvedValueOnce(solid)
    .mockResolvedValueOnce(withBody)
    .mockResolvedValueOnce(solid)
  const issue = await checkBodies(
    app,
    client,
    [pinned('main.kcl', 'submitted'), pinned('revised.kcl', 'revised')],
    lifetime.signal
  )
  expect(issue).toEqual(
    new Map([
      [
        'main.kcl',
        {
          helpers: [
            { path: 'lib/main.kcl', size: new Blob([submittedHelper]).size },
          ],
        },
      ],
      [
        'revised.kcl',
        {
          helpers: [
            { path: 'lib/main.kcl', size: new Blob([revisedHelper]).size },
          ],
        },
      ],
    ])
  )
  expect(download.mock.calls.map(([, id, version]) => [id, version])).toEqual([
    ['project', 'submitted'],
    ['project', 'revised'],
  ])
})

async function inspection() {
  const registry = new Registry()
  onTestFinished(() => registry.dispose())
  const inspect = vi.fn<KclGeometryService['inspect']>()
  await registry.configure([provide(kclGeometryService, { inspect })])
  return {
    app: { registry, wasmPromise },
    inspect,
    client: new Client({ token: 'test', baseUrl: 'https://test.invalid' }),
    lifetime: new AbortController(),
  }
}

const cube = readFileSync('rust/kcl-lib/tests/inputs/cube.step', 'utf8')

it('inspects exact STEP bytes alongside KCL and warns even for one imported solid', async () => {
  const { app, client, lifetime, inspect } = await inspection()
  inspect.mockResolvedValue('solid')
  const entry = 'parts/cube.StP'
  const pinned = (entry: string): Part => ({
    ...localPart(entry),
    files: [],
    project: { id: 'project', version: 'saved', root: '', pdfs: [] },
  })
  const zip = await new JSZip()
    .file('main.kcl', cylinder)
    .file(entry, cube)
    .file('unused.step', 'invalid')
    .generateAsync({ type: 'arraybuffer' })
  const download = vi
    .spyOn(cloud, 'downloadRemoteProjectArchive')
    .mockResolvedValue(zip)
  const checked = await checkBodies(
    app,
    client,
    [pinned('main.kcl'), pinned(entry)],
    lifetime.signal
  )
  if (checked instanceof Error) throw checked
  expect(download).toHaveBeenCalledOnce()
  expect(download.mock.calls[0].slice(1, 3)).toEqual(['project', 'saved'])
  expect(inspect).toHaveBeenCalledTimes(2)
  const { src, files } = inspect.mock.calls[1][0]
  expect(new TextDecoder().decode(files.get(src))).toContain(
    '@(targetRepresentation = brep)\nimport "part.step" as previewModel'
  )
  expect(files.get('/preview/part.step')).toEqual(
    new TextEncoder().encode(cube)
  )
  const step = checked.get(entry)
  expect(step).toEqual({
    helpers: [],
    modelWarning: { reason: 'unverified', fingerprint: expect.any(String) },
  })
  const local = localPart(entry, cube)
  const picked = await checkBodies(app, client, [local], lifetime.signal)
  if (picked instanceof Error) throw picked
  expect(picked.get(entry)).toEqual(step)
  const saved = await checkBodies(app, client, [local], lifetime.signal, [
    {
      relativePath: entry,
      data: new TextEncoder().encode(
        cube.replace('Boss-Extrude1', 'Boss-Extrude2')
      ),
    },
  ])
  if (saved instanceof Error) throw saved
  expect(saved.get(entry)?.modelWarning?.fingerprint).not.toBe(
    step?.modelWarning?.fingerprint
  )
})

it.each(['multiple', 'surface'] as const)(
  'blocks a STEP file when inspection reports %s',
  async (result) => {
    const { app, client, lifetime, inspect } = await inspection()
    inspect.mockResolvedValue(result)
    const part = localPart('cube.step', cube)
    const issue = await checkBodies(app, client, [part], lifetime.signal)
    expect(issue).toBeInstanceOf(
      result === 'multiple' ? MultipleSolidsError : BodyCheckError
    )
    expect(issue).toMatchObject({
      entry: part.entry,
      message: expect.stringContaining(part.entry),
    })
  }
)

it('blocks missing, empty, malformed and unreadable STEP bytes before inspection', async () => {
  const { app, client, lifetime, inspect } = await inspection()
  const part = localPart('cube.step', cube)
  for (const text of [
    undefined,
    '',
    'not STEP',
    cube.slice(0, 100),
    'ISO-10303-21; HEADER; ENDSEC; DATA; ENDSEC; END-ISO-10303-21;',
    'ISO-10303-21; HEADER; ENDSEC; DATA;' +
      ' '.repeat(1025) +
      'ENDSEC; END-ISO-10303-21;',
  ]) {
    const files =
      text === undefined
        ? []
        : [{ relativePath: part.entry, data: new TextEncoder().encode(text) }]
    expect(
      await checkBodies(app, client, [part], lifetime.signal, files)
    ).toMatchObject({
      entry: part.entry,
      message: expect.stringContaining(part.entry),
    })
  }
  vi.spyOn(part.files[0].data, 'arrayBuffer').mockRejectedValue(
    new Error('Unreadable')
  )
  expect(
    await checkBodies(app, client, [part], lifetime.signal)
  ).toBeInstanceOf(BodyCheckError)
  expect(inspect).not.toHaveBeenCalled()
})

it('accepts STEP with padding before the first entity and after the trailer', async () => {
  const { app, client, lifetime, inspect } = await inspection()
  const padding = ' '.repeat(2048)
  const part = localPart(
    'cube.step',
    cube.replace('DATA;', 'DATA;' + padding) + padding
  )
  inspect.mockResolvedValueOnce('solid')
  expect(
    await checkBodies(app, client, [part], lifetime.signal)
  ).toBeInstanceOf(Map)
  expect(inspect).toHaveBeenCalledOnce()
})

it('warns on a rejected STEP inspection, but blocks cancellation and rejected KCL', async () => {
  const { app, client, lifetime, inspect } = await inspection()
  const part = localPart('cube.step', cube)
  const failure = new Error('Import failed')
  inspect.mockRejectedValueOnce(failure)
  const result = await checkBodies(app, client, [part], lifetime.signal)
  if (result instanceof Error) throw result
  expect(result.get(part.entry)?.modelWarning?.reason).toBe('unverified')
  inspect.mockRejectedValueOnce(new DOMException('Canceled', 'AbortError'))
  expect(
    await checkBodies(app, client, [part], lifetime.signal)
  ).toBeInstanceOf(BodyCheckError)
  inspect.mockRejectedValueOnce(failure)
  expect(
    await checkBodies(app, client, [localPart()], lifetime.signal)
  ).toBeInstanceOf(BodyCheckError)
})

it.each(['cube.step', 'cube.kcl'])(
  'stops waiting for %s after 30 seconds even if inspection ignores cancellation',
  async (entry) => {
    const { app, client, lifetime, inspect } = await inspection()
    const part = localPart(entry, entry === 'cube.step' ? cube : cylinder)
    const started = Promise.withResolvers<AbortSignal>()
    const late = Promise.withResolvers<'multiple'>()
    inspect.mockImplementationOnce((_, signal) => {
      started.resolve(signal)
      return late.promise
    })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const checking = checkBodies(app, client, [part], lifetime.signal)
    const signal = await started.promise
    vi.advanceTimersByTime(29_999)
    expect(signal.aborted).toBe(false)
    vi.advanceTimersByTime(1)
    expect(signal.aborted).toBe(true)
    const result = await checking
    late.resolve('multiple')
    if (result instanceof Error) throw result
    expect(result.get(part.entry)?.modelWarning).toEqual({
      reason: 'unavailable',
      fingerprint: expect.any(String),
    })
  }
)

it('limits a KCL timeout warning to the checked model and its imports', async () => {
  const { app, client, lifetime, inspect } = await inspection()
  const part = localPart(
    'model.kcl',
    '@settings(kclVersion = 3.0)\nimport length from "parameters.kcl"\nvalue = length'
  )
  const files = [
    {
      relativePath: part.entry,
      data: new Uint8Array(await part.files[0].data.arrayBuffer()),
    },
    {
      relativePath: 'parameters.kcl',
      data: new TextEncoder().encode('export length = 10mm'),
    },
    { relativePath: 'unused.kcl', data: new Uint8Array() },
  ]
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  onTestFinished(() => {
    vi.useRealTimers()
  })
  inspect.mockImplementation(async () => {
    await Promise.resolve()
    vi.advanceTimersByTime(30_000)
    return 'multiple'
  })
  const check = async () => {
    const result = await checkBodies(
      app,
      client,
      [part],
      lifetime.signal,
      files
    )
    if (result instanceof Error) throw result
    const checked = result.get(part.entry)
    expect(checked?.helpers).toEqual([
      { path: 'parameters.kcl', size: files[1].data.length },
    ])
    expect(checked?.modelWarning?.fingerprint).toBeTruthy()
    return checked?.modelWarning?.fingerprint
  }
  const selected = await check()
  files[2].data = new TextEncoder().encode('unused = 2')
  expect(await check()).toBe(selected)
  files[1].data = new TextEncoder().encode('export length = 11mm')
  expect(await check()).not.toBe(selected)
})

it('allows inconclusive and unavailable STEP inspections with a warning, but never a canceled check', async () => {
  const { app, client, lifetime, inspect } = await inspection()
  const part = localPart('cube.step', cube)
  const check = () => checkBodies(app, client, [part], lifetime.signal)
  for (const body of [
    'unknown',
    'empty',
    'solid-incomplete',
    'unavailable',
  ] as const) {
    inspect.mockResolvedValueOnce(body)
    const result = await check()
    if (result instanceof Error) throw result
    expect(result.get(part.entry)?.modelWarning?.reason).toBe(
      body === 'unavailable' ? 'unavailable' : 'unverified'
    )
  }
  const timeout = new AbortController()
  vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(timeout.signal)
  inspect.mockImplementationOnce(async (_, signal) => {
    timeout.abort(new DOMException('Timed out', 'TimeoutError'))
    signal.throwIfAborted()
    return 'unknown'
  })
  const timedOut = await check()
  if (timedOut instanceof Error) throw timedOut
  expect(timedOut.get(part.entry)?.modelWarning?.reason).toBe('unavailable')
  inspect.mockImplementationOnce(async () => {
    lifetime.abort()
    return 'unavailable'
  })
  expect(await check()).toBeInstanceOf(BodyCheckError)
})

it.each(['standalone.kcl', 'model.step', 'model.stp'])(
  'rejects the stale upload %s before opening a scene',
  async (entry) => {
    const { app, client, lifetime } = await setup()
    const open = vi.spyOn(geometry, 'openKclGeometryExecution')
    // A draft created before project provenance was required can still be loaded.
    const stale = localPart(entry)
    Reflect.deleteProperty(stale, 'project')
    const issue = await checkBodies(app, client, [stale], lifetime.signal)
    expect(issue).toMatchObject({
      message: expect.stringMatching(/project|portal/i),
    })
    expect(open).not.toHaveBeenCalled()
  }
)

it('directs a local KCL model importing STEP to export its finished geometry', async () => {
  const { app, client, lifetime } = await setup()
  const open = vi.spyOn(geometry, 'openKclGeometryExecution')
  const part = localPart(
    'model.kcl',
    '@settings(kclVersion = 3.0)\nimport "base.stp" as base'
  )
  const issue = await checkBodies(app, client, [part], lifetime.signal)
  expect(issue).toMatchObject({ message: foreignImportMessage })
  expect(open).not.toHaveBeenCalled()
})

it('rejects a nested STEP import in the pinned archive before opening a scene', async () => {
  const { app, client, lifetime } = await setup()
  const open = vi.spyOn(geometry, 'openKclGeometryExecution')
  const zip = await new JSZip()
    .file(
      'main.kcl',
      '@settings(kclVersion = 3.0)\nimport "lib/main.kcl" as base'
    )
    .file(
      'lib/main.kcl',
      '@settings(kclVersion = 3.0)\nimport "base.step" as base'
    )
    .file('lib/base.step', 'STEP bytes')
    .generateAsync({ type: 'arraybuffer' })
  vi.spyOn(cloud, 'downloadRemoteProjectArchive').mockResolvedValue(zip)
  const part: Part = {
    ...localPart('main.kcl'),
    files: [],
    project: { id: 'project', version: 'submitted', root: '', pdfs: [] },
  }
  const issue = await checkBodies(app, client, [part], lifetime.signal)
  expect(issue).toMatchObject({ message: foreignImportMessage })
  expect(open).not.toHaveBeenCalled()
})

it('rechecks saved inputs on submission while reusing a matching inspection from part selection', async () => {
  const { app, client, lifetime, send, close } = await setup()
  send.mockResolvedValueOnce(withBody).mockResolvedValueOnce(solid)
  const parts = [localPart()]
  expect(await checkBodies(app, client, parts, lifetime.signal)).toBeInstanceOf(
    Map
  )
  const saved = (source: string) => [
    { relativePath: 'model.kcl', data: new TextEncoder().encode(source) },
  ]
  expect(
    await checkBodies(app, client, parts, lifetime.signal, saved(cylinder))
  ).toBeInstanceOf(Map)
  expect(close).toHaveBeenCalledOnce()
  send.mockResolvedValueOnce(ids([]))
  expect(
    await checkBodies(app, client, parts, lifetime.signal, saved('value = 1'))
  ).toMatchObject({ message: expect.stringContaining('no 3D body') })
  expect(close).toHaveBeenCalledTimes(2)
})

it('uses the supplied geometry service to decide whether to reject a multi-solid part', async () => {
  const { app, client, lifetime, inspect } = await inspection()
  inspect.mockResolvedValue('multiple')
  const result = await checkBodies(app, client, [localPart()], lifetime.signal)
  expect(result).toBeInstanceOf(MultipleSolidsError)
  expect(inspect).toHaveBeenCalledOnce()
})

it('inspects an already evaluated model and reruns only when the saved file differs', async () => {
  const { app, client, lifetime, send, close, bind } = await setup()
  const scene = await geometry.openKclGeometryExecution({
    wasm: wasmPromise,
    settings: app.registry.required(settingsService),
    nativeSettings: app.registry.required(kclExecutionSettingsService),
    token: 'test',
    size: { width: 256, height: 256 },
    signal: lifetime.signal,
    onDisconnect: () => lifetime.abort(),
  })
  if (scene instanceof Error) throw scene
  onTestFinished(() => scene.dispose())
  const view = bind(
    {
      resource: signal(scene),
      execute: async (sources) => ({
        result: await scene.runtime.execute(sources),
      }),
      dispose: () => {},
    },
    'interactive'
  )
  onTestFinished(view.dispose)
  const src = '/project/model.kcl'
  const files = new Map([[src, new TextEncoder().encode(cylinder)]])
  await view.execute({ src, files }, lifetime.signal)
  send.mockResolvedValueOnce(withBody).mockResolvedValueOnce(solid)
  expect(
    await checkBodies(app, client, [localPart()], lifetime.signal)
  ).toBeInstanceOf(Map)
  expect(connection.connectScene).toHaveBeenCalledOnce()
  expect(close).not.toHaveBeenCalled()
  send.mockResolvedValueOnce(ids([]))
  const saved = localPart('model.kcl', 'value = 1')
  expect(
    await checkBodies(app, client, [saved], lifetime.signal)
  ).toMatchObject({ message: expect.stringContaining('no 3D body') })
  expect(connection.connectScene).toHaveBeenCalledTimes(2)
  expect(close).toHaveBeenCalledOnce()
})
