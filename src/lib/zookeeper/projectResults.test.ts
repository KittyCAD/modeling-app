import { collectProjectFiles } from '@src/lib/projectSession/projectFiles'
import { chatBlocker } from '@src/lib/zookeeper/chatActivity'
import { createProjectForTest } from '@src/lib/projectTestUtils'
import { isSavedResult } from '@src/lib/zookeeper/simulation/run'
import { projectAssets, savedRuns } from '@src/lib/zookeeper/simulation/assets'
import { getProjectContents } from '@src/lib/projectSession/next/utils'
import { signal } from '@preact/signals-core'
import { applicationInputs } from '@src/lib/zookeeper/registry/applicationInputs'
import { createHash } from 'node:crypto'
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  truncate,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createFileOperationsScheduler } from '@src/lib/fileSystem/scheduler'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import nodeFileSystem from '@src/lib/fs-zds/nodefs'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { createWorkspaceCommands } from '@src/lib/workspaces/registry/clientCommands'
import { createApplicationActivity } from '@src/lib/zookeeper/applicationActivity'
import { connectApplication } from '@src/lib/zookeeper/applicationAutomation'
import {
  ControllableSetupWebSocket,
  encodeReplayMessage,
} from '@src/lib/zookeeper/testUtils'
import {
  createZookeeperManagerActor,
  stopZookeeperManagerActor,
  ZookeeperManagerStates,
  ZookeeperManagerTransitions,
} from '@src/lib/zookeeper/zookeeperManagerMachine'
import { provide, Registry } from 'plankton'
import { beforeAll, expect, it, type TestContext, vi } from 'vitest'

beforeAll(async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
})

const projectId = 'local:/synthetic'
const run = `analysis/run-1797619106095-${crypto.randomUUID()}/${crypto.randomUUID()}`
async function setup(
  { onTestFinished }: TestContext,
  mode: 'local' | 'readonly' | 'cloud' | 'browser' = 'local'
) {
  const root = await mkdtemp(join(tmpdir(), 'results-'))
  await writeFile(join(root, 'main.kcl'), 'x = 1')
  const scheduler = createFileOperationsScheduler(
    mode === 'browser'
      ? { ...nodeFileSystem.impl, readFileBounded: undefined }
      : nodeFileSystem.impl
  )
  const files = scheduler.operations
  const projects = createProjectSessionService(files)
  const opening = projects.openProject({
    metadata: { title: 'Demo', readWriteAccess: mode !== 'readonly' },
    contents: { path: root, name: 'Demo', children: [] },
    storage:
      mode === 'cloud' ? { type: 'cloud', projectId: 'remote' } : undefined,
  })
  const registry = new Registry()
  await registry.configure([provide(projectSessionService, projects)])
  const send = vi.fn()
  vi.stubGlobal(
    'WebSocket',
    class extends EventTarget {
      static OPEN = 1
      static CLOSED = 3
      readyState = 1
      send = send
    }
  )
  onTestFinished(async () => {
    vi.unstubAllGlobals()
    projects.closeProject()
    await registry.dispose()
    await scheduler.dispose()
    await rm(root, { recursive: true, force: true })
  })

  let token = 'token'
  const conversationId = signal('current')
  const responding = signal(true)
  const activity = createApplicationActivity()
  const accountId = signal('account')
  const ownsOpening = signal(true)
  const transport = connectApplication(
    {
      connect: (deps) =>
        createWorkspaceCommands({
          ...deps,
          selection: signal(undefined),
          context: () => undefined,
        }),
    },
    {
      inputs: applicationInputs(registry),
      projects,
      accountId,
      opening,
      files,
      activity,
      activeGroup: () => undefined,
      isCurrent: () => projects.currentSession.peek() === opening,
      ownsOpening: () => ownsOpening.peek(),
      conversationId: () => conversationId.value,
      isResponding: () => responding.value,
      getApiToken: () => token,
      confirm: () => false,
      resume: vi.fn(),
    }
  )
  const socket = new WebSocket('ws://example.invalid')
  transport.advertise(socket)
  const catalog = JSON.parse(send.mock.calls[0][0])
  await transport.prepareTurn?.('turn', 'current', projectId)
  const transfer = crypto.randomUUID()
  const chunk = (path: string, value: string | Buffer, directory = run) => ({
    project_id: projectId,
    transfer_id: transfer,
    path,
    directory,
    offset: 0,
    data: Buffer.from(value).toString('base64'),
    size: Buffer.byteLength(value),
    sha256: createHash('sha256').update(value).digest('hex'),
    final: Number(path === 'report.md'),
  })
  async function submit(
    args: Record<string, unknown>,
    ws = socket,
    requestId = `result-${crypto.randomUUID()}`,
    command = 'project.save_results'
  ) {
    const reply = Promise.withResolvers<string>()
    send.mockImplementationOnce(reply.resolve)
    expect(
      transport.handleRequest(ws, {
        client_command_request: {
          request_id: requestId,
          command_id: command,
          catalog_revision: 1,
          arguments: args,
        },
      })
    ).toBe(true)
    return JSON.parse(await reply.promise)
  }
  return {
    root,
    files,
    projects,
    opening,
    catalog,
    transport,
    turn: activity.turn('current', 'turn'),
    submit,
    chunk,
    socket,
    ownsOpening,
    accountId,
    conversationId,
    responding,
    rotateToken: () => {
      token = 'another'
    },
  }
}

