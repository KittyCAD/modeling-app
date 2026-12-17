import '@src/lib/projectSession/next/testFeature'
import { Registry, slot } from 'plankton'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { expect, it, vi } from 'vitest'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import analysis from '@src/lib/analysis/registry'
import manufacturing from '@src/lib/manufacturing/registry'
import projectExplorer from '@src/lib/projectExplorer/registry'
import apiAccount from '@src/lib/apiAccount/registry'
import workspaces, { presets } from '@src/lib/workspaces/registry'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import {
  matchesWorkspace,
  resolveWorkspace,
} from '@src/lib/workspaces/matching'
import {
  type Layout,
  createArrangement,
  leaves,
  updateLayout,
  validLayout,
} from '@src/lib/workspaces/layout'
import { projectClientCommandsService } from '@src/lib/zookeeper/registry/contract'
import { area, modeling } from '@src/lib/workspaces/presets'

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

it('stacks Project Files below Libraries throughout Design and keeps the modeling tools separate', () => {
  const project = { kind: 'cloud' as const, id: 'example' }
  const file = { project, path: 'main.kcl' }
  for (const tab of [
    { scope: 'global' },
    { scope: 'project', project },
    { scope: 'file', file },
  ] as const) {
    const choices = presets.filter((item) => matchesWorkspace(item, { tab }))
    const labels = choices.map(({ workspace }) => workspace.label)
    expect(labels.filter((name) => name === 'Design')).toHaveLength(1)
    expect(labels).not.toContain('Home')
    expect(labels).not.toContain('Modeling')
    const selected = resolveWorkspace(choices, { tab })
    expect(selected?.label).toBe('Design')
    if (!selected) throw new Error('Missing Design workspace')
    expect(validLayout(selected.layout, tab.scope)).toBe(true)
    if (selected.layout.kind !== 'split')
      throw new Error('Missing Design columns')
    const [browser, ...columns] = selected.layout.children
    expect(browser).toMatchObject({
      kind: 'split',
      direction: 'vertical',
      children: [
        area('home.libraries', 'global'),
        tab.scope === 'global'
          ? area('files', 'global', 'factory.files')
          : area('files', 'project'),
      ],
    })
    const rest = columns.flatMap(leaves)
    expect(rest.some((item) => item.id === 'files')).toBe(false)
    if (tab.scope === 'global') {
      expect(rest.some((item) => item.areaId === 'analysis')).toBe(false)
      continue
    }
    expect(
      selected.layout.kind === 'split' && selected.layout.children.at(-1)
    ).toMatchObject({
      kind: 'split',
      direction: 'vertical',
      children: [
        area('analysis', 'project'),
        area('factory.make', 'project'),
        area('ttc', 'project'),
      ],
    })
    expect(
      rest.filter(
        (item) => item.areaId !== 'analysis' && item.areaId !== 'factory.make'
      )
    ).toEqual(
      tab.scope === 'file'
        ? [
            area('feature-tree', 'file', 'kcl.feature-tree'),
            area('named-views', 'file', 'kcl.named-views', true),
            area('code', 'file', 'editors.code', true),
            area('debug', 'file', 'kcl.debug', true),
            area('modeling-scene', 'file', 'kcl.modeling'),
            area('ttc', 'project'),
          ]
        : [area('viewer', 'global', 'factory.viewer'), area('ttc', 'project')]
    )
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
    root: editor,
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
      { sizes: editor.sizes },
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
    'analysis',
    'factory.make',
    'ttc',
  ])
  first.set(first.get())
  const reopened = open()
  expect(reopened.get()).toEqual(first.get())
  reopened.set(editor)
  expect(open().get()).toEqual(editor)
})

