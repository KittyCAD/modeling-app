import '@src/lib/projectSession/next/testFeature'
import { Registry, slot } from 'plankton'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { expect, it, vi } from 'vitest'
import projectExplorer from '@src/lib/projectExplorer/registry'
import apiAccount from '@src/lib/apiAccount/registry'
import { resolveWorkspace } from '@src/lib/workspaces/matching'
import workspaces, { presets } from '@src/lib/workspaces/registry'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import {
  createArrangement,
  leaves,
  updateLayout,
  validLayout,
} from '@src/lib/workspaces/layout'
import { projectClientCommandsService } from '@src/lib/zookeeper/registry/contract'
import {
  area,
  libraryView,
  homePreview,
  homeTools,
  newProjectHome,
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
  return { tabs, features, opening, id, draft, layout }
}

it('keeps a Tab and its draft when the provider of a placed Area is replaced', async ({
  onTestFinished,
}) => {
  const registry = new Registry()
  onTestFinished(() => registry.dispose())
  const { tabs, features, opening, id, draft, layout } = await setup(registry)
  const { areas, companions } = tabs.library
  draft.begin()
  expect(areas.value.map((a) => a.id)).toEqual(['files'])
  expect(companions.value.map((c) => c.id)).toEqual(['files.project'])
  await registry.replace(features, [apiAccount])
  expect(areas.value.map((a) => a.id)).toEqual(['api.tokens', 'api.usage'])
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

it('lets a connected conversation inspect current Area providers only while its project is selected', async ({
  onTestFinished,
}) => {
  const registry = new Registry()
  onTestFinished(() => registry.dispose())
  const { tabs, features, opening, draft } = await setup(registry)
  tabs.library.active.value = draft
  tabs.library.management.value = {
    options: [draft.definition],
    select: vi.fn(),
  }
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
  async function inspect() {
    const reply = Promise.withResolvers<string>()
    send.mockImplementationOnce(reply.resolve)
    transport.handleRequest(socket, {
      client_command_request: {
        command_id: 'workspaces.inspect',
        catalog_revision: 1,
        request_id: crypto.randomUUID(),
        arguments: {},
      },
    })
    return JSON.parse(await reply.promise)
  }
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
  expect(validLayout(current.layout, 'global')).toBe(true)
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

it('keeps saved dashboard sizes and placement IDs when upgrading preview Areas to live chat', () => {
  const dashboard = resolveWorkspace(presets, { tab: { scope: 'global' } })
  if (!dashboard) throw new Error('Missing Home')
  const root = {
    kind: 'split',
    direction: 'horizontal',
    id: 'saved-chat',
    sizes: [30, 70],
    children: [
      area('left', 'global', 'recent-chats', true),
      area('right', 'global', 'composer'),
    ],
  }
  const saved = createArrangement(dashboard, undefined, {
    getItem: () =>
      JSON.stringify({
        version: 3,
        workspace: dashboard.id,
        defaultVersion: dashboard.defaultVersion,
        root,
      }),
    setItem: vi.fn(),
  })
  expect(saved.get()).toEqual({
    ...root,
    children: [
      area('left', 'global', 'zookeeper.recent', true),
      area('right', 'global', 'home.composer'),
    ],
  })
})

it('keeps the dashboard tools below both stages of a Home project', () => {
  for (const preview of [newProjectHome, homePreview]) {
    const layout = preview.layout
    expect(validLayout(layout, 'file')).toBe(true)
    if (layout.kind !== 'split') throw new Error('Missing dashboard split')
    expect(layout.direction).toBe('vertical')
    expect(leaves(layout.children[0]).map((a) => a.areaId)).toEqual(
      preview === homePreview
        ? ['zookeeper.recent', 'ttc', 'kcl.modeling']
        : ['zookeeper.recent', 'ttc']
    )
    expect(leaves(layout.children[1]).map((a) => a.areaId)).toEqual([
      'cad',
      'manufacturing',
      'interface',
    ])
  }
})

it('keeps temporary Home tabs out of saved layouts and respects an expanded tool', () => {
  const storage = { getItem: () => null, setItem: vi.fn() }
  const arrangement = createArrangement(homePreview, undefined, storage)
  const original = arrangement.get()
  arrangement.collapseTemporarily(homeTools)
  expect(homeTools(arrangement.get()).map((item) => item.collapsed)).toEqual([
    true,
    true,
    true,
  ])
  expect(arrangement.canUndo()).toBe(false)
  expect(storage.setItem).not.toHaveBeenCalled()
  arrangement.set(
    updateLayout(arrangement.get(), 'cad', (item) => ({
      ...item,
      collapsed: false,
    }))
  )
  expect(homeTools(arrangement.get()).map((item) => item.collapsed)).toEqual([
    false,
    true,
    true,
  ])
  const restored = createArrangement(homePreview, undefined, {
    getItem: () => storage.setItem.mock.lastCall?.[1] ?? null,
    setItem: vi.fn(),
  })
  expect(restored.get()).toEqual(original)
  arrangement.undo()
  expect(homeTools(arrangement.get()).every((item) => item.collapsed)).toBe(
    true
  )
  arrangement.collapseTemporarily(undefined)
  expect(arrangement.get()).toEqual(original)
})

it('leaves a replacement Area and a manually collapsed Home tool alone', () => {
  const arrangement = createArrangement(homePreview, undefined, {
    getItem: () => null,
    setItem: vi.fn(),
  })
  const custom = updateLayout(arrangement.get(), 'cad', () =>
    area('cad', 'global', 'docs')
  )
  arrangement.set(
    updateLayout(custom, 'interface', () =>
      area('interface', 'global', 'interface', true)
    )
  )
  const collapsed = () =>
    leaves(arrangement.get())
      .filter((item) => item.collapsed)
      .map((item) => item.areaId)
  const before = collapsed()
  arrangement.collapseTemporarily(homeTools)
  expect(collapsed()).toEqual([
    'zookeeper.recent',
    'manufacturing',
    'interface',
  ])
  arrangement.collapseTemporarily(undefined)
  expect(collapsed()).toEqual(before)
})

it('restores saved Home arrangements and status bars only in Legacy Home', () => {
  const context = { tab: { scope: 'global' as const } }
  const legacy = resolveWorkspace(presets, context, 'home')
  const dashboard = resolveWorkspace(presets, context)
  if (!legacy || !dashboard) throw new Error('Missing Home presets')
  expect(legacy).toMatchObject({
    label: 'Legacy Home',
    id: 'home',
    defaultVersion: 2,
    layout: {
      id: 'home',
      direction: 'horizontal',
      sizes: [26, 74],
      children: [
        area('home.welcome', 'global'),
        area('home.libraries', 'global'),
      ],
    },
  })
  const root = { ...legacy.layout, sizes: [40, 60] }
  const statusBar = { start: [], end: [], hidden: ['settings'] }
  const storage = {
    getItem: (key: string) =>
      key === 'zds.workspace.home'
        ? JSON.stringify({
            version: 4,
            defaultVersion: 2,
            workspace: 'home',
            root,
            statusBar,
          })
        : null,
    setItem: vi.fn(),
  }
  const saved = createArrangement(legacy, undefined, storage)
  expect(saved.get()).toEqual(root)
  expect(saved.statusBar.value).toEqual(statusBar)
  expect(createArrangement(dashboard, undefined, storage).get()).toEqual(
    dashboard.layout
  )
  expect(storage.setItem).not.toHaveBeenCalled()
})

it('keeps the dedicated library view out of the Home picker', () => {
  expect(presets.map(({ workspace }) => workspace.id)).not.toContain(
    libraryView.id
  )
  expect(validLayout(libraryView.layout, 'global')).toBe(true)
  expect(libraryView.layout).toMatchObject({ areaId: 'home.libraries' })
})