it('skips generated files before reading prompt inputs and preserves them in exports', async (ctx) => {
  const { root, files } = await setup(ctx)
  const outputs = [
    run + '/velocity.obj',
    run + '/fields.vtu',
    run + '/summary.json',
    run + '/velocity.png',
    'analysis/' + crypto.randomUUID() + '/report.md',
  ]
  const inputs = [
    'analysis/main.kcl',
    'analysis/reference.png',
    'parts/' + run + '/velocity.obj',
  ]
  for (const name of [...inputs, ...outputs]) {
    const path = join(root, name)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, 'data')
  }
  const args = {
    fileOperations: files,
    projectContext: createProjectForTest(root),
    selectedFileContents: '',
    fileNames: {},
  }
  const read = vi.spyOn(files, 'readFile')
  const prompt = await collectProjectFiles({ ...args, exclude: isSavedResult })
  expect(prompt.map((f) => f.relPath).sort()).toEqual(
    [...inputs, 'main.kcl'].sort()
  )
  for (const name of outputs)
    expect(read.mock.calls.some(([path]) => path === join(root, name))).toBe(
      false
    )
  const archive = await collectProjectFiles(args)
  expect(archive.map((f) => f.relPath)).toEqual(expect.arrayContaining(outputs))
})

it('lists completed saves of the same job by directory without loading field data', async (ctx) => {
  const { root, projects, opening, files } = await setup(ctx)
  const previous = run.replace('1797619106095', '1797619106094')
  const partial = run.replace('1797619106095', '1797619106096')
  const legacy = 'analysis/' + crypto.randomUUID()
  for (const dir of [
    run,
    previous,
    partial,
    legacy,
    'scratch/' + run,
    'analysis/other/' + crypto.randomUUID(),
  ]) {
    const folder = join(root, dir)
    await mkdir(folder, { recursive: true })
    if (dir !== partial)
      await writeFile(join(folder, 'report.md'), '# Water manifold')
    await writeFile(join(folder, 'fields.vtu'), 'volume')
  }
  await symlink(
    join(root, run),
    join(root, 'analysis', crypto.randomUUID()),
    'junction'
  )
  projects.updateProject(opening, {
    ...opening.project.peek(),
    contents: await getProjectContents(files, root),
  })
  const read = vi.spyOn(files, 'readFile')
  const history = savedRuns(opening, files)
  expect(read).not.toHaveBeenCalled()
  expect(history).toHaveLength(3)
  expect(
    history.map((r) => r.directory).filter((dir) => dir !== legacy)
  ).toEqual([run, previous])
  expect(history.find((r) => r.directory === legacy)?.time).toBeTypeOf('number')
  const volume = history
    .find((r) => r.directory === run)
    ?.assets.find((a) => a.name === 'fields.vtu')
  await expect(volume?.read(2)).rejects.toBeDefined()
  expect(read).not.toHaveBeenCalled()
  projects.closeProject()
  expect(savedRuns(opening, files)).toEqual([])
  await expect(volume?.read()).rejects.toBeDefined()
})

it('rejects generic tool calls even if they name the internal command', async (ctx) => {
  const { root, submit, chunk, socket } = await setup(ctx)
  expect(
    await submit(chunk('velocity.obj', 'ok'), socket, 'generic-tool-call')
  ).toMatchObject({ status: 'rejected' })
  expect(await readdir(root)).toEqual(['main.kcl'])
})

it('round trips a 512 KiB binary chunk plus tail, then the summary and report', async (ctx) => {
  const { root, submit, chunk, projects } = await setup(ctx)
  const data = Buffer.alloc(512 * 1024 + 4, 0xfd)
  const mesh = chunk('fields.vtu', data, run)
  const offset = 512 * 1024
  expect(
    await submit({ ...mesh, data: data.subarray(0, offset).toString('base64') })
  ).toMatchObject({ status: 'succeeded' })
  expect(projects.listFiles()).toEqual([])
  expect(
    await submit({
      ...mesh,
      offset,
      data: data.subarray(offset).toString('base64'),
    })
  ).toMatchObject({ status: 'succeeded' })
  expect((await readFile(join(root, run, 'fields.vtu'))).equals(data)).toBe(
    true
  )
  expect(await submit(chunk('summary.json', '{}', run))).toMatchObject({
    status: 'succeeded',
  })
  expect(await submit(chunk('report.md', '# Stress', run))).toMatchObject({
    status: 'succeeded',
    result: { directory: run, sha256: { 'fields.vtu': mesh.sha256 } },
  })
})