it('upgrades a saved Design sidebar once and preserves custom sizes and later removals', () => {
  const workspace = presets.find(
    (item) => item.workspace.id === 'project'
  )?.workspace
  if (!workspace || workspace.layout.kind !== 'split')
    throw new Error('Missing Design workspace')
  const root = {
    ...workspace.layout,
    sizes: [15, 20, 35, 30],
    children: [
      area('home.libraries', 'global'),
      area('files', 'project'),
      area('viewer', 'global', 'factory.viewer'),
      area('ttc', 'project'),
    ],
  }
  const open = (layout: Layout, defaultVersion = 2) =>
    createArrangement(workspace, undefined, {
      getItem: () =>
        JSON.stringify({
          version: 4,
          workspace: workspace.id,
          defaultVersion,
          root: layout,
          statusBar: workspace.statusBar,
        }),
      setItem: vi.fn(),
    }).get()
  const upgraded = open(root)
  expect(upgraded).toEqual({ ...workspace.layout, sizes: [15, 55, 30] })
  expect(open(upgraded)).toEqual(upgraded)
  expect(open(root, 3)).toMatchObject({
    children: [
      workspace.layout.children[0],
      root.children[2],
      root.children[3],
    ],
  })
  expect(open(root, workspace.defaultVersion)).toEqual(root)
  const tools = {
    kind: 'split',
    direction: 'vertical',
    id: 'custom',
    sizes: [60, 40],
    children: [
      area('placed', 'project', 'analysis'),
      area('chat', 'project', 'ttc'),
    ],
  } as const
  const sidebar = open(tools, 3)
  expect(leaves(sidebar).map((item) => item.areaId)).toEqual([
    'analysis',
    'factory.make',
    'ttc',
  ])
  expect(open(sidebar, 3)).toEqual(sidebar)
  expect(open(tools, 4)).toEqual(tools)
})

it('moves the saved default Files placement once, preserving custom placements and collapse state', () => {
  const workspace = presets.find(
    (item) => item.workspace.id === 'modeling'
  )?.workspace
  if (!workspace || workspace.layout.kind !== 'split')
    throw new Error('Missing KCL workspace')
  const [toolbar, scene] = modeling.children
  if (toolbar.kind !== 'split') throw new Error('Missing modeling tools')
  const files = area('files', 'project', 'files', true)
  const oldToolbar = {
    ...toolbar,
    children: toolbar.children.map((child) =>
      child.id === 'files' ? files : child
    ),
    sizes: [10, 20, 30, 40, 50, 60, 70],
  }
  const old = {
    ...workspace.layout,
    children: [
      area('home.libraries', 'global'),
      oldToolbar,
      scene,
      workspace.layout.children[3],
    ],
  }
  const open = (root: Layout, defaultVersion = 4) =>
    createArrangement(workspace, undefined, {
      getItem: () =>
        JSON.stringify({
          version: 4,
          workspace: workspace.id,
          defaultVersion,
          root,
          statusBar: workspace.statusBar,
        }),
      setItem: vi.fn(),
    }).get()
  const changed = open(old)
  expect(changed).toMatchObject({
    sizes: old.sizes,
    children: [
      {
        direction: 'vertical',
        children: [area('home.libraries', 'global'), files],
      },
      { sizes: [10, 70, 20, 60] },
      scene,
      old.children[3],
    ],
  })
  expect(open(changed)).toEqual(changed)
  const nested = {
    ...old,
    sizes: [14, 86],
    children: [
      old.children[0],
      { ...modeling, children: old.children.slice(1) },
    ],
  }
  expect(open(nested, 5)).toMatchObject({
    sizes: nested.sizes,
    children: [
      { children: [old.children[0], files] },
      {
        sizes: modeling.sizes,
        children: [{ sizes: [10, 70, 20, 60] }, scene, old.children[3]],
      },
    ],
  })
  const stacked = {
    ...workspace.layout,
    children: [
      workspace.layout.children[0],
      {
        ...oldToolbar,
        sizes: [10, 20, 40, 50, 60, 70],
        children: oldToolbar.children.filter((item) => item.id !== 'files'),
      },
      scene,
      old.children[3],
    ],
  }
  expect(open(stacked, 6)).toMatchObject({
    children: [
      stacked.children[0],
      { sizes: [10, 70, 20, 60] },
      scene,
      old.children[3],
    ],
  })
  // A v7 user can have added Variables and Logs back to the toolbar.
  const withCodeOpen = updateLayout(stacked, 'code', () =>
    area('code', 'file', 'editors.code')
  )
  const reordered = open(withCodeOpen, 7)
  expect(reordered).toMatchObject({
    children: [
      stacked.children[0],
      { sizes: [10, 70, 20, 40, 50, 60] },
      scene,
      old.children[3],
    ],
  })
  expect(leaves(reordered).slice(3, 5)).toEqual([
    area('named-views', 'file', 'kcl.named-views', true),
    area('code', 'file', 'editors.code'),
  ])
  const expanded = area('variables', 'file', 'kcl.variables')
  const customized = updateLayout(stacked, 'variables', () => expanded)
  expect(leaves(open(customized, 6))).toContainEqual(expanded)
  expect(open(stacked, workspace.defaultVersion)).toEqual(stacked)
  const custom = {
    ...old,
    children: [old.children[0], scene, oldToolbar, old.children[3]],
  }
  expect(open(custom)).toEqual(custom)
})

