import { ControllableSetupWebSocket } from '@src/lib/zookeeper/testUtils'
import {
  createZookeeperManagerActor,
  stopZookeeperManagerActor,
  ZookeeperManagerTransitions,
} from '@src/lib/zookeeper/zookeeperManagerMachine'
import { expect, it, vi, onTestFinished } from 'vitest'
import { provide, Registry } from 'plankton'
import { createTestSettings } from '@src/lib/kcl/testFixtures'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { settingsService } from '@src/registry/contracts/settings'
import workspaces from '@src/lib/workspaces/registry'
import { isWorkspaceLibrary } from '@src/lib/workspaces/library'
import { workspaceSettings } from '@src/lib/workspaces/registry/settings'
import {
  workspaceDefinitionsFacet,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import { projectClientCommandsService } from '@src/lib/zookeeper/registry/contract'
import type { ClientCommandTransport } from '@src/lib/zookeeper/clientCommands'
import { createWorkspaceCommands } from '@src/lib/workspaces/registry/clientCommands'
import { createArrangement, type Workspace } from '@src/lib/workspaces/layout'
import { matchesWorkspace } from '@src/lib/workspaces/matching'
import { area, withFiles } from '@src/lib/workspaces/presets'

const code = area('editor', 'file', 'editors.code')
const split = withFiles(code)
const definition: Workspace = {
  id: 'code',
  label: 'Code',
  defaultScope: 'file',
  defaultVersion: 1,
  layout: code,
}

function setup() {
  const data = new Map<string, string>()
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
  }
  const active = createArrangement(definition, undefined, storage)
  const select = vi.fn()
  const confirm = vi.fn(() => false)
  const context = {
    tab: { id: 'one', file: 'main.kcl', scope: 'file' as const },
    selection: { arrangement: active, options: [definition], select },
    personal: [] as readonly Workspace[],
    presets: [definition],
    update: (next: readonly Workspace[]) => {
      context.personal = next
    },
    choices: [
      { id: 'editors.code', scope: 'file', label: 'Code' },
      { id: 'files', scope: 'project', label: 'Project Files' },
      { id: 'activity', scope: 'global', label: 'Activity' },
    ] as const,
  }
  const account = { token: 'private' }
  const commands = createWorkspaceCommands({
    context: () => context,
    confirm,
    getApiToken: () => account.token,
  })
  return {
    commands,
    active,
    context,
    storage,
    confirm,
    select,
    account,
    ...connect(commands),
  }
}

function connect(commands: ClientCommandTransport) {
  const send = vi.fn()
  const socket = { readyState: WebSocket.OPEN, send } as unknown as WebSocket
  commands.advertise(socket)
  const catalog = JSON.parse(send.mock.calls[0][0])
  let counter = 0
  function request(
    id: string,
    args: Record<string, unknown> = {},
    revision = 1
  ) {
    return new Promise<{
      status: string
      result?: Record<string, unknown>
      error?: string
    }>((resolve) => {
      send.mockImplementationOnce((frame: string) => resolve(JSON.parse(frame)))
      commands.handleRequest(socket, {
        client_command_request: {
          command_id: 'workspaces.' + id,
          arguments: args,
          catalog_revision: revision,
          request_id: String(++counter),
        },
      })
    })
  }
  async function inspect() {
    const response = await request('inspect')
    expect(response.status).toBe('succeeded')
    return response.result?.token
  }
  return { catalog, request, inspect }
}

it('applies layout and status changes immediately, one undo step each', async () => {
  const { active, request, inspect, storage } = setup()
  active.setStatus({
    start: [{ kind: 'item', itemId: 'settings' }],
    end: [],
    hidden: [],
  })
  const change = { token: await inspect(), layout_json: JSON.stringify(split) }
  expect((await request('apply', change)).status).toBe('succeeded')
  expect(active.arranging.value).toBe(false)
  expect(createArrangement(definition, undefined, storage).get()).toEqual(split)
  expect((await request('apply', change)).status).toBe('rejected')
  const info = await request('inspect')
  const widget = JSON.stringify(['item', 'settings'])
  expect(
    (await request('unpin', { token: info.result?.token, widget })).status
  ).toBe('succeeded')
  expect(active.statusBar.value.hidden).toEqual(['settings'])
  expect(
    (await request('pin', { token: await inspect(), widget, side: 'end' }))
      .status
  ).toBe('succeeded')
  expect(active.statusBar.value.end).toEqual([
    { kind: 'item', itemId: 'settings' },
  ])
  active.undo()
  expect(active.statusBar.value.hidden).toEqual(['settings'])
  active.undo()
  expect(active.statusBar.value.start).toHaveLength(1)
  active.undo()
  expect(active.get()).toEqual(code)
})

it('saves a matching personal definition, renames it and respects confirmation on delete', async () => {
  const { request, inspect, active, confirm, context } = setup()
  const rules = [{ kind: 'extension', extension: '.kcl' }]
  const created = await request('create', {
    token: await inspect(),
    name: 'Review',
    layout_json: JSON.stringify(split),
    rules_json: JSON.stringify(rules),
  })
  const workspace_id = created.result?.id
  expect(context.personal).toMatchObject([
    { label: 'Review', layout: split, fileRules: rules },
  ])
  await request('update', {
    workspace_id,
    token: await inspect(),
    name: 'Review parts',
  })
  expect(context.personal).toMatchObject([
    { id: workspace_id, label: 'Review parts', fileRules: rules },
  ])
  expect(active.get()).toEqual(code)
  expect(
    (await request('delete', { workspace_id, token: await inspect() })).status
  ).toBe('rejected')
  expect(context.personal).toHaveLength(1)
  confirm.mockReturnValue(true)
  await request('delete', { workspace_id, token: await inspect() })
  expect(context.personal).toHaveLength(0)
})