it('verifies pressure and velocity surfaces, fields and plots in one flow report', async (ctx) => {
  const {
    root,
    submit,
    chunk,
    projects,
    opening,
    files: operations,
  } = await setup(ctx)
  const plot = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAF/gL+X2NDWQAAAABJRU5ErkJggg==',
    'base64'
  )
  const files = [
    chunk('pressure.obj', 'o pressure\nv 0 0 0\n', run),
    chunk('velocity.obj', 'o velocity\nv 1 0 0\n', run),
    chunk('fields.vtu', '<VTKFile/>', run),
    chunk('pressure.png', plot, run),
    chunk('velocity.png', plot, run),
    chunk('summary.json', '{}', run),
  ]
  const report = chunk('report.md', '# Flow', run)
  for (const file of files) {
    expect(await submit(file)).toMatchObject({
      status: 'succeeded',
      result: null,
    })
    expect(await readFile(join(root, run, file.path))).toEqual(
      Buffer.from(file.data, 'base64')
    )
  }
  expect(projectAssets(opening, operations, run)).toEqual([])
  const saved = [...files, report]
  expect((await submit(report)).result).toEqual({
    directory: run,
    sha256: Object.fromEntries(saved.map((file) => [file.path, file.sha256])),
  })
  expect(
    projects
      .listFiles()
      .map((f) => f.name)
      .sort()
  ).toEqual(saved.map((file) => file.path).sort())
  const live = projectAssets(opening, operations, run)
  expect(live).toHaveLength(7)
  const project = opening.project.peek()
  projects.closeProject()
  await expect(live[0].read()).rejects.toBeDefined()
  const reopened = projects.openProject({
    ...project,
    contents: await getProjectContents(operations, root),
  })
  const assets = projectAssets(reopened, operations, run)
  for (const item of assets) {
    expect(Buffer.from(await item.read())).toEqual(
      await readFile(join(root, run, item.name))
    )
  }
  expect(assets).toHaveLength(7)
})

it('rejects a run collision on the first frame and permits a diagnostic-only run', async (ctx) => {
  const { root, submit, chunk } = await setup(ctx)
  await mkdir(join(root, dirname(run)), { recursive: true })
  expect(
    await submit({ ...chunk('von_mises.obj', 'abc', run), size: 5 })
  ).toMatchObject({ status: 'rejected', error: 'directory_exists' })
  const fresh = `analysis/run-1797619106095-${crypto.randomUUID()}/${crypto.randomUUID()}`
  expect(
    await submit({
      ...chunk('report.md', '# Analysis incomplete\n\nNo convergence', fresh),
      transfer_id: crypto.randomUUID(),
    })
  ).toMatchObject({ status: 'succeeded' })
})

it.for(['readonly', 'cloud'] as const)(
  'does not advertise or save on a %s project',
  async (mode, ctx) => {
    const { catalog, submit, chunk, root } = await setup(ctx, mode)
    expect(catalog.commands).not.toContainEqual(
      expect.objectContaining({ id: 'project.save_results' })
    )
    expect(await submit(chunk('velocity.obj', 'test'))).toMatchObject({
      status: 'rejected',
    })
    expect(await readdir(root)).toEqual(['main.kcl'])
  }
)

it('rejects other projects, arbitrary paths, extra arguments, invalid offsets, sizes, data and markers', async (ctx) => {
  const { root, submit, chunk } = await setup(ctx)
  for (const partial of [
    { project_id: 'local:other' },
    { directory: '../evil' },
    { path: 'steps/../main.kcl' },
    { path: 'steps/2.md' },
    { path: '/evil.png', directory: run },
    { path: 'NUL.png', directory: run },
    { path: 'Pressure.obj', directory: run },
    { path: 'other.obj', directory: run },
    { path: 'fields.vtu', directory: run, size: 64 * 1024 * 1024 + 1 },
    { extra: true },
    { offset: 1 },
    { size: 0 },
    { size: 100 * 1024 * 1024 + 1 },
    { final: 1 },
    { data: '$' },
  ]) {
    expect(
      await submit({
        ...chunk('velocity.obj', 'test'),
        transfer_id: crypto.randomUUID(),
        ...partial,
      })
    ).toMatchObject({ status: 'rejected' })
  }
  expect(await readdir(root)).toEqual(['main.kcl'])
})

it('rejects symlinked parents and never writes through them', async (ctx) => {
  const { root, submit, chunk } = await setup(ctx)
  await symlink(root, join(root, 'analysis'), 'junction')
  expect(await submit(chunk('velocity.obj', 'test'))).toMatchObject({
    status: 'rejected',
  })
  expect((await readdir(root)).sort()).toEqual(['analysis', 'main.kcl'])
})