it('pairs recipes and playground with tokens, setup and usage', () => {
  const api = presets.find(({ workspace }) => workspace.id === 'api')?.workspace
  if (!api) throw new Error('Missing Interface workspace')
  expect(leaves(api.layout)).toEqual([
    area('api.recipes', 'global'),
    area('api.tokens', 'global'),
    area('api.integrations', 'global', 'api.integrations', true),
    area('api.playground', 'global'),
    area('api.usage', 'global'),
  ])
  first.set(first.get())
  const reopened = open()
  expect(reopened.get()).toEqual(first.get())
  reopened.set(editor)
  expect(open().get()).toEqual(editor)
})

it('upgrades a saved Design sidebar once and preserves custom sizes and later removals', () => {
  const workspace = presets.find(
    (item) => item.workspace.id === 'project'
  )?.workspace
  if (!workspace || workspace.layout.kind !== 'split')
    throw new Error('Missing Design workspace')
  const root = {
    ...workspace.layout,
    sizes: [15, 20, 35, 30],
    children: [
      area('home.libraries', 'global'),
      area('files', 'project'),
      area('viewer', 'global', 'factory.viewer'),
      area('ttc', 'project'),
    ],
  }
  const open = (layout: Layout, defaultVersion = 2) =>
    createArrangement(workspace, undefined, {
      getItem: () =>
        JSON.stringify({
          version: 4,
          workspace: workspace.id,
          defaultVersion,
          root: layout,
          statusBar: workspace.statusBar,
        }),
      setItem: vi.fn(),
    }).get()
  const upgraded = open(root)
  expect(upgraded).toEqual({
    ...workspace.layout,
    sizes: [15, 55, 23, 30],
    children: [
      workspace.layout.children[0],
      root.children[2],
      workspace.layout.children[3],
      root.children[3],
    ],
  })
  expect(open(upgraded)).toEqual(upgraded)
  expect(open(root, 3)).toMatchObject({
    children: [
      workspace.layout.children[0],
      root.children[2],
      root.children[3],
    ],
  })
  expect(open(root, workspace.defaultVersion)).toEqual(root)
  const tools = {
    kind: 'split',
    direction: 'vertical',
    id: 'custom',
    sizes: [60, 40],
    children: [
      area('placed', 'project', 'analysis'),
      area('chat', 'project', 'ttc'),
    ],
  } as const
  const sidebar = open(tools, 3)
  expect(leaves(sidebar).map((item) => item.areaId)).toEqual([
    'analysis',
    'factory.make',
    'ttc',
  ])
  expect(open(sidebar, 3)).toEqual(sidebar)
  expect(open(tools, 4)).toEqual(tools)
})

