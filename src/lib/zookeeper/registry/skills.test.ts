import workspaces from '@src/lib/workspaces/registry'
import { createTestSettings } from '@src/lib/kcl/testFixtures'
import { settingsService } from '@src/registry/contracts/settings'
import { getAppSettingsFilePath } from '@src/lib/desktop'
import { signal } from '@preact/signals-core'
import { provide, Registry } from 'plankton'
import { beforeAll, expect, it, vi, onTestFinished } from 'vitest'
import fsZds, { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { createMemoryFileSystem } from '@src/lib/fs-zds/memory'
import nodefs from '@src/lib/fs-zds/nodefs'
import { createFileOperationsScheduler } from '@src/lib/fileSystem/scheduler'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import {
  authService,
  type AuthRegistryService,
} from '@src/lib/auth/registry/contract'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { composerBehaviorsFacet } from '@src/lib/composer/registry/contract'
import {
  projectClientCommandsService,
  turnCommandsFacet,
} from '@src/lib/clientCommands/registry/contract'
import { catalog as createCatalog } from '@src/lib/clientCommands/catalog'
import { skillResources } from '@src/lib/zookeeper/registry/skillResources'

async function personalRoot() {
  return fsZds.join(fsZds.dirname(await getAppSettingsFilePath()), 'resources')
}
vi.mock('@src/env', async (importOriginal) => ({
  ...(await importOriginal()),
  getEnvironmentNameFromEnv: () => 'test',
}))
beforeAll(() =>
  moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
)

async function setup() {
  const fs = createMemoryFileSystem(nodefs.impl)
  for (const dir of ['/bracket', '/other'])
    await fs.mkdir(dir, { recursive: true })
  const scheduler = createFileOperationsScheduler(fs)
  const registry = new Registry()
  onTestFinished(async () => {
    await registry.dispose()
    await scheduler.dispose()
  })
  const sessions = createProjectSessionService(scheduler.operations)
  const open = (path: string) =>
    sessions.openProject({
      contents: { path, name: path, children: [] },
      metadata: { title: path, readWriteAccess: true },
    })
  const opening = open('/bracket')
  await registry.configure([
    workspaces,
    provide(settingsService, createTestSettings()),
    skillResources,
    provide(authService, {
      isLoggedIn: signal(true),
      user: signal({ id: 'user1' }),
    } as AuthRegistryService),
    provide(fileOperationsService, scheduler.operations),
    provide(projectSessionService, sessions),
  ])
  const confirm = vi.fn(() => true)
  const commands = createCatalog(
    {
      opening,
      confirm,
      activeGroup: () => undefined,
      isCurrent: () => sessions.currentSession.peek() === opening,
      getApiToken: () => 'token',
    },
    registry.required(projectClientCommandsService),
    [],
    'session',
    registry.get(turnCommandsFacet)
  )
  commands.beginTurn('project')
  const send = vi.fn()
  const socket = { send, readyState: WebSocket.OPEN } as unknown as WebSocket
  commands.advertise(socket)
  const catalog = JSON.parse(send.mock.calls[0][0])
  const request = (args: Record<string, unknown>) =>
    new Promise<{
      status: string
      result?: { reference: string }
      error?: string
    }>((resolve) => {
      send.mockImplementationOnce((text) => resolve(JSON.parse(text)))
      commands.handleRequest(socket, {
        client_command_request: {
          command_id: 'skills.create',
          request_id: crypto.randomUUID(),
          catalog_revision: catalog.revision,
          arguments: args,
        },
      })
    })
  const prepare = () =>
    registry.get(composerBehaviorsFacet)[0].prepare?.('$metric $project:metric')
  return {
    request,
    prepare,
    open,
    confirm,
    catalog,
    files: scheduler.operations,
  }
}

it('advertises creation, refreshes the Composer immediately and isolates same-name skills across projects', async () => {
  const { request, prepare, open, confirm, catalog, files } = await setup()
  expect(catalog.commands).toContainEqual(
    expect.objectContaining({ id: 'workspaces.inspect' })
  )
  expect(catalog.commands).toContainEqual(
    expect.objectContaining({ id: 'skills.create' })
  )
  expect(
    await request({ scope: 'user', name: 'metric', instructions: 'Use mm' })
  ).toMatchObject({ status: 'succeeded', result: { reference: '$metric' } })
  expect(
    await request({ scope: 'project', name: 'metric', instructions: 'Use M4' })
  ).toMatchObject({
    status: 'succeeded',
    result: { reference: '$project:metric' },
  })
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('Use M4'))
  expect(
    await files.exists(
      fsZds.join(
        await personalRoot(),
        'zookeeper.skills',
        'test',
        'user1',
        'metric.md'
      )
    )
  ).toBe(true)
  expect(await files.exists('/bracket/.zoo/zookeeper.skills/metric.md')).toBe(
    true
  )
  await vi.waitFor(async () => expect(await prepare()).toContain('Use M4'))
  expect(
    await request({
      scope: 'project',
      name: 'metric',
      instructions: 'Overwrite',
    })
  ).toMatchObject({ status: 'rejected' })
  expect(await prepare()).toContain('Use M4')
  open('/other')
  await vi.waitFor(async () => expect(await prepare()).toContain('Use mm'))
  expect(await prepare()).not.toContain('Use M4')
  expect(
    await request({ scope: 'project', name: 'late', instructions: 'Late' })
  ).toMatchObject({ status: 'rejected' })
})

it('rejects invalid proposals before confirmation and writes nothing when declined', async () => {
  const { request, confirm, files } = await setup()
  const proposal = { scope: 'user', name: 'metric', instructions: 'Use mm' }
  for (const change of [
    { scope: 'unknown' },
    { name: '../escape' },
    { name: 'CON' },
    { instructions: ' ' },
    { path: '/other' },
  ]) {
    expect(await request({ ...proposal, ...change })).toMatchObject({
      status: 'rejected',
    })
  }
  expect(confirm).not.toHaveBeenCalled()
  confirm.mockReturnValue(false)
  expect(await request(proposal)).toMatchObject({ status: 'rejected' })
  expect(await files.exists(await personalRoot())).toBe(false)
})