it.for([
  'approved',
  'resumed',
  'directory collision',
  'no approval',
  'different account',
  'different owner',
  'ended',
  'closed',
])(
  'only delivers a late first result to the original approved opening (%s)',
  async (mode, ctx) => {
    const {
      projects,
      opening,
      transport,
      turn,
      socket,
      submit,
      chunk,
      root,
      accountId,
      ownsOpening,
    } = await setup(ctx)
    if (mode !== 'no approval') {
      vi.stubGlobal('fetch', async () =>
        Response.json({ permission: 'ask', version: 0 })
      )
      const approval = submit(
        { project_id: projectId },
        socket,
        `consent-${crypto.randomUUID()}`,
        'simulation.request_consent'
      )
      turn.simulation.peek()?.choose('allow_once')
      expect(await approval).toMatchObject({
        result: { decision: 'allow_once' },
      })
    }
    if (mode !== 'closed') {
      const release = projects.retain(opening)
      if (release instanceof Error) throw release
      ctx.onTestFinished(release)
    }
    const other = projects.openProject({
      contents: { name: 'Other', path: '/other', children: [] },
      metadata: { title: 'Other', readWriteAccess: true },
    })
    transport.detach?.()
    if (mode === 'ended') transport.endTurn?.()
    if (mode === 'different account') accountId.value = 'other'
    if (mode === 'different owner') ownsOpening.value = false
    let next = socket
    if (mode === 'resumed') {
      socket.dispatchEvent(new Event('close'))
      next = new WebSocket('ws://example.invalid')
      transport.advertise(next)
      await transport.prepareTurn?.('turn', 'current', projectId)
    }
    if (mode === 'directory collision') {
      const collision = `analysis/run-1797619106095-${crypto.randomUUID()}/${crypto.randomUUID()}`
      await mkdir(join(root, dirname(collision)), { recursive: true })
      expect(
        await submit(
          {
            ...chunk('summary.json', '{}', collision),
            transfer_id: crypto.randomUUID(),
          },
          next
        )
      ).toMatchObject({ status: 'rejected', error: 'directory_exists' })
    }
    const data = chunk('summary.json', '{}')
    const result = await submit(data, next)
    if (
      mode !== 'approved' &&
      mode !== 'resumed' &&
      mode !== 'directory collision'
    ) {
      expect(result.status).toBe('rejected')
      expect(await readdir(root)).toEqual(['main.kcl'])
      return
    }
    expect(result.status).toBe('succeeded')
    expect(transport.savingResults?.peek()).toBe(true)
    expect(await submit(chunk('report.md', '# Saved'), next)).toMatchObject({
      status: 'succeeded',
    })
    expect(transport.savingResults?.peek()).toBe(false)
    expect(await readFile(join(root, run, 'report.md'), 'utf8')).toBe('# Saved')
    expect(projects.currentSession.peek()).toBe(other)
    expect(projects.listFiles()).toEqual([])
    const fresh = `analysis/run-1797619106095-${crypto.randomUUID()}/${crypto.randomUUID()}`
    expect(
      await submit(
        {
          ...chunk('summary.json', '{}', fresh),
          transfer_id: crypto.randomUUID(),
        },
        next
      )
    ).toMatchObject({ status: 'rejected' })
  }
)

it('blocks leaving from the first through the last verified result chunk', async (ctx) => {
  const { transport, submit, chunk, root, socket, turn } = await setup(ctx)
  const activity = {
    projectPath: root,
    queue: signal([]),
    currentConversationId: signal('current'),
    awaitingHistorySelection: false,
    isClearingChat: signal(false),
    hasPendingWork: signal(true),
    savingResults: transport.savingResults,
  }
  const blocked = () => chatBlocker(activity, '/other')
  expect(blocked()).toBeUndefined()
  vi.stubGlobal('fetch', async () =>
    Response.json({ permission: 'ask', version: 0 })
  )
  const approval = submit(
    { project_id: projectId },
    socket,
    `consent-${crypto.randomUUID()}`,
    'simulation.request_consent'
  )
  turn.simulation.peek()?.choose('allow_once')
  expect(await approval).toMatchObject({ result: { decision: 'allow_once' } })
  expect(blocked()).toBeUndefined()
  const part = chunk('velocity.obj', 'ab')
  expect(await submit({ ...part, data: btoa('a') })).toMatchObject({
    status: 'succeeded',
  })
  expect(blocked()).toMatch(/simulation/)
  expect(await submit({ ...part, offset: 1, data: btoa('b') })).toMatchObject({
    status: 'succeeded',
  })
  expect(await readFile(join(root, run, part.path), 'utf8')).toBe('ab')
  await submit(chunk('summary.json', '{}'))
  expect(blocked()).toBeDefined()
  expect(await submit(chunk('report.md', '# Flow'))).toMatchObject({
    status: 'succeeded',
  })
  expect(blocked()).toBeUndefined()
})