it('selects compatible definitions', async () => {
  const { request, inspect, select } = setup()
  await request('select', { workspace_id: 'missing', token: await inspect() })
  expect(select).not.toHaveBeenCalled()
  await request('select', { workspace_id: 'code', token: await inspect() })
  expect(select).toHaveBeenCalledWith('code')
})

it.each([
  { ...split, sizes: [1] },
  { ...split, children: [code, code] },
  { ...code, scope: 'global' },
  { ...code, areaId: 'unknown' },
  { ...code, extra: true },
])(
  'rejects invalid or unavailable placements before changing the layout (%#)',
  async (layout) => {
    const { request, inspect, active } = setup()
    expect(
      (
        await request('apply', {
          token: await inspect(),
          layout_json: JSON.stringify(layout),
        })
      ).status
    ).toBe('rejected')
    expect(active.arranging.value).toBe(false)
    expect(active.get()).toEqual(code)
  }
)

it('rejects stale changes after switching Tabs, changing files, editing, or signing out', async () => {
  const { request, inspect, active, context, account } = setup()
  for (const change of [
    () => {
      context.tab = { ...context.tab, id: 'two' }
    },
    () => {
      context.tab = { ...context.tab, file: 'other.kcl' }
    },
    () => {
      context.personal = [...context.personal]
    },
    () => active.set(split),
    () => active.begin(),
    () => {
      active.cancel()
      account.token = 'another'
    },
  ]) {
    const token = await inspect()
    change()
    expect(
      (await request('create', { token, name: 'Wrong target' })).status
    ).toBe('rejected')
  }
  expect(context.personal).toHaveLength(0)
})

it('rejects unadvertised fields, stale catalogs and changes to built-ins', async () => {
  const { request, inspect, confirm, context } = setup()
  const token = await inspect()
  expect(
    (await request('create', { token, name: 'Test', extra: 'field' })).status
  ).toBe('rejected')
  expect((await request('create', { token, name: 'Test' }, 2)).status).toBe(
    'rejected'
  )
  expect(
    (await request('delete', { token, workspace_id: 'code' })).status
  ).toBe('rejected')
  expect(
    (
      await request('update', {
        token: await inspect(),
        workspace_id: 'code',
        name: 'Test',
      })
    ).status
  ).toBe('rejected')
  expect(confirm).not.toHaveBeenCalled()
  expect(context.personal).toHaveLength(0)
})

it('authors a Global Workspace from a File Tab without leaking File Areas into Home', async () => {
  const { request, inspect, context } = setup()
  const args = { scope: 'global', name: 'Activity dashboard' }
  expect(
    (await request('create', { ...args, token: await inspect() })).status
  ).toBe('rejected')
  const layout = area('feed', 'global', 'activity')
  await request('create', {
    ...args,
    token: await inspect(),
    layout_json: JSON.stringify(layout),
  })
  const [workspace] = context.personal
  expect(workspace.layout).toEqual(layout)
  expect(matchesWorkspace({ workspace }, { tab: { scope: 'global' } })).toBe(
    true
  )
  expect(
    matchesWorkspace(
      { workspace },
      { tab: { scope: 'project', project: { kind: 'cloud', id: 'demo' } } }
    )
  ).toBe(false)
})

it('advertises and executes Workspace commands through a Zookeeper connection', async () => {
  vi.stubGlobal('WebSocket', ControllableSetupWebSocket)
  const { commands, active } = setup()
  const actor = createZookeeperManagerActor('private', commands)
  try {
    actor.send({
      type: ZookeeperManagerTransitions.CacheSetupAndConnect,
      refParentSend: (event) => actor.send(event),
    })
    const socket = ControllableSetupWebSocket.instances.at(-1)!
    socket.open()
    const frames = () => socket.sentPayloads.map((frame) => JSON.parse(frame))
    await vi.waitFor(() =>
      expect(
        frames().find((f) => f.type === 'update_client_command_schema')
          ?.commands
      ).toContainEqual(expect.objectContaining({ id: 'workspaces.inspect' }))
    )
    socket.receive({
      client_command_request: {
        request_id: 'inspect',
        catalog_revision: 1,
        command_id: 'workspaces.inspect',
        arguments: {},
      },
    })
    const token = await vi.waitFor(() => {
      const reply = frames().find((f) => f.request_id === 'inspect')
      expect(reply?.result?.token).toBeTypeOf('string')
      return reply.result.token
    })
    socket.receive(
      {
        client_command_request: {
          request_id: 'preview',
          catalog_revision: 1,
          command_id: 'workspaces.apply',
          arguments: { token, layout_json: JSON.stringify(split) },
        },
      },
      'msgpack'
    )
    await vi.waitFor(() => expect(active.get()).toEqual(split))
    expect(active.arranging.value).toBe(false)
  } finally {
    stopZookeeperManagerActor(actor)
    vi.unstubAllGlobals()
    ControllableSetupWebSocket.instances = []
  }
})