it('moves the saved default Files placement once, preserving custom placements and collapse state', () => {
  const workspace = presets.find(
    (item) => item.workspace.id === 'modeling'
  )?.workspace
  if (!workspace || workspace.layout.kind !== 'split')
    throw new Error('Missing KCL workspace')
  const [toolbar, scene] = modeling.children
  if (toolbar.kind !== 'split') throw new Error('Missing modeling tools')
  const files = area('files', 'project', 'files', true)
  const oldToolbar = {
    ...toolbar,
    children: toolbar.children.map((child) =>
      child.id === 'files' ? files : child
    ),
    sizes: [10, 20, 30, 40, 50, 60, 70],
  }
  const analysis = area('placed-analysis', 'project', 'analysis')
  const make = area('factory.make', 'project', 'factory.make', true)
  const chat = area('ttc', 'project')
  const sidebar = {
    kind: 'split',
    id: 'placed',
    direction: 'vertical',
    sizes: [47, 10, 43],
    children: [analysis, make, chat],
  } as const
  const stack = { ...sidebar, sizes: [47, 10], children: [analysis, make] }
  const old = {
    ...workspace.layout,
    sizes: [21, 19, 36, 24],
    children: [area('home.libraries', 'global'), oldToolbar, scene, sidebar],
  }
  const open = (root: Layout, defaultVersion = 4) =>
    createArrangement(workspace, undefined, {
      getItem: () =>
        JSON.stringify({
          version: 4,
          workspace: workspace.id,
          defaultVersion,
          root,
          statusBar: workspace.statusBar,
        }),
      setItem: vi.fn(),
    }).get()
  const changed = open(old)
  expect(changed).toMatchObject({
    sizes: workspace.layout.sizes,
    children: [
      {
        direction: 'vertical',
        children: [area('home.libraries', 'global'), files],
      },
      { sizes: [10, 70, 20, 60] },
      scene,
      stack,
      chat,
    ],
  })
  expect(open(changed)).toEqual(changed)
  const nested = {
    ...old,
    sizes: [14, 86],
    children: [
      old.children[0],
      {
        ...modeling,
        children: [
          oldToolbar,
          scene,
          {
            kind: 'split' as const,
            id: 'right-toolbar',
            direction: 'vertical' as const,
            sizes: [100],
            children: [sidebar],
          },
        ],
      },
    ],
  }
  expect(open(nested, 5)).toMatchObject({
    sizes: nested.sizes,
    children: [
      { children: [old.children[0], files] },
      {
        sizes: [20, 50, 23, 30],
        children: [{ sizes: [10, 70, 20, 60] }, scene, stack, chat],
      },
    ],
  })
  const stacked = {
    ...old,
    children: [
      workspace.layout.children[0],
      {
        ...oldToolbar,
        sizes: [10, 20, 40, 50, 60, 70],
        children: oldToolbar.children.filter((item) => item.id !== 'files'),
      },
      scene,
      old.children[3],
    ],
  }
  expect(open(stacked, 6)).toMatchObject({
    children: [
      stacked.children[0],
      { sizes: [10, 70, 20, 60] },
      scene,
      stack,
      chat,
    ],
  })
  // A v7 user can have added Variables and Logs back to the toolbar.
  const withCodeOpen = updateLayout(stacked, 'code', () =>
    area('code', 'file', 'editors.code')
  )
  const reordered = open(withCodeOpen, 7)
  expect(reordered).toMatchObject({
    children: [
      stacked.children[0],
      { sizes: [10, 70, 20, 40, 50, 60] },
      scene,
      stack,
      chat,
    ],
  })
  expect(leaves(reordered).slice(3, 5)).toEqual([
    area('named-views', 'file', 'kcl.named-views', true),
    area('code', 'file', 'editors.code'),
  ])
  const expanded = area('variables', 'file', 'kcl.variables')
  const customized = updateLayout(stacked, 'variables', () => expanded)
  expect(leaves(open(customized, 6))).toContainEqual(expanded)
  const v8 = {
    ...stacked,
    children: [...workspace.layout.children.slice(0, -2), sidebar],
  }
  expect(open(v8, 8)).toEqual({
    ...workspace.layout,
    children: [...v8.children.slice(0, -1), stack, chat],
  })
  expect(open(stacked, workspace.defaultVersion)).toEqual(stacked)
  const custom = {
    ...old,
    children: [old.children[0], scene, oldToolbar, old.children[3]],
  }
  expect(open(custom)).toEqual({
    ...custom,
    sizes: workspace.layout.sizes,
    children: [old.children[0], scene, oldToolbar, stack, chat],
  })
})