it.for([
  'before',
  'between',
  'token refresh between chunks',
  'token refresh during write',
  'token refresh during verification',
  'token refresh offline',
  'replay without project ID',
  'account change between chunks',
  'sign out between chunks',
  'disconnect during preparation',
  'before first chunk during preparation',
  'after receipt during preparation',
  'cancel during preparation',
  'completed offline',
  'canceled offline',
  'unidentified replay',
])(
  'protects actual transfers through manager reconnect until the result or completion (%s)',
  async (when, ctx) => {
    const {
      transport,
      turn,
      chunk,
      root,
      opening,
      projects,
      accountId,
      rotateToken,
      files,
    } = await setup(ctx)
    vi.stubGlobal('fetch', async () =>
      Response.json({ permission: 'ask', version: 0 })
    )
    vi.stubGlobal('WebSocket', ControllableSetupWebSocket)
    const actor = createZookeeperManagerActor('token', transport)
    ctx.onTestFinished(() => {
      stopZookeeperManagerActor(actor)
      ControllableSetupWebSocket.instances.length = 0
    })
    async function resume(replay?: string) {
      const completed = replay === 'completed offline'
      actor.send({
        type: ZookeeperManagerTransitions.CacheSetupAndConnect,
        conversationId: 'current',
        refParentSend: actor.send,
      })
      const ws = await vi.waitUntil(() =>
        ControllableSetupWebSocket.instances.shift()
      )
      ws.open()
      await vi.waitUntil(() =>
        ws.sentPayloads.includes(JSON.stringify({ type: 'list_modes' }))
      )
      ws.receive({
        replay: {
          messages: [
            encodeReplayMessage({
              type: 'user',
              content: 'Simulate',
              correlation_id:
                replay === 'unidentified replay' ? undefined : 'turn',
              project_name: 'Demo',
              project_id:
                replay === 'replay without project ID' ? undefined : projectId,
            }),
            ...(completed
              ? [
                  encodeReplayMessage({
                    end_of_stream: { whole_response: 'Finished' },
                  }),
                ]
              : []),
          ],
        },
      })
      ws.receive({ conversation_id: { conversation_id: 'current' } })
      await vi.waitUntil(() =>
        actor.getSnapshot().matches(ZookeeperManagerStates.WaitForContinueCheck)
      )
      const preparing = Promise.withResolvers<undefined>()
      const release = Promise.withResolvers<undefined>()
      if (replay?.endsWith('during preparation')) {
        const prepare = transport.prepareTurn?.bind(transport)
        if (!prepare) throw new Error('Missing turn preparation')
        vi.spyOn(transport, 'prepareTurn').mockImplementationOnce(
          async (...args) => {
            const instructions = await prepare(...args)
            preparing.resolve(undefined)
            await release.promise
            return instructions
          }
        )
      }
      actor.send({
        type: ZookeeperManagerStates.ContinueCheck,
        projectName: 'Demo',
        projectId,
        projectFiles: [],
      })
      if (replay?.endsWith('during preparation')) {
        await preparing.promise
        if (replay === 'cancel during preparation')
          actor.send({ type: ZookeeperManagerTransitions.Cancel })
        else ws.closeWithCode(1006)
        release.resolve(undefined)
        return ws
      }
      await vi.waitUntil(() =>
        actor.getSnapshot().matches(ZookeeperManagerStates.Ready)
      )
      expect(actor.getSnapshot().context.awaitingResponse).toBe(!completed)
      return ws
    }
    let socket = await resume()
    async function command(args: Record<string, unknown>, consent = false) {
      const id = (consent ? 'consent-' : 'result-') + crypto.randomUUID()
      socket.receive({
        client_command_request: {
          request_id: id,
          command_id: consent
            ? 'simulation.request_consent'
            : 'project.save_results',
          catalog_revision: 1,
          arguments: args,
        },
      })
      if (consent) {
        const choice = await vi.waitUntil(() => turn.simulation.peek())
        choice.choose('allow_once')
      }
      const response = await vi.waitUntil(() =>
        socket.sentPayloads.find(
          (frame) => typeof frame === 'string' && frame.includes(id)
        )
      )
      expect(JSON.parse(response)).toMatchObject({ status: 'succeeded' })
    }
    await command({ project_id: projectId }, true)
    const file = chunk('velocity.obj', 'ab')
    const first = { ...file, data: btoa('a') }
    const started =
      when === 'between' ||
      when === 'replay without project ID' ||
      when.endsWith('between chunks') ||
      when.startsWith('token refresh during') ||
      when === 'token refresh offline' ||
      when === 'disconnect during preparation' ||
      when === 'cancel during preparation'
    if (started) await command(first)
    function refreshToken() {
      rotateToken()
      if (when === 'account change between chunks') accountId.value = 'other'
      actor.send({
        type: ZookeeperManagerTransitions.AuthTokenChanged,
        apiToken: when === 'sign out between chunks' ? '' : 'another',
      })
    }
    if (when.startsWith('token refresh during')) {
      const create = files.createFile
      const read = files.readFile
      const write = vi
        .spyOn(files, 'createFile')
        .mockImplementationOnce(async (...args) => {
          const result = await create(...args)
          if (when === 'token refresh during write') refreshToken()
          return result
        })
      const verify = vi
        .spyOn(files, 'readFile')
        .mockImplementationOnce(async (...args) => {
          const result = await read(...args)
          if (when === 'token refresh during verification') refreshToken()
          return result
        })
      await command({ ...file, data: btoa('b'), offset: 1 })
      expect(write).toHaveBeenCalledOnce()
      expect(verify).toHaveBeenCalledOnce()
      expect(await readFile(join(root, run, file.path), 'utf8')).toBe('ab')
      await command(chunk('summary.json', '{}'))
      await command(chunk('report.md', '# Flow'))
      expect(transport.savingResults?.peek()).toBe(false)
      return
    }
    if (when.endsWith('between chunks')) {
      refreshToken()
      if (when !== 'token refresh between chunks') {
        expect(transport.savingResults?.peek()).toBe(false)
        return
      }
      expect(transport.savingResults?.peek()).toBe(true)
      await command({ ...file, data: btoa('b'), offset: 1 })
      expect(await readFile(join(root, run, file.path), 'utf8')).toBe('ab')
      return
    }
    const report = chunk('report.md', '# Analysis incomplete\n\nNo convergence')
    if (when === 'after receipt during preparation') await command(report)
    expect(transport.savingResults?.peek()).toBe(started)
    socket.closeWithCode(1006)
    if (when === 'token refresh offline') refreshToken()
    expect(actor.getSnapshot().context.abruptlyClosed).toBe(true)
    expect(transport.savingResults?.peek()).toBe(started)
    if (when === 'canceled offline') {
      actor.send({ type: ZookeeperManagerTransitions.Cancel })
      expect(transport.savingResults?.peek()).toBe(false)
      expect(actor.getSnapshot().context.awaitingResponse).toBe(false)
      return
    }
    socket = await resume(when)
    if (when === 'cancel during preparation') {
      expect(transport.savingResults?.peek()).toBe(false)
      return
    }
    if (when.endsWith('during preparation')) {
      expect(transport.savingResults?.peek()).toBe(started)
      socket = await resume()
      if (!started) {
        const release = projects.retain(opening)
        if (release instanceof Error) throw release
        ctx.onTestFinished(release)
        projects.suspend()
        await command(report)
        expect(await readFile(join(root, run, report.path), 'utf8')).toContain(
          'No convergence'
        )
        return
      }
    }
    if (when === 'completed offline' || when === 'unidentified replay') {
      expect(transport.savingResults?.peek()).toBe(false)
      return
    }
    expect(transport.savingResults?.peek()).toBe(started)
    if (when === 'before') await command(first)
    expect(transport.savingResults?.peek()).toBe(true)
    await command({ ...file, data: btoa('b'), offset: 1 })
    expect(await readFile(join(root, run, file.path), 'utf8')).toBe('ab')
    await command(chunk('summary.json', '{}'))
    await command(chunk('report.md', '# Flow'))
    expect(transport.savingResults?.peek()).toBe(false)
  }
)

