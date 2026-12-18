import { createHash } from 'node:crypto'
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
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
import { provide, Registry } from 'plankton'
import { beforeAll, expect, it, type TestContext, vi } from 'vitest'

beforeAll(async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
})

const projectId = 'local:/synthetic'
const run = `analysis/run-1797619106095-${crypto.randomUUID()}/${crypto.randomUUID()}`
const guide =
  '# Hinge\n\n[Assembly](../../main.kcl)\n\n1. [Step 1](steps/1.md)\n'

async function setup(
  { onTestFinished }: TestContext,
  mode: 'local' | 'readonly' | 'cloud' = 'local'
) {
  const root = await mkdtemp(join(tmpdir(), 'results-'))
  await writeFile(join(root, 'main.kcl'), 'x = 1')
  const scheduler = createFileOperationsScheduler(nodeFileSystem.impl)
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
  const transport = connectApplication(
    {
      connect: (deps) =>
        createWorkspaceCommands({ ...deps, context: () => undefined }),
    },
    {
      accountId: 'account',
      registry,
      opening,
      files,
      activity: createApplicationActivity(),
      activeGroup: () => undefined,
      isCurrent: () => true,
      conversationId: () => 'current',
      isResponding: () => true,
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
  const chunk = (
    path: string,
    value: string | Buffer,
    directory = 'instructions'
  ) => ({
    project_id: projectId,
    transfer_id: transfer,
    path,
    directory,
    offset: 0,
    data: Buffer.from(value).toString('base64'),
    size: Buffer.byteLength(value),
    sha256: createHash('sha256').update(value).digest('hex'),
    final: Number(path === 'report.md' || path === 'guide.md'),
  })
  async function submit(
    args: Record<string, unknown>,
    ws = socket,
    requestId = `result-${crypto.randomUUID()}`
  ) {
    const reply = Promise.withResolvers<string>()
    send.mockImplementationOnce(reply.resolve)
    expect(
      transport.handleRequest(ws, {
        client_command_request: {
          request_id: requestId,
          command_id: 'project.save_results',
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
    submit,
    chunk,
    socket,
    changeAccount: () => {
      token = 'another'
    },
  }
}

it('rejects generic tool calls even if they name the internal command', async (ctx) => {
  const { root, submit, chunk, socket } = await setup(ctx)
  expect(
    await submit(chunk('steps/1.md', 'ok'), socket, 'generic-tool-call')
  ).toMatchObject({ status: 'rejected' })
  expect(await readdir(root)).toEqual(['main.kcl'])
})

it('saves an ordered guide after incomplete guides, verifies the receipt and updates the tree', async (ctx) => {
  const { root, projects, catalog, submit, chunk } = await setup(ctx)
  expect(catalog.commands).toContainEqual(
    expect.objectContaining({ id: 'project.save_results' })
  )
  await mkdir(join(root, 'instructions', 'guide-4'), { recursive: true })
  const step = chunk('steps/1.md', '# Attach the hinge')
  const index = chunk('guide.md', guide)
  expect(await submit(step)).toMatchObject({
    status: 'succeeded',
    result: null,
  })
  expect(projects.listFiles().map((f) => f.name)).toEqual(['1.md'])
  expect(await submit(index)).toMatchObject({
    status: 'succeeded',
    result: {
      directory: 'instructions/guide-5',
      sha256: { 'steps/1.md': step.sha256, 'guide.md': index.sha256 },
    },
  })
  expect(
    await readFile(join(root, 'instructions/guide-5/guide.md'), 'utf8')
  ).toEqual(guide)
  expect(
    projects
      .listFiles()
      .map((f) => f.name)
      .sort()
  ).toEqual(['1.md', 'guide.md'])
  expect(await submit(step)).toMatchObject({ status: 'rejected' })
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
  const { root, submit, chunk, projects } = await setup(ctx)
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
    expect(await submit(chunk('steps/1.md', 'test'))).toMatchObject({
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
        ...chunk('steps/1.md', 'test'),
        transfer_id: crypto.randomUUID(),
        ...partial,
      })
    ).toMatchObject({ status: 'rejected' })
  }
  expect(await readdir(root)).toEqual(['main.kcl'])
})

it('rejects symlinked parents and never writes through them', async (ctx) => {
  const { root, submit, chunk } = await setup(ctx)
  await symlink(root, join(root, 'instructions'), 'junction')
  expect(await submit(chunk('steps/1.md', 'test'))).toMatchObject({
    status: 'rejected',
  })
  expect((await readdir(root)).sort()).toEqual(['instructions', 'main.kcl'])
})

it.for(['missing.kcl', '%2E%2E%2Fmain.kcl', 'evil.kcl'])(
  'rejects a missing, escaping or symlinked assembly %s',
  async (name, ctx) => {
    const { root, submit, chunk, projects } = await setup(ctx)
    await symlink(join(root, 'main.kcl'), join(root, 'evil.kcl'))
    expect(await submit(chunk('steps/1.md', 'ok'))).toMatchObject({
      status: 'succeeded',
    })
    expect(
      await submit(chunk('guide.md', guide.replace('main.kcl', name)))
    ).toMatchObject({ status: 'rejected' })
    expect(projects.listFiles().map((f) => f.name)).toEqual(['1.md'])
    expect(await readdir(join(root, 'instructions/guide-2'))).toEqual(['steps'])
  }
)

it('does not complete or announce a corrupt readback', async (ctx) => {
  const { files, submit, chunk, projects } = await setup(ctx)
  vi.spyOn(files, 'readFile').mockResolvedValueOnce(new Uint8Array([0, 1]))
  expect(await submit(chunk('steps/1.md', 'ok'))).toMatchObject({
    status: 'rejected',
  })
  expect(projects.listFiles()).toEqual([])
  expect(await submit(chunk('guide.md', guide))).toMatchObject({
    status: 'rejected',
  })
})

it.for(['project', 'account', 'socket', 'turn'] as const)(
  'abandons unfinished data after a change of %s',
  async (kind, ctx) => {
    const {
      transport,
      projects,
      opening,
      chunk,
      submit,
      socket,
      changeAccount,
    } = await setup(ctx)
    const step = chunk('steps/1.md', 'ab')
    expect(await submit({ ...step, data: btoa('a') })).toMatchObject({
      status: 'succeeded',
    })
    let ws = socket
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
      changeAccount()
    }
    if (kind === 'socket') {
      ws = new WebSocket('ws://example.invalid')
      transport.advertise(ws)
    }
    if (kind === 'turn') {
      await transport.prepareTurn?.('another', 'current', projectId)
    }
    expect(
      await submit({ ...step, offset: 1, data: btoa('b') }, ws)
    ).toMatchObject({ status: 'rejected' })
    expect(projects.listFiles()).toEqual([])
  }
)

it('never overwrites a step if someone added the file while its chunks were arriving', async (ctx) => {
  const { root, submit, chunk } = await setup(ctx)
  const step = chunk('steps/1.md', 'ab')
  expect(await submit({ ...step, data: btoa('a') })).toMatchObject({
    status: 'succeeded',
  })
  const existing = join(root, 'instructions/guide-2/steps/1.md')
  await writeFile(existing, 'untouched')
  expect(await submit({ ...step, offset: 1, data: btoa('b') })).toMatchObject({
    status: 'rejected',
  })
  expect(await readFile(existing, 'utf8')).toEqual('untouched')
})

it('rejects a bad digest, an early report and repeated paths before publishing a marker', async (ctx) => {
  const { root, submit, chunk, projects } = await setup(ctx)
  expect(
    await submit({ ...chunk('steps/1.md', 'test'), sha256: '0'.repeat(64) })
  ).toMatchObject({ status: 'rejected' })
  expect(
    await submit({
      ...chunk('report.md', '# Success', run),
      transfer_id: crypto.randomUUID(),
    })
  ).toMatchObject({ status: 'rejected' })
  expect(projects.listFiles()).toEqual([])
  const step = {
    ...chunk('steps/1.md', 'ok'),
    transfer_id: crypto.randomUUID(),
  }
  expect(await submit(step)).toMatchObject({ status: 'succeeded' })
  expect(await submit(step)).toMatchObject({ status: 'rejected' })
  expect(await readdir(join(root, 'instructions/guide-3'))).toEqual(['steps'])
})
