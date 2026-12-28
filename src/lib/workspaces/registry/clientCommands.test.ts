import { ControllableSetupWebSocket } from '@src/lib/zookeeper/testUtils'
import {
  createZookeeperManagerActor,
  stopZookeeperManagerActor,
  ZookeeperManagerTransitions,
} from '@src/lib/zookeeper/zookeeperManagerMachine'
import type {
  ApplicationAutomation,
  ApplicationAction,
} from '@src/lib/zookeeper/clientCommands'
import { computed, signal } from '@preact/signals-core'
import { expect, it, vi, onTestFinished } from 'vitest'
import { provide, Registry, slot } from 'plankton'
import { createTestSettings } from '@src/lib/kcl/testFixtures'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { settingsService } from '@src/lib/settings/registry/contract'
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
import {
  createArrangement,
  leaves,
  updateLayout,
  type Workspace,
} from '@src/lib/workspaces/layout'
import type { ActiveWorkspace } from '@src/lib/workspaces/tabs'
import { matchesWorkspace } from '@src/lib/workspaces/matching'
import { area, homePreview, withFiles } from '@src/lib/workspaces/presets'

const code = area('editor', 'file', 'editors.code')
const split = withFiles(code)
const definition: Workspace = {
  id: 'code',
  label: 'Code',
  defaultScope: 'project',
  defaultVersion: 1,
  layout: code,
}