it.for(['directory check', 'file write', 'cancel'] as const)(
  'handles a disconnect during a result chunk without losing or duplicating the save (%s)',
  async (when, ctx) => {
    const { transport, socket, files, submit, chunk, root } = await setup(ctx)
    const frame = chunk('velocity.obj', 'ab')
    const started = Promise.withResolvers<undefined>()
    const resume = Promise.withResolvers<undefined>()
    const pause = async () => {
      started.resolve(undefined)
      await resume.promise
    }
    const create = files.createFile
    const write = vi.spyOn(files, 'createFile')
    if (when === 'file write') {
      write.mockImplementationOnce(async (...args) => {
        const result = await create(...args)
        await pause()
        return result
      })
    } else {
      const stat = files.stat
      vi.spyOn(files, 'stat').mockImplementationOnce(async (...args) => {
        await pause()
        return stat(...args)
      })
    }
    transport.handleRequest(socket, {
      client_command_request: {
        request_id: 'result-' + crypto.randomUUID(),
        command_id: 'project.save_results',
        catalog_revision: 1,
        arguments: frame,
      },
    })
    await started.promise
    const next = new WebSocket('ws://example.invalid')
    transport.advertise(next)
    const disconnected = Promise.withResolvers<undefined>()
    Object.defineProperty(socket, 'readyState', {
      get() {
        disconnected.resolve(undefined)
        return WebSocket.CLOSED
      },
    })
    socket.dispatchEvent(new Event('close'))
    resume.resolve(undefined)
    await disconnected.promise
    if (when === 'cancel') {
      transport.endTurn?.()
      expect(transport.savingResults?.peek()).toBe(false)
      expect(write).not.toHaveBeenCalled()
      return
    }
    await transport.prepareTurn?.('turn', 'current', projectId)
    expect(transport.savingResults?.peek()).toBe(true)
    expect(await submit({ ...frame, data: btoa('cd') }, next)).toMatchObject({
      status: 'rejected',
    })
    expect(await submit(frame, next)).toMatchObject({ status: 'succeeded' })
    expect(write).toHaveBeenCalledOnce()
    expect(await readFile(join(root, run, frame.path), 'utf8')).toBe('ab')
    expect(await submit(chunk('summary.json', '{}'), next)).toMatchObject({
      status: 'succeeded',
    })
    expect(await submit(chunk('report.md', '# Flow'), next)).toMatchObject({
      status: 'succeeded',
      result: { directory: run, sha256: { 'velocity.obj': frame.sha256 } },
    })
    expect(transport.savingResults?.peek()).toBe(false)
  }
)