it('offers one Interface workspace alongside Design on Home, projects and files', () => {
  const project = { kind: 'cloud' as const, id: 'example' }
  for (const tab of [
    { scope: 'global' },
    { scope: 'project', project },
    { scope: 'file', file: { project, path: 'main.kcl' } },
    { scope: 'file', file: { project, path: 'notes.md' } },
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
    expect(validLayout(tools.workspace.layout, tab.scope)).toBe(true)
    expect(leaves(tools.workspace.layout)).toEqual([
      area('api.playground', 'global'),
      area('api.tokens', 'global'),
      area('api.usage', 'global'),
    ])
  }
})

it.each(['api', 'interface-project', 'interface-file'])(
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
  arrangement.reset(workspace)
  expect(arrangement.get()).toEqual(area('only', 'global', 'api.playground'))
})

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
  expect(areas.value.map((a) => a.id)).toEqual([
    'api.tokens',
    'api.usage',
    'api.integrations',
    'api.analytics',
    'api.recipes',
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

it('lets Zookeeper open installed project tools from a Home preview without replacing the dashboard', async ({
  onTestFinished,
}) => {
  const registry = new Registry()
  onTestFinished(() => registry.dispose())
  const { tabs, features, opening, projects } = await setup(registry)
  await registry.replace(features, [analysis, manufacturing])
  tabs.visitProject(
    {
      scope: 'file',
      file: { project: { kind: 'local', path: '/example' }, path: 'main.kcl' },
    },
    opening,
    projects.retain,
    homePreview.id
  )
  const preview = createArrangement(homePreview)
  tabs.library.active.value = preview
  tabs.library.management.value = { options: [homePreview], select: vi.fn() }
  const request = connect(registry, opening)
  const tools = ['analysis', 'factory.make']
  for (const id of tools) {
    const { result } = await request()
    expect(result.areas).toContainEqual(
      expect.objectContaining({ areaId: id, scope: 'project' })
    )
    expect(
      (await request('open', { token: result.token, area_id: id })).result
    ).toMatchObject({ area_id: id })
  }
  const placed = leaves(preview.get())
  expect(placed).toEqual(expect.arrayContaining(leaves(homePreview.layout)))
  await registry.replace(features, [projectExplorer])
  const { result } = await request()
  for (const areaId of tools) {
    expect(placed).toContainEqual(
      expect.objectContaining({ areaId, collapsed: false })
    )
    expect(result.areas).not.toContainEqual(expect.objectContaining({ areaId }))
  }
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

it('falls back to the current dashboard for retired Home links', () => {
  const context = { tab: { scope: 'global' as const } }
  expect(presets.some(({ workspace }) => workspace.id === 'home')).toBe(false)
  expect(resolveWorkspace(presets, context, 'home')?.id).toBe('home.dashboard')
})

it('keeps the dedicated library view out of the Home picker', () => {
  expect(presets.map(({ workspace }) => workspace.id)).not.toContain(
    libraryView.id
  )
  expect(validLayout(libraryView.layout, 'global')).toBe(true)
  expect(libraryView.layout).toMatchObject({ areaId: 'home.libraries' })
})