function setup(automation?: ApplicationAutomation) {
  const data = new Map<string, string>()
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
  }
  const library = {
    definitions: [] as readonly Workspace[],
    presets: [definition],
    update(value: readonly Workspace[]) {
      this.definitions = value
    },
  }
  const active = createArrangement(definition, undefined, storage)
  const select = vi.fn()
  const share = vi.fn(async (_item: Workspace) => 'shared.project.example')
  const confirm = vi.fn(() => false)
  const selection = signal<ActiveWorkspace>({
    tabId: 'one',
    workspace: definition,
    arrangement: active,
    options: [definition],
    select,
    share,
  })
  const context = {
    tab: { id: 'one', file: 'main.kcl', scope: 'project' as const },
    library,
    areas: [],
    choices: [
      { id: 'editors.code', scope: 'file', label: 'Code' },
      {
        id: 'files',
        scope: 'project',
        label: 'Project Files',
        zookeeper: { placement: 'left' },
      },
      { id: 'activity', scope: 'global', label: 'Activity' },
    ] as const,
  }
  const account = { token: 'private' }
  const commands = createWorkspaceCommands({
    automation,
    selection,
    context: () => context,
    confirm,
    getApiToken: () => account.token,
  })
  return {
    commands,
    active,
    library,
    selection,
    context,
    storage,
    confirm,
    select,
    share,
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

async function projectCommands(
  workspace = definition,
  options: readonly Workspace[] = [workspace]
) {
  const registry = new Registry()
  const settings = createTestSettings()
  const field = workspaceSettings.layout.workspaces.createSetting()
  settings.current.value.layout.workspaces = field
  vi.spyOn(settings, 'send').mockImplementation((event) => {
    if (
      event.type === 'set.layout.workspaces' &&
      event.data.level === 'user' &&
      isWorkspaceLibrary(event.data.value)
    )
      field.user = event.data.value
  })
  const provider = slot([provide(settingsService, settings)])
  await registry.configure([workspaces, provider])
  onTestFinished(() => registry.dispose())
  const tabs = registry.required(workspaceTabsService)
  const projects = createProjectSessionService({
    readFile: vi.fn(),
    writeFile: vi.fn(),
  })
  const opening = projects.openProject({
    contents: { name: 'Project', path: '/project', children: [] },
    metadata: { title: 'Project', readWriteAccess: true },
  })
  tabs.visitProject(
    {
      scope: 'project',
      project: { kind: 'local', path: '/project' },
      file: 'main.kcl',
    },
    opening,
    projects.retain
  )
  const tabId = tabs.activeId.peek()
  if (!tabId) throw new Error('Missing project Tab')
  const arrangement = createArrangement(workspace)
  const select = vi.fn()
  tabs.connectSelection(() => ({
    tabId,
    arrangement,
    workspace,
    options,
    select,
  }))
  const commands = registry.required(projectClientCommandsService).connect({
    opening,
    activeGroup: () => undefined,
    isCurrent: () => true,
    getApiToken: () => 'private',
    confirm: () => true,
  })
  return {
    registry,
    provider,
    settings,
    field,
    arrangement,
    select,
    commands,
    ...connect(commands),
  }
}

it('publishes command edits through user Settings and rejects a stale edit after a Settings change', async () => {
  const { registry, field, arrangement, request, inspect } =
    await projectCommands()
  const created = await request('create', {
    token: await inspect(),
    name: 'Review',
  })
  expect(created.status).toBe('succeeded')
  expect(field.user).toMatchObject([{ label: 'Review', layout: code }])
  const token = await inspect()
  field.user = field.current.map((w) => ({ ...w, label: 'From Settings' }))
  const result = await request('update', {
    token,
    workspace_id: created.result?.id,
    name: 'Stale',
  })
  expect(result.status).toBe('rejected')
  expect(
    registry.get(workspaceDefinitionsFacet).map((c) => c.workspace.label)
  ).toContain('From Settings')
  expect(arrangement.get()).toEqual(code)
})

it('refuses personal saves while Settings is absent and resumes when the provider returns', async () => {
  const { registry, provider, settings, field, request, inspect } =
    await projectCommands()
  await request('create', { token: await inspect(), name: 'Review' })
  const token = await inspect()
  await registry.replace(provider, [])
  expect((await request('create', { token, name: 'Stale' })).status).toBe(
    'rejected'
  )
  expect((await request('inspect')).result?.personal).toEqual([])
  const unavailable = await request('create', {
    token: await inspect(),
    name: 'Unavailable',
  })
  expect(unavailable.status).toBe('rejected')
  expect(unavailable.error).toMatch(/Settings/)
  await registry.replace(provider, [provide(settingsService, settings)])
  const restored = await request('create', {
    token: await inspect(),
    name: 'Restored',
  })
  expect(restored.status).toBe('succeeded')
  expect(field.current.map((w) => w.label)).toEqual(['Review', 'Restored'])
})

it('keeps global picker destinations out of Home preview project commands', async () => {
  const libraries: Workspace = {
    id: 'home',
    label: 'Libraries',
    defaultScope: 'global',
    defaultVersion: 1,
    layout: area('home.libraries', 'global'),
  }
  const { request, select, commands } = await projectCommands(homePreview, [
    homePreview,
    definition,
    libraries,
  ])
  const inspection = await request('inspect')
  const result = await request('select', {
    token: inspection.result?.token,
    workspace_id: libraries.id,
  })
  expect(select).not.toHaveBeenCalled()
  expect(result.status).toBe('rejected')
  const compatible = [
    expect.objectContaining({ id: homePreview.id }),
    expect.objectContaining({ id: definition.id }),
  ]
  expect(inspection.result?.compatible).toEqual(compatible)
  expect(commands.snapshot?.()?.compatible).toEqual(compatible)
})

it('uses the destination scope for preset name conflicts', async () => {
  const { request, inspect } = setup()
  const name = 'Code'
  expect(
    (await request('create', { token: await inspect(), name })).status
  ).toBe('rejected')
  const created = await request('create', {
    token: await inspect(),
    scope: 'global',
    name,
    layout_json: JSON.stringify(area('feed', 'global', 'activity')),
  })
  expect(created.status).toBe('succeeded')
})

it('advertises authoring tools and stages a layout that the user can cancel or submit', async () => {
  const { catalog, active, request, inspect, storage } = setup()
  expect(catalog.commands).toContainEqual(
    expect.objectContaining({ id: 'workspaces.preview' })
  )
  const info = await request('inspect')
  expect(info.result).toMatchObject({
    active: 'code',
    layout: code,
    areas: expect.arrayContaining([
      expect.objectContaining({ areaId: 'files', scope: 'project' }),
    ]),
  })
  expect(JSON.stringify(info)).not.toContain('private')
  const preview = {
    token: info.result?.token,
    layout_json: JSON.stringify(split),
  }
  expect(await request('preview', preview)).toMatchObject({
    status: 'succeeded',
    result: { draft: true },
  })
  expect(active.get()).toEqual(split)
  expect(active.arranging.value).toBe(true)
  expect(createArrangement(definition, undefined, storage).get()).toEqual(code)
  active.cancel()
  expect(active.get()).toEqual(code)
  expect((await request('preview', preview)).status).toBe('rejected')
  await request('preview', { ...preview, token: await inspect() })
  active.submit()
  expect(createArrangement(definition, undefined, storage).get()).toEqual(split)
  active.undo()
  expect(active.get()).toEqual(code)
})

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
  const { request, inspect, active, confirm, library } = setup()
  const rules = [{ kind: 'extension', extension: '.kcl' }]
  const created = await request('create', {
    token: await inspect(),
    name: 'Review',
    layout_json: JSON.stringify(split),
    rules_json: JSON.stringify(rules),
  })
  const workspace_id = created.result?.id
  expect(library.definitions).toMatchObject([
    {
      label: 'Review',
      defaultScope: 'project',
      layout: split,
      fileRules: rules,
    },
  ])
  await request('update', {
    workspace_id,
    token: await inspect(),
    name: 'Review parts',
  })
  expect(library.definitions).toMatchObject([
    { id: workspace_id, label: 'Review parts', fileRules: rules },
  ])
  expect(active.get()).toEqual(code)
  expect(
    (await request('delete', { workspace_id, token: await inspect() })).status
  ).toBe('rejected')
  expect(library.definitions).toHaveLength(1)
  confirm.mockReturnValue(true)
  await request('delete', { workspace_id, token: await inspect() })
  expect(library.definitions).toHaveLength(0)
})