it.for([
  'attached',
  'away',
  'other account',
  'other chat',
  'other turn',
  'completed',
])(
  'replays a lost final receipt on a new socket without writing twice (%s)',
  async (mode, ctx) => {
    const {
      files,
      socket,
      transport,
      submit,
      chunk,
      projects,
      opening,
      accountId,
      conversationId,
      responding,
    } = await setup(ctx)
    const write = vi.spyOn(files, 'createFile')
    const frame = chunk('report.md', '# Analysis incomplete\n\nNo convergence')
    const response = await submit(frame)
    expect(response.status).toBe('succeeded')
    socket.dispatchEvent(new Event('close'))
    const next = new WebSocket('ws://example.invalid')
    transport.advertise(next)
    if (mode !== 'attached') {
      const release = projects.retain(opening)
      if (release instanceof Error) throw release
      ctx.onTestFinished(release)
      projects.openProject({
        contents: { name: 'Other', path: '/other', children: [] },
        metadata: { title: 'Other', readWriteAccess: true },
      })
    }
    await transport.prepareTurn?.(
      mode === 'other turn' ? 'next' : 'turn',
      'current',
      projectId
    )
    if (mode === 'other account') accountId.value = 'other'
    if (mode === 'other chat') conversationId.value = 'other'
    if (mode === 'completed') responding.value = false
    expect(
      await submit({ ...frame, data: btoa('different') }, next)
    ).toMatchObject({ status: 'rejected' })
    expect(
      await submit({ ...frame, transfer_id: crypto.randomUUID() }, next)
    ).toMatchObject({ status: 'rejected' })
    if (mode !== 'attached' && mode !== 'away') {
      expect(await submit(frame, next)).toMatchObject({ status: 'rejected' })
      expect(write).toHaveBeenCalledOnce()
      return
    }
    expect(await submit(frame, next)).toMatchObject({
      status: 'succeeded',
      result: response.result,
    })
    expect(write).toHaveBeenCalledOnce()
  }
)

it.for(['partial', 'saved'])(
  'keeps the previous chunk after rejecting a mismatched retry (%s)',
  async (mode, ctx) => {
    const { transport, socket, submit, chunk, root, files } = await setup(ctx)
    const write = vi.spyOn(files, 'createFile')
    const file = chunk('velocity.obj', 'ab')
    const frame = mode === 'partial' ? { ...file, data: btoa('a') } : file
    expect(await submit(frame)).toMatchObject({ status: 'succeeded' })
    socket.dispatchEvent(new Event('close'))
    const next = new WebSocket('ws://example.invalid')
    transport.advertise(next)
    await transport.prepareTurn?.('turn', 'current', projectId)
    for (const mismatch of [
      { data: btoa('c') },
      { transfer_id: crypto.randomUUID() },
      { data: 'invalid!' },
    ]) {
      expect(await submit({ ...frame, ...mismatch }, next)).toMatchObject({
        status: 'rejected',
      })
    }
    expect(transport.savingResults?.peek()).toBe(true)
    expect(await submit(frame, next)).toMatchObject({ status: 'succeeded' })
    if (mode === 'partial')
      expect(
        await submit({ ...file, offset: 1, data: btoa('b') }, next)
      ).toMatchObject({ status: 'succeeded' })
    expect(write).toHaveBeenCalledOnce()
    expect(await readFile(join(root, run, file.path), 'utf8')).toBe('ab')
    await submit(chunk('summary.json', '{}'), next)
    expect(await submit(chunk('report.md', '# Flow'), next)).toMatchObject({
      status: 'succeeded',
      result: { directory: run, sha256: { 'velocity.obj': file.sha256 } },
    })
  }
)

it('continues a local save across reconnects before and between chunks of the same turn', async (ctx) => {
  const { transport, socket, submit, chunk, root } = await setup(ctx)
  socket.dispatchEvent(new Event('close'))
  const first = new WebSocket('ws://example.invalid')
  transport.advertise(first)
  const part = chunk('velocity.obj', 'ab')
  expect(await submit({ ...part, data: btoa('a') }, first)).toMatchObject({
    status: 'succeeded',
  })
  const next = new WebSocket('ws://example.invalid')
  transport.advertise(next)
  first.dispatchEvent(new Event('close'))
  expect(
    await submit({ ...part, offset: 1, data: btoa('b') }, next)
  ).toMatchObject({ status: 'succeeded' })
  expect(await readFile(join(root, run, part.path), 'utf8')).toBe('ab')
  await submit(chunk('summary.json', '{}'), next)
  expect(await submit(chunk('report.md', '# Flow'), next)).toMatchObject({
    status: 'succeeded',
    result: { directory: run },
  })
})

