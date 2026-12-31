import { createWorkspaceTabs } from '@src/lib/workspaces/tabs'
import { Registry, slot } from 'plankton'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { expect, it, vi } from 'vitest'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import manufacture from '@src/lib/manufacturing/registry'
import projectExplorer from '@src/lib/projectExplorer/registry'
import apiAccount from '@src/lib/apiAccount/registry'
import workspaces, { presets } from '@src/lib/workspaces/registry'
import {
  workspaceAreasFacet,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import { companionsFacet } from '@src/lib/workspaces/registry/companions'
import {
  matchesWorkspace,
  resolveWorkspace,
} from '@src/lib/workspaces/matching'
import {
  type Arrangement,
  collapseOthers,
  createArrangement,
  type Layout,
  leaves,
  revealDefaultArea,
  updateLayout,
  validLayout,
  type Workspace,
} from '@src/lib/workspaces/layout'
import { insertArea } from '@src/lib/workspaces/layoutEdits'
import { projectClientCommandsService } from '@src/lib/clientCommands/registry/contract'
import {
  area,
  homeModelColumn,
  homePreview,
  libraryView,
  modeling,
  newProjectHome,
  recentChats,
} from '@src/lib/workspaces/presets'

async function setup(registry: Registry) {
  const features = slot([projectExplorer])
  await registry.configure([workspaces, features])
  const tabs = registry.required(workspaceTabsService)
  const projects = createProjectSessionService({
    readFile: vi.fn(),
    writeFile: vi.fn(),
  })
  const opening = projects.openProject({
    contents: { name: 'Example', path: '/example', children: [] },
    metadata: { title: 'Example', readWriteAccess: true },
  })
  tabs.visitProject(
    { scope: 'project', project: { kind: 'local', path: '/example' } },
    opening,
    projects.retain
  )
  projects.suspend()
  const id = tabs.activeId.value
  if (!id) throw new Error('Expected a project Tab')
  const layout = area('tree', 'project', 'files')
  const draft = tabs.arrangement(id, 'project', () =>
    createArrangement({
      id: 'project',
      label: 'Project',
      defaultScope: 'project',
      defaultVersion: 1,
      layout,
    })
  )
  return { tabs, features, opening, id, draft, layout, projects }
}

it('requires a matching Modeling Area even for KCL links', () => {
  const project = { kind: 'local', path: '/example' } as const
  const tab = {
    scope: 'project',
    project,
    file: 'parts/hinge.KCL',
  } as const
  expect(resolveWorkspace(presets, { tab })?.id).toBe('code')
  expect(resolveWorkspace(presets, { tab, languageId: 'kcl' })?.id).toBe('code')
  expect(resolveWorkspace(presets, { tab, available: [] })?.id).toBe('code')
})

it('keeps custom file rules ahead of Design and Design ahead of a generic layout', () => {
  const context = {
    tab: {
      scope: 'project',
      project: { kind: 'cloud', id: 'example' },
      file: 'part.fixture',
    },
    available: [{ id: 'kcl.modeling' }],
  } as const
  const generic: Workspace = {
    id: 'generic',
    label: 'Generic',
    defaultScope: 'project',
    defaultVersion: 1,
    layout: area('code', 'file'),
  }
  const custom: Workspace = {
    ...generic,
    id: 'user.file.review',
    fileRules: [{ kind: 'extension', extension: '.fixture' }],
  }
  const choices = [{ workspace: generic }, ...presets]
  expect(resolveWorkspace(choices, context)?.id).toBe('modeling')
  expect(
    resolveWorkspace([...choices, { workspace: custom, priority: 2 }], context)
  ).toBe(custom)
})

it('defaults to three open Design columns and a collapsed Libraries column', () => {
  const project = { kind: 'cloud' as const, id: 'example' }
  const file = 'main.kcl'
  for (const tab of [
    { scope: 'global' },
    { scope: 'project', project },
    { scope: 'project', project, file },
  ] as const) {
    const context = {
      tab,
      available: 'file' in tab ? [{ id: 'kcl.modeling' }] : [],
    }
    const choices = presets.filter((item) => matchesWorkspace(item, context))
    const labels = choices.map(({ workspace }) => workspace.label)
    expect(labels.filter((name) => name === 'Design')).toHaveLength(1)
    expect(labels).not.toContain('Modeling')
    const selected = resolveWorkspace(
      choices,
      context,
      tab.scope === 'global' ? 'design' : undefined
    )
    expect(selected?.label).toBe('Design')
    if (!selected) throw new Error('Missing Design workspace')
    expect(validLayout(selected.layout)).toBe(true)
    if (selected.layout.kind !== 'split')
      throw new Error('Missing Design columns')
    const columns = selected.layout.children
    const [libraries, toolbar, scene, chat] = columns
    expect(columns).toHaveLength(4)
    expect(libraries).toEqual(
      area('home.libraries', 'global', 'home.libraries', true)
    )
    expect(selected.layout.direction).toBe('horizontal')
    expect(toolbar).toMatchObject({
      kind: 'split',
      direction: 'vertical',
      children:
        'file' in tab
          ? [
              area('feature-tree', 'file', 'kcl.feature-tree'),
              area('named-views', 'file', 'kcl.named-views', true),
              area('code', 'file', 'editors.code', true),
              area('files', 'project'),
              area('debug', 'file', 'kcl.debug', true),
            ]
          : [
              area('feature-tree', 'file', 'kcl.feature-tree'),
              area('named-views', 'file', 'kcl.named-views', true),
              area('code', 'file', 'editors.code', true),
              area('files', 'project'),
            ],
    })
    expect(scene).toEqual(
      'file' in tab
        ? area('modeling-scene', 'file', 'kcl.modeling')
        : area('viewer', 'file', 'viewer')
    )
    expect(leaves(chat)).toEqual(
      tab.scope === 'global'
        ? [recentChats, area('ttc', 'global', 'home.composer')]
        : [recentChats, area('ttc', 'project')]
    )
  }
})

it('resets each Design arrangement without replacing custom panes on load', () => {
  for (const { workspace } of presets.filter(
    (item) => item.workspace.label === 'Design'
  )) {
    let saved: string | null = null
    const open = () =>
      createArrangement(workspace, undefined, {
        getItem: () => saved,
        setItem: (_, value) => {
          saved = value
        },
      })
    const custom = area('custom', 'global', 'home.libraries')
    open().set(custom)
    const tab = open()
    expect(tab.get()).toEqual(custom)
    tab.reset(workspace)
    expect(open().get()).toEqual(workspace.layout)
    const ids = leaves(tab.get()).map((item) => item.areaId)
    expect(ids).toContain('kcl.feature-tree')
    expect(ids.filter((id) => id === 'editors.code')).toHaveLength(1)
    tab.undo()
    expect(tab.get()).toEqual(custom)
  }
})

it('adds Libraries once to saved Modeling layouts and respects subsequent edits', () => {
  const workspace = presets.find(
    (item) => item.workspace.id === 'modeling'
  )?.workspace
  if (!workspace) throw new Error('Missing KCL workspace')
  const editor = { ...modeling, sizes: [12, 60, 28] }
  let raw = JSON.stringify({
    version: 4,
    statusBar: workspace.statusBar,
    workspace: 'modeling',
    defaultVersion: 1,
    root: {
      kind: 'split',
      id: 'project-and-drawer',
      direction: 'horizontal',
      sizes: [86, 14],
      children: [
        editor,
        area('project-drawer', 'global', 'zookeeper.projectDrawer'),
      ],
    },
  })
  const storage = {
    getItem: () => raw,
    setItem: (_key: string, value: string) => {
      raw = value
    },
  }
  const open = () => createArrangement(workspace, undefined, storage)
  const first = open()
  expect(first.get()).toMatchObject({
    children: [
      {
        direction: 'vertical',
        children: [area('home.libraries', 'global'), area('files', 'project')],
      },
      { sizes: [12, 60, 28] },
    ],
  })
  expect(leaves(first.get()).map((item) => item.areaId)).toEqual([
    'home.libraries',
    'files',
    'kcl.feature-tree',
    'kcl.named-views',
    'editors.code',
    'kcl.debug',
    'kcl.modeling',
    'zookeeper.recent',
    'ttc',
  ])
  first.set(first.get())
  const reopened = open()
  expect(reopened.get()).toEqual(first.get())
  reopened.set(editor)
  expect(open().get()).toEqual(editor)
})

it('moves Files from a saved Project layout below Libraries and preserves its collapse state', () => {
  const workspace = presets.find(
    ({ workspace }) => workspace.id === 'project'
  )!.workspace
  const files = area('files', 'project', 'files', true)
  const chat = area('ttc', 'project')
  const root: Layout = {
    kind: 'split',
    id: 'project-content',
    direction: 'horizontal',
    sizes: [24, 76],
    children: [files, chat],
  }
  const arrangement = createArrangement(workspace, undefined, {
    getItem: () =>
      JSON.stringify({
        version: 4,
        workspace: workspace.id,
        defaultVersion: 1,
        root,
        statusBar: { start: [], end: [], hidden: [] },
      }),
    setItem: vi.fn(),
  })
  expect(arrangement.get()).toMatchObject({
    children: [
      {
        direction: 'vertical',
        children: [area('home.libraries', 'global'), files],
      },
      { children: [chat] },
    ],
  })
})

it('offers one Interface workspace alongside Design on Home, projects and files', () => {
  const project = { kind: 'cloud' as const, id: 'example' }
  for (const tab of [
    { scope: 'global' },
    { scope: 'project', project },
    { scope: 'project', project, file: 'main.kcl' },
    { scope: 'project', project, file: 'notes.md' },
  ] as const) {
    const choices = presets.filter((item) => matchesWorkspace(item, { tab }))
    const interfaces = choices.filter(
      ({ workspace }) => workspace.label === 'Interface'
    )
    expect(interfaces).toHaveLength(1)
    const [tools] = interfaces
    expect(resolveWorkspace(choices, { tab })?.label).toBe(
      tab.scope === 'global' ? 'Home' : 'Design'
    )
    expect(validLayout(tools.workspace.layout)).toBe(true)
    expect(leaves(tools.workspace.layout)).toEqual([
      area('api.playground', 'global'),
      area('api.tokens', 'global'),
      area('api.usage', 'global'),
    ])
  }
})

it.each(['api', 'interface-project'])(
  'upgrades the old %s sidebar and keeps saved split weights and status',
  (id) => {
    const workspace = presets.find((p) => p.workspace.id === id)!.workspace
    const root: Layout = {
      kind: 'split',
      id: 'api',
      direction: 'horizontal',
      sizes: [39, 61],
      children: [
        {
          kind: 'split',
          id: 'api-setup',
          direction: 'vertical',
          sizes: [45, 32, 23],
          children: [
            area('api.recipes', 'global'),
            area('api.tokens', 'global'),
            area('api.integrations', 'global', 'api.integrations', true),
          ],
        },
        {
          kind: 'split',
          id: 'api-activity',
          direction: 'vertical',
          sizes: [66, 34],
          children: [
            area('api.playground', 'global'),
            area('api.usage', 'global'),
          ],
        },
      ],
    }
    const storage = {
      getItem: () =>
        JSON.stringify({
          version: 4,
          workspace: id,
          defaultVersion: 1,
          root,
          statusBar: workspace.statusBar,
        }),
      setItem: vi.fn(),
    }
    const arrangement = createArrangement(
      workspace,
      undefined,
      storage,
      leaves(workspace.layout).map((item) => ({
        id: item.areaId,
        scope: item.scope,
      }))
    )
    expect(arrangement.get()).toEqual({ ...workspace.layout, sizes: [61, 39] })
    expect(arrangement.statusBar.value).toEqual(workspace.statusBar)
    arrangement.reset(workspace)
    expect(storage.setItem).toHaveBeenCalledOnce()
    expect(arrangement.problem.value).toBeUndefined()
  }
)

it('moves the v2 Interface preset to the map and leaves customized panes intact', () => {
  const workspace = presets.find((p) => p.workspace.id === 'api')!.workspace
  const root: Layout = {
    kind: 'split',
    id: 'api',
    direction: 'horizontal',
    sizes: [34, 66],
    children: [
      {
        kind: 'split',
        id: 'api-setup',
        direction: 'vertical',
        sizes: [58, 42],
        children: [
          area('api.integrations', 'global'),
          area('api.tokens', 'global'),
        ],
      },
      {
        kind: 'split',
        id: 'api-activity',
        direction: 'vertical',
        sizes: [72, 28],
        children: [
          area('api.playground', 'global'),
          area('api.usage', 'global'),
        ],
      },
    ],
  }
  const restore = (saved: Layout) =>
    createArrangement(workspace, undefined, {
      getItem: () =>
        JSON.stringify({
          version: 3,
          workspace: workspace.id,
          defaultVersion: 2,
          root: saved,
        }),
      setItem: vi.fn(),
    })
  expect(restore(root).get()).toEqual(workspace.layout)
  const custom = updateLayout(root, 'api.usage', () =>
    area('my-chart', 'global', 'api.analytics')
  )
  const arrangement = restore(custom)
  expect(arrangement.get()).toEqual(custom)
  arrangement.reset(workspace)
  expect(arrangement.get()).toEqual(workspace.layout)
  expect(arrangement.problem.value).toBeUndefined()
})

it('preserves custom API reference placements and replaces a standalone Recipes placement on reset', () => {
  const saved = area('only', 'global', 'api.recipes')
  const workspace = {
    id: 'user.global.example',
    label: 'My tools',
    defaultScope: 'global',
    defaultVersion: 1,
    layout: saved,
  } as const
  const root: Layout = {
    kind: 'split',
    id: 'custom',
    direction: 'horizontal',
    sizes: [12, 33, 55],
    children: [
      saved,
      area('my-tokens', 'global', 'api.tokens', true),
      area('preserved', 'global', 'api.playground'),
    ],
  }
  const arrangement = createArrangement(workspace, undefined, {
    getItem: () =>
      JSON.stringify({
        version: 3,
        workspace: workspace.id,
        defaultVersion: 1,
        root,
      }),
    setItem: vi.fn(),
  })
  expect(arrangement.get()).toEqual({
    ...root,
    children: root.children.slice(1),
    sizes: [33, 55],
  })
  expect(arrangement.canReset(workspace)).toBe(true)
  arrangement.reset(workspace)
  expect(arrangement.get()).toEqual(area('only', 'global', 'api.playground'))
  expect(arrangement.canReset(workspace)).toBe(false)
})

it('keeps a Tab and its draft when the provider of a placed Area is replaced', async ({
  onTestFinished,
}) => {
  const registry = new Registry()
  onTestFinished(() => registry.dispose())
  const { tabs, features, opening, id, draft, layout } = await setup(registry)
  const areas = registry.observe(workspaceAreasFacet)
  const companions = registry.observe(companionsFacet)
  draft.begin()
  expect(areas.value.map((a) => a.id)).toEqual(['files'])
  expect(companions.value.map((c) => c.id)).toEqual(['files.project'])
  await registry.replace(features, [apiAccount])
  expect(areas.value.map((a) => a.id)).toEqual([
    'interface',
    'api.tokens',
    'api.usage',
    'api.integrations',
    'api.analytics',
    'api.playground',
  ])
  expect(companions.value).toEqual([])
  await registry.replace(features, [projectExplorer])
  const retained = registry.required(workspaceTabsService)
  expect(retained).toBe(tabs)
  expect(retained.activeId.value).toBe(id)
  expect(opening.signal.aborted).toBe(false)
  expect(
    retained.arrangement(id, 'project', () => {
      throw new Error('Lost draft')
    })
  ).toBe(draft)
  expect(draft.arranging.value).toBe(true)
  expect(draft.get()).toEqual(layout)
  expect(areas.value.map((a) => a.id)).toEqual(['files'])
  expect(companions.value.map((c) => c.id)).toEqual(['files.project'])
  await registry.configure([])
  expect(opening.signal.aborted).toBe(true)
})

function connect(registry: Registry, opening: OpenProjectSession) {
  const transport = registry.required(projectClientCommandsService).connect({
    opening,
    activeGroup: () => undefined,
    isCurrent: () => true,
    getApiToken: () => '',
    confirm: () => false,
  })
  const send = vi.fn()
  const socket = { readyState: WebSocket.OPEN, send } as unknown as WebSocket
  transport.advertise(socket)
  return async (command = 'inspect', args: Record<string, string> = {}) => {
    const reply = Promise.withResolvers<string>()
    send.mockImplementationOnce(reply.resolve)
    transport.handleRequest(socket, {
      client_command_request: {
        command_id: 'workspaces.' + command,
        catalog_revision: 1,
        request_id: crypto.randomUUID(),
        arguments: args,
      },
    })
    return JSON.parse(await reply.promise)
  }
}

it('lets Zookeeper reopen Manufacturing in a Home preview', async ({
  onTestFinished,
}) => {
  const registry = new Registry()
  onTestFinished(() => registry.dispose())
  const { tabs, features, opening, projects } = await setup(registry)
  await registry.replace(features, [manufacture])
  tabs.visitProject(
    {
      scope: 'project',
      project: { kind: 'local', path: '/example' },
      file: 'main.kcl',
    },
    opening,
    projects.retain,
    homePreview.id
  )
  const preview = createArrangement(homePreview)
  const areaId = 'manufacturing'
  preview.set(
    updateLayout(preview.get(), areaId, () =>
      area(areaId, 'global', areaId, true)
    )
  )
  const tabId = tabs.activeId.peek()
  if (!tabId) throw new Error('Expected Home preview tab')
  tabs.connectSelection(() => ({
    tabId,
    workspace: homePreview,
    arrangement: preview,
    options: [homePreview],
    select: vi.fn(),
  }))
  const request = connect(registry, opening)
  const { result } = await request()
  expect(result.areas).toContainEqual(
    expect.objectContaining({ areaId, scope: 'global' })
  )
  expect(
    (await request('open', { token: result.token, area_id: areaId })).result
  ).toMatchObject({ area_id: areaId })
  const placed = leaves(preview.get())
  expect(placed).toEqual(expect.arrayContaining(leaves(homePreview.layout)))
  expect(placed).toContainEqual(
    expect.objectContaining({ areaId, collapsed: false })
  )
  await registry.replace(features, [projectExplorer])
  expect((await request()).result.areas).not.toContainEqual(
    expect.objectContaining({ areaId })
  )
})

it('lets a connected conversation inspect current Area providers only while its project is selected', async ({
  onTestFinished,
}) => {
  const registry = new Registry()
  onTestFinished(() => registry.dispose())
  const { tabs, features, opening, draft, id } = await setup(registry)
  tabs.connectSelection(() => ({
    tabId: id,
    workspace: draft.definition,
    arrangement: draft,
    options: [draft.definition],
    select: vi.fn(),
  }))
  const inspect = connect(registry, opening)
  expect((await inspect()).result.areas).toContainEqual(
    expect.objectContaining({ areaId: 'files' })
  )
  await registry.replace(features, [apiAccount])
  const next = (await inspect()).result.areas
  expect(next).toContainEqual(expect.objectContaining({ areaId: 'api.tokens' }))
  expect(next).not.toContainEqual(expect.objectContaining({ areaId: 'files' }))
  tabs.visitHome('/home')
  expect((await inspect()).status).toBe('rejected')
})

it('opens the dashboard by default', () => {
  const context = { tab: { scope: 'global' as const } }
  const current = resolveWorkspace(presets, context)
  expect(current?.label).toBe('Home')
  expect(current?.id).toBe('home.dashboard')
  if (!current) throw new Error('Missing Home preset')
  expect(validLayout(current.layout)).toBe(true)
  expect(current.layout).toMatchObject({
    direction: 'vertical',
    sizes: [65.044, 34.956],
    children: [
      { direction: 'horizontal', sizes: [18.918, 81.082] },
      { direction: 'horizontal', sizes: [36.366, 33.155, 30.479] },
    ],
  })
  expect(leaves(current.layout).map((item) => item.areaId)).toEqual([
    'zookeeper.recent',
    'home.composer',
    'cad',
    'manufacturing',
    'interface',
  ])
})

it('keeps the dashboard tools below both stages of a Home project', () => {
  for (const preview of [newProjectHome, homePreview]) {
    const layout = preview.layout
    expect(validLayout(layout)).toBe(true)
    if (layout.kind !== 'split') throw new Error('Missing dashboard split')
    expect(layout.direction).toBe('vertical')
    expect(leaves(layout.children[0]).map((a) => a.areaId)).toEqual(
      preview === homePreview
        ? [
            'zookeeper.recent',
            'ttc',
            'kcl.modeling',
            'kcl.feature-tree',
            'kcl.named-views',
            'editors.code',
          ]
        : ['zookeeper.recent', 'ttc']
    )
    if (preview === homePreview) {
      expect(layout.children[0]).toMatchObject({
        children: [
          { areaId: 'zookeeper.recent' },
          { areaId: 'ttc' },
          {
            direction: 'horizontal',
            children: [
              { areaId: 'kcl.modeling', collapsed: false },
              {
                direction: 'vertical',
                children: [
                  { areaId: 'kcl.feature-tree', collapsed: true },
                  { areaId: 'kcl.named-views', collapsed: true },
                  { areaId: 'editors.code', collapsed: true },
                ],
              },
            ],
          },
        ],
      })
    }
    expect(leaves(layout.children[1]).map((a) => a.areaId)).toEqual([
      'cad',
      'manufacturing',
      'interface',
    ])
  }
})

it('adds the collapsed model tools together without duplicating an existing Code pane', () => {
  const initial = insertArea(
    newProjectHome.layout,
    'ttc',
    area('custom-code', 'file', 'editors.code'),
    'right'
  )
  const layout = insertArea(
    initial,
    'ttc',
    homeModelColumn(
      area('generated-model', 'file', 'kcl.modeling'),
      (item) => !leaves(initial).some((placed) => placed.areaId === item.areaId)
    ),
    'right'
  )
  expect(validLayout(layout)).toBe(true)
  expect(leaves(layout).slice(1, 6)).toMatchObject([
    { areaId: 'ttc', collapsed: false },
    { areaId: 'kcl.modeling', collapsed: false },
    { areaId: 'kcl.feature-tree', collapsed: true },
    { areaId: 'kcl.named-views', collapsed: true },
    { id: 'custom-code', areaId: 'editors.code', collapsed: false },
  ])
})

function selectPreview(workspace: Workspace, arrangement: Arrangement) {
  const tabs = createWorkspaceTabs()
  tabs.activeId.value = 'preview'
  const disconnect = tabs.connectSelection(() => ({
    tabId: 'preview',
    workspace,
    arrangement,
    options: [workspace],
    select: vi.fn(),
  }))
  return { tabs, disconnect }
}

it('focuses the conversation and preview as one saved edit with Undo and Redo', () => {
  let value: string | null = null
  const storage = {
    getItem: () => value,
    setItem: (_: string, next: string) => {
      value = next
    },
  }
  const open = () => createArrangement(homePreview, undefined, storage)
  const arrangement = open()
  const custom = updateLayout(arrangement.get(), 'cad', () =>
    area('custom', 'file', 'code')
  )
  arrangement.set(custom)
  const { tabs, disconnect } = selectPreview(homePreview, arrangement)
  tabs.focusConversation()
  const focused = arrangement.get()
  expect(
    leaves(focused)
      .filter((a) => !a.collapsed)
      .map((a) => a.id)
  ).toEqual(['ttc', 'modeling-scene'])
  expect(open().get()).toEqual(focused)
  tabs.focusConversation()
  disconnect()
  arrangement.undo()
  expect(open().get()).toEqual(custom)
  arrangement.redo()
  expect(open().get()).toEqual(focused)
  arrangement.revealPlacement('custom')
  expect(open().get()).toEqual(
    updateLayout(focused, 'custom', () => area('custom', 'file', 'code'))
  )
})

it('carries Chats through a Home send in the same undo step as folding the tools', () => {
  const arrangement = createArrangement(newProjectHome, undefined, {
    getItem: () => null,
    setItem: vi.fn(),
  })
  const original = arrangement.get()
  const { tabs, disconnect } = selectPreview(newProjectHome, arrangement)
  tabs.focusConversation(area('moved-chats', 'global', recentChats.areaId))
  disconnect()
  expect(
    leaves(arrangement.get())
      .filter((item) => !item.collapsed)
      .map((item) => item.areaId)
  ).toEqual([recentChats.areaId, 'ttc'])
  arrangement.undo()
  expect(arrangement.get()).toEqual(original)
  expect(arrangement.canUndo()).toBe(false)
})

it('respects manual folds and customized layouts when following an Area', () => {
  let value: string | null = null
  const open = () =>
    createArrangement(homePreview, undefined, {
      getItem: () => value,
      setItem: (_, next) => {
        value = next
      },
    })
  const arrangement = open()
  collapseOthers(arrangement, (item) => item.areaId === 'ttc')
  const folded = arrangement.get()
  const visible = revealDefaultArea(arrangement, recentChats.areaId)
  expect(
    leaves(visible).find((item) => item.id === recentChats.id)?.collapsed
  ).toBe(false)
  arrangement.set(visible)
  arrangement.set(folded)
  const restored = open()
  expect(revealDefaultArea(restored, recentChats.areaId)).toBe(restored.get())

  value = null
  const custom = open()
  custom.set(
    updateLayout(custom.get(), 'cad', () => area('custom', 'global', 'docs'))
  )
  expect(revealDefaultArea(custom, recentChats.areaId)).toBe(custom.get())
  custom.set(area('ttc', 'project'))
  expect(revealDefaultArea(custom, recentChats.areaId)).toBe(custom.get())
})

it('leaves the workspace alone without a visible target or during Arrange', () => {
  const arrangement = createArrangement(homePreview)
  const original = arrangement.get()
  collapseOthers(arrangement, () => false)
  expect(arrangement.get()).toBe(original)
  arrangement.begin()
  collapseOthers(arrangement, (item) => item.id === 'ttc')
  expect(arrangement.get()).toBe(original)
})

it('falls back to the current dashboard for retired Home links', () => {
  const context = { tab: { scope: 'global' as const } }
  expect(presets.some(({ workspace }) => workspace.id === 'home')).toBe(false)
  expect(resolveWorkspace(presets, context, 'home')?.id).toBe('home.dashboard')
})

it('upgrades only the stock Libraries layout to the Welcome and Libraries split', () => {
  const restore = (root: Layout) =>
    createArrangement(libraryView, undefined, {
      getItem: () =>
        JSON.stringify({
          version: 3,
          workspace: libraryView.id,
          defaultVersion: 1,
          root,
        }),
      setItem: vi.fn(),
    })
  const libraries = area('home.libraries', 'global')
  const welcome = area('home.welcome', 'global')
  const arrangement = restore(libraries)
  expect(arrangement.get()).toMatchObject({
    direction: 'horizontal',
    sizes: [26, 74],
    children: [welcome, libraries],
  })
  const custom = restore(welcome)
  expect(custom.get()).toEqual(welcome)
  custom.reset(libraryView)
  expect(custom.get()).toEqual(arrangement.get())
})