it('selects compatible definitions and writes only confirmed project copies', async () => {
  const { request, inspect, select, share, confirm } = setup()
  await request('select', { workspace_id: 'missing', token: await inspect() })
  expect(select).not.toHaveBeenCalled()
  await request('select', { workspace_id: 'code', token: await inspect() })
  expect(select).toHaveBeenCalledWith('code')
  await request('share', { name: 'Review', token: await inspect() })
  expect(share).not.toHaveBeenCalled()
  confirm.mockReturnValue(true)
  await request('share', { name: 'Review', token: await inspect() })
  expect(share).toHaveBeenCalledWith(
    expect.objectContaining({ label: 'Review', layout: code })
  )
})

it.each([
  { ...split, sizes: [1] },
  { ...split, children: [code, code] },
  { ...code, scope: 'global' },
  { ...code, areaId: 'unknown' },
  { ...code, extra: true },
])(
  'rejects invalid or unavailable placements before changing or previewing the layout (%#)',
  async (layout) => {
    const { request, inspect, active } = setup()
    for (const command of ['preview', 'apply'])
      expect(
        (
          await request(command, {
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
  const { request, inspect, active, context, library, account, selection } =
    setup()
  for (const change of [
    () => {
      context.tab = { ...context.tab, id: 'two' }
      selection.value = { ...selection.peek(), tabId: 'two' }
    },
    () => {
      context.tab = { ...context.tab, file: 'other.kcl' }
    },
    () => {
      library.definitions = [...library.definitions]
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
  expect(library.definitions).toHaveLength(0)
})

it('rejects unadvertised fields, stale catalogs and changes to built-ins', async () => {
  const { request, inspect, confirm, library } = setup()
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
  expect(library.definitions).toHaveLength(0)
})

it('authors a Global Workspace with file Areas or an explicit layout', async () => {
  const { request, inspect, library } = setup()
  const args = { scope: 'global', name: 'Activity dashboard' }
  expect(
    (
      await request('create', {
        ...args,
        name: 'Project browser',
        token: await inspect(),
      })
    ).status
  ).toBe('succeeded')
  const layout = area('feed', 'global', 'activity')
  await request('create', {
    ...args,
    token: await inspect(),
    layout_json: JSON.stringify(layout),
  })
  const workspace = library.definitions.find(
    (item) => item.label === args.name
  )!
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
          request_id: 'apply',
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

function workspaceSession() {
  const actions: ApplicationAction[] = []
  const session = { conversation: 'original', proactive: true, current: true }
  const state = setup({
    isCurrent: () => session.current,
    conversation: () => session.conversation,
    proactive: () => session.proactive,
    acceptTab: vi.fn(),
    record: (action) => actions.push(action),
  })
  state.commands.beginTurn()
  return { ...state, actions, session }
}

it('shares an Area change with Workspace Undo, Redo and the originating conversation', async () => {
  const { commands, actions, active } = workspaceSession()
  expect(commands.snapshot()).toMatchObject({
    active: 'code',
    areas: expect.arrayContaining([
      expect.objectContaining({ areaId: 'files', placement: 'left' }),
    ]),
  })
  await commands.openArea('files', 'proactive')
  const available = computed(() => actions[0].canUndo?.())
  expect(available.value).toBe(true)
  expect(leaves(active.get()).map((item) => item.areaId)).toEqual([
    'files',
    'editors.code',
  ])
  active.undo()
  expect(available.value).toBe(false)
  expect(active.get()).toEqual(code)
  expect(await commands.openArea('files', 'standing')).toBeInstanceOf(Error)
  active.redo()
  expect(available.value).toBe(true)
  expect(commands.snapshot()?.undone).toEqual([])
  expect(actions[0].undo?.()).toBe(true)
  expect(active.get()).toEqual(code)
  expect(await commands.openArea('files', 'explicit')).not.toBeInstanceOf(Error)
})

it('respects a manual collapse across conversations and reloads until an explicit request', async () => {
  const { commands, active, session, selection, storage } = workspaceSession()
  active.set(split)
  active.set(
    updateLayout(split, 'files', (item) => ({ ...item, collapsed: true }))
  )
  commands.beginTurn()
  expect(commands.snapshot()?.manuallyCollapsed).toEqual(['files'])
  expect(await commands.openArea('files', 'standing')).toBeInstanceOf(Error)
  expect(await commands.openArea('files', 'proactive')).toBeInstanceOf(Error)
  session.conversation = 'other'
  commands.beginTurn()
  expect(await commands.openArea('files', 'proactive')).toBeInstanceOf(Error)
  const restored = createArrangement(definition, undefined, storage)
  selection.value = { ...selection.peek(), arrangement: restored }
  expect(await commands.openArea('files', 'proactive')).toBeInstanceOf(Error)
  await commands.openArea('files', 'explicit')
  expect(restored.get()).toEqual(split)
})

it('refuses unrequested edits while disabled and discards changes after leaving the tab', async () => {
  const { session, commands, active, inspect, request } = workspaceSession()
  session.proactive = false
  expect(await commands.openArea('files', 'standing')).toBeInstanceOf(Error)
  expect(await commands.openArea('files', 'proactive')).toBeInstanceOf(Error)
  await commands.openArea('files', 'explicit')
  expect(leaves(active.get())).toHaveLength(2)
  session.proactive = true
  expect(
    (
      await request('apply', {
        token: await inspect(),
        layout_json: JSON.stringify(code),
      })
    ).status
  ).toBe('rejected')
  const token = await inspect()
  session.current = false
  expect(
    (
      await request('apply', {
        token,
        intent: 'explicit',
        layout_json: JSON.stringify(code),
      })
    ).status
  ).toBe('rejected')
  expect(leaves(active.get())).toHaveLength(2)
})

it('undoing an Area opening keeps a later widget edit and rebases its history', async () => {
  const { commands, actions, active } = workspaceSession()
  await commands.openArea('files', 'proactive')
  const manuallyPinned = {
    start: [{ kind: 'item', itemId: 'settings' }],
    end: [],
    hidden: [],
  } as const
  active.setStatus(manuallyPinned)
  expect(actions[0].undo?.()).toBe(true)
  expect(active.statusBar.value).toEqual(manuallyPinned)
  expect(active.get()).toEqual(code)
  active.undo()
  expect(active.get()).toEqual(code)
  expect(active.statusBar.value.start).toHaveLength(0)
})

it('does not undo an opening if the user changed that Area', async () => {
  const { commands, active, actions } = workspaceSession()
  await commands.openArea('files', 'proactive')
  const first = leaves(active.get())[0]
  const edited = updateLayout(active.get(), first.id, () => ({
    ...first,
    collapsed: true,
  }))
  active.set(edited)
  expect(actions[0].undo?.()).toBe(false)
  expect(active.get()).toEqual(edited)
})

it('switches Workspaces with the same Undo and Redo history as the activity entry', async () => {
  const { selection, active, select, request, inspect, actions, commands } =
    workspaceSession()
  const design = { ...definition, id: 'design', layout: split }
  const next = createArrangement(design)
  selection.value = { ...selection.peek(), options: [definition, design] }
  select.mockImplementation((id: string) => {
    const arrangement = id === 'code' ? active : next
    selection.value = {
      ...selection.peek(),
      arrangement,
      workspace: arrangement.definition,
    }
  })
  const result = await request('select', {
    token: await inspect(),
    workspace_id: 'design',
  })
  expect(result.status).toBe('succeeded')
  expect(selection.peek().arrangement).toBe(next)
  await commands.openArea('activity', 'explicit')
  expect(actions[1].undo?.()).toBe(true)
  expect(actions[0].undo?.()).toBe(true)
  expect(selection.peek().arrangement).toBe(active)
  expect(active.canRedo()).toBe(true)
  active.redo()
  expect(selection.peek().arrangement).toBe(next)
  expect(actions[0].canUndo?.()).toBe(true)
  expect(next.canRedo()).toBe(true)
  next.redo()
  expect(leaves(next.get()).some((item) => item.areaId === 'activity')).toBe(
    true
  )
})

it('uses the live canvas dimensions to place new Areas and refuses unusable splits', async () => {
  const canvas = document.createElement('div')
  canvas.dataset.layoutSurface = ''
  document.body.append(canvas)
  try {
    const bounds = vi.spyOn(canvas, 'getBoundingClientRect')
    const { commands, active } = workspaceSession()
    bounds.mockReturnValue(new DOMRect(6, 42, 220, 150))
    expect(await commands.openArea('files', 'proactive')).toBeInstanceOf(Error)
    expect(active.get()).toEqual(code)
    bounds.mockReturnValue(new DOMRect(6, 42, 1498, 769))
    expect(await commands.openArea('files', 'proactive')).not.toBeInstanceOf(
      Error
    )
    expect(leaves(active.get()).map((item) => item.areaId)).toEqual([
      'files',
      'editors.code',
    ])
    bounds.mockReturnValue(new DOMRect(6, 42, 360, 600))
    expect(await commands.openArea('activity', 'proactive')).not.toBeInstanceOf(
      Error
    )
    expect(active.get()).toMatchObject({
      kind: 'split',
      children: [{ kind: 'split', direction: 'vertical' }, code],
    })
  } finally {
    canvas.remove()
  }
})