it.for([
  'project',
  'account',
  'conversation',
  'turn',
  'completion',
  'cancel',
  'project ID',
  'chat ID',
] as const)(
  'abandons unfinished data after a change of %s',
  async (kind, ctx) => {
    const {
      transport,
      projects,
      opening,
      chunk,
      submit,
      socket,
      rotateToken,
      conversationId,
      responding,
    } = await setup(ctx)
    const step = chunk('velocity.obj', 'ab')
    expect(await submit({ ...step, data: btoa('a') })).toMatchObject({
      status: 'succeeded',
    })
    const ws = new WebSocket('ws://example.invalid')
    socket.dispatchEvent(new Event('close'))
    transport.advertise(ws)
    if (kind === 'project') {
      const release = projects.retain(opening)
      if (release instanceof Error) {
        throw release
      }
      projects.suspend()
      projects.openProject(opening.project.peek(), { reuse: true })
      release()
    }
    if (kind === 'account') {
      rotateToken()
    }
    if (kind === 'conversation') conversationId.value = 'other'
    if (kind === 'completion') responding.value = false
    if (kind === 'turn') {
      await transport.prepareTurn?.('another', 'current', projectId)
    }
    if (kind === 'cancel') {
      transport.endTurn?.()
      await transport.prepareTurn?.('turn', 'current', projectId)
    }
    if (kind === 'project ID') {
      await transport.prepareTurn?.('turn', 'current', 'local:other')
      await transport.prepareTurn?.('turn', 'current', projectId)
    }
    if (kind === 'chat ID') {
      await transport.prepareTurn?.('turn', 'other', projectId)
      await transport.prepareTurn?.('turn', 'current', projectId)
    }
    expect(
      await submit({ ...step, offset: 1, data: btoa('b') }, ws)
    ).toMatchObject({ status: 'rejected' })
    expect(projects.listFiles()).toEqual([])
  }
)

it('verifies browser storage without bounded reads and rejects changed or oversized files', async (ctx) => {
  const { submit, chunk, opening, files, root } = await setup(ctx, 'browser')
  const summary = chunk('summary.json', '{}')
  const report = chunk('report.md', '# Flow')
  expect(await submit(summary)).toMatchObject({ status: 'succeeded' })
  expect(await submit(report)).toMatchObject({ status: 'succeeded' })
  const saved = projectAssets(opening, files, run).find(
    (a) => a.name === 'summary.json'
  )
  if (!saved) throw new Error('Missing saved summary')
  expect(new TextDecoder().decode(await saved.read())).toBe('{}')
  await writeFile(
    join(root, run, 'summary.json'),
    Buffer.alloc(2 * 1024 * 1024 + 1)
  )
  expect((await saved.read()).length).toBe(2 * 1024 * 1024 + 1)
  await truncate(join(root, run, 'summary.json'), 100 * 1024 * 1024 + 1)
  await expect(saved.read()).rejects.toBeInstanceOf(Error)
})

it('opens a saved surface larger than 32 MiB while retaining the stricter volume and preview limits', async (ctx) => {
  const { root, opening, files, projects } = await setup(ctx)
  const folder = join(root, run)
  await mkdir(folder, { recursive: true })
  for (const [name, size] of [
    ['velocity.obj', 33],
    ['fields.vtu', 65],
    ['report.md', 3],
  ] as const) {
    await writeFile(join(folder, name), '')
    await truncate(join(folder, name), size * 1024 * 1024)
  }
  projects.updateProject(opening, {
    ...opening.project.peek(),
    contents: await getProjectContents(files, root),
  })
  const assets = projectAssets(opening, files, run)
  const read = vi.spyOn(files, 'readFile')
  const surface = assets.find((a) => a.name === 'velocity.obj')!
  await expect(surface.read(2 * 1024 * 1024)).rejects.toBeInstanceOf(Error)
  await expect(
    assets.find((a) => a.name === 'fields.vtu')!.read()
  ).rejects.toBeInstanceOf(Error)
  expect(read).not.toHaveBeenCalled()
  expect((await surface.read()).length).toBe(33 * 1024 * 1024)
  expect(
    (await assets.find((a) => a.name === 'report.md')!.read()).length
  ).toBe(3 * 1024 * 1024)
})

it('rejects a corrupt chunk and does not commit an early report', async (ctx) => {
  const { submit, chunk, root, projects } = await setup(ctx)
  expect(
    await submit({ ...chunk('velocity.obj', 'bad'), sha256: '0'.repeat(64) })
  ).toMatchObject({ status: 'rejected' })
  expect(await readdir(join(root, run))).toEqual([])
  expect(projects.listFiles()).toEqual([])
  const next = run.replace('1797619106095', '1797619106096')
  expect(
    await submit({
      ...chunk('report.md', '# Flow', next),
      transfer_id: crypto.randomUUID(),
    })
  ).toMatchObject({ status: 'rejected' })
  expect(await readdir(join(root, next))).toEqual([])
})
