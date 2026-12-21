import { resolveNavigation } from '@src/lib/workspaces/navigation'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { LayoutType, type Layout } from '@src/lib/layout/types'
import {
  createArrangement,
  emptyId,
  updateLayout,
  leaves,
  type Layout as WorkspaceLayout,
  type Workspace,
} from '@src/lib/workspaces/layout'
import type { AreaContribution } from '@src/lib/workspaces/registry/contract'
import { areaChoices, resolveWorkspace } from '@src/lib/workspaces/matching'
import {
  area,
  homeComposer as home,
  modeling,
  recentChats,
} from '@src/lib/workspaces/presets'
import { projectWorkspaceHref } from '@src/lib/workspaces/tabs'
import { projectRouteFile } from '@src/lib/projectSession/next/routeEditor'
import { vi } from 'vitest'

vi.mock('@src/lib/fs-zds', async () => ({
  default: (await import('node:path')).posix,
}))
const workspace: Workspace = {
  id: 'code',
  label: 'Code',
  defaultScope: 'file',
  defaultVersion: 1,
  layout: {
    kind: 'split',
    id: 'root',
    direction: 'horizontal',
    sizes: [25, 75],
    children: [
      {
        kind: 'split',
        id: 'tools',
        direction: 'vertical',
        sizes: [100],
        children: [
          {
            kind: 'area',
            id: 'files',
            areaId: 'files',
            scope: 'project',
            collapsed: false,
          },
        ],
      },
      {
        kind: 'area',
        id: 'editor',
        areaId: 'editors.code',
        scope: 'file',
        collapsed: false,
      },
    ],
  },
}
const legacy: Layout = {
  type: LayoutType.Splits,
  id: 'root',
  label: 'Editor',
  orientation: 'inline',
  sizes: [25, 75],
  children: [
    {
      type: LayoutType.Panes,
      id: 'tools',
      side: 'inline-start',
      label: 'Tools',
      splitOrientation: 'block',
      sizes: [100],
      activeIndices: [0],
      controlBar: { type: 'standard', actions: [] },
      children: [
        {
          type: LayoutType.Simple,
          id: 'files',
          areaType: 'files',
          icon: 'folder',
          label: 'Files',
        },
      ],
    },
    {
      type: LayoutType.Simple,
      id: 'editor',
      areaType: 'codeEditor',
      label: 'Code',
    },
  ],
}
function memory(initial: string | null = null) {
  let value = initial
  return {
    getItem: () => value,
    setItem: (_key: string, raw: string) => {
      value = raw
    },
  }
}
describe('Workspace arrangements', () => {
  it('removes retired file panes without losing other pane weights or a temporarily missing plugin', () => {
    const other = area('extra', 'file', 'other.plugin')
    const editor = area('code', 'file', 'editors.code')
    const retired = area('instructions', 'file', 'assembly-instructions.guide')
    const stored = memory(
      JSON.stringify({
        version: 3,
        workspace: workspace.id,
        defaultVersion: workspace.defaultVersion,
        root: {
          kind: 'split',
          direction: 'horizontal',
          id: 'custom',
          sizes: [31, 40, 29],
          children: [other, retired, editor],
        },
      })
    )
    const tab = createArrangement(workspace, undefined, stored)
    expect(tab.get()).toMatchObject({
      children: [other, editor],
      sizes: [31, 29],
    })
    tab.reset({
      ...workspace,
      layout: area('solo', 'file', 'assembly-instructions'),
    })
    expect(tab.get()).toEqual(area('solo', 'global', emptyId))
  })

  it.each([
    area('shortcut', 'project', 'factory.make', true),
    area('shortcut', 'global', 'home.manufacture'),
  ])(
    'retires $areaId and moves job history to Manufacturing without changing pane sizes',
    (shortcut) => {
      const history = area('history', 'global', 'factory.history', true)
      const form = area('job', 'project', 'factory.part')
      const stored = memory(
        JSON.stringify({
          version: 4,
          statusBar: { start: [], end: [], hidden: [] },
          removedAreas: [shortcut.areaId],
          workspace: workspace.id,
          defaultVersion: workspace.defaultVersion,
          root: {
            kind: 'split',
            direction: 'horizontal',
            id: 'custom',
            sizes: [16, 23, 61],
            children: [history, shortcut, form],
          },
        })
      )
      const open = () =>
        createArrangement(workspace, undefined, stored, [
          { id: 'factory.part', scope: 'project' },
          { id: 'manufacturing', scope: 'global' },
        ])
      const tab = open()
      expect(tab.get()).toMatchObject({
        children: [{ ...history, areaId: 'manufacturing' }, form],
        sizes: [16, 61],
      })
      expect(tab.wasRemoved(shortcut.areaId)).toBe(false)
      tab.set(form)
      expect(open().get()).toEqual(form)
      tab.reset({ ...workspace, layout: shortcut })
      expect(open().get()).toEqual(area('shortcut', 'global', 'manufacturing'))
    }
  )

  const composer = area('home.composer', 'global')

  it('adds Recent Chats to a composer-only Home once, keeping the status bar and later edits', () => {
    const storage = memory()
    const old = createArrangement(
      { ...home, defaultVersion: 1, layout: composer },
      undefined,
      storage
    )
    old.setStatus({ start: [], end: [], hidden: ['activity'] })
    const restored = createArrangement(home, undefined, storage)
    expect(restored.get()).toEqual(home.layout)
    expect(restored.statusBar.value).toEqual(old.statusBar.value)
    expect(restored.problem.value).toBeUndefined()
    restored.set(composer)
    expect(createArrangement(home, undefined, storage).get()).toEqual(composer)
  })

  it('keeps a customized Home split and its manual Recent Chats collapse', () => {
    const storage = memory()
    const old = createArrangement(
      { ...home, defaultVersion: 1 },
      undefined,
      storage
    )
    const custom: WorkspaceLayout = {
      kind: 'split',
      id: 'my-layout',
      direction: 'vertical',
      sizes: [60, 40],
      children: [composer, { ...recentChats, autoCollapse: false }],
    }
    old.set(custom)
    const restored = createArrangement(home, undefined, storage)
    expect(restored.get()).toEqual(custom)
    expect(restored.problem.value).toBeUndefined()
  })

  it('preserves split ratios and open panes from a legacy layout in a new Tab', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 99 }),
        fc.boolean(),
        (percent, open) => {
          const storage = memory()
          const old: Layout = structuredClone(legacy)
          if (
            old.type !== LayoutType.Splits ||
            old.children[0].type !== LayoutType.Panes
          )
            return false
          old.sizes = [percent, 100 - percent]
          old.children[0].activeIndices = open ? [0] : []
          old.children[0].sizes = open ? [100] : []
          const first = createArrangement(workspace, old, storage)
          const independent = createArrangement(workspace, undefined, storage)
          first.set(first.get())
          const reopened = createArrangement(workspace, undefined, storage)
          expect(reopened.get()).toEqual(first.get())
          expect(reopened.get()).toMatchObject({
            sizes: old.sizes,
            children: [{ children: [{ collapsed: !open }], sizes: [100] }, {}],
          })
          expect(reopened.get()).not.toBe(first.get())
          expect(independent.get()).toEqual(workspace.layout)
        }
      )
    )
  })
  it.each([
    '{',
    '{"version":99}',
    '{"version":1,"workspace":"code","root":{"kind":"area","id":"extra","areaId":"withdrawn","scope":"global"},"defaultVersion":1}',
  ])('leaves an unreadable document untouched on resize (%s)', (raw) => {
    const storage = memory(raw)
    const live = createArrangement(workspace, undefined, storage)
    expect(live.get()).toEqual(workspace.layout)
    live.set(live.get())
    expect(storage.getItem()).toBe(raw)
  })
})
const project = { kind: 'cloud' as const, id: 'cloud-id' }
const tab = { scope: 'file' as const, file: { project, path: 'part.kcl' } }
it('keeps one Area identity across empty and bound placements', () => {
  const browser: AreaContribution = {
    scope: 'project',
    id: 'browser',
    label: 'Browse',
    icon: 'folder',
    Component: () => null,
    Unbound: () => null,
  }
  for (const scope of ['global', 'project', 'file'] as const)
    expect(areaChoices([browser], scope, []).choices).toEqual([browser])
  const plain = { ...browser, Unbound: undefined }
  expect(areaChoices([plain], 'global', []).choices).toEqual([])
})

it('prefers compatible choices and breaks equal priorities in registration order', () => {
  const candidates = [
    { workspace },
    {
      workspace: { ...workspace, id: 'modeling' },
      priority: 2,
      matches: ({ languageId }: { languageId?: string }) =>
        languageId === 'kcl',
    },
    {
      workspace: { ...workspace, id: 'alternate' },
      priority: 2,
      matches: ({ languageId }: { languageId?: string }) =>
        languageId === 'kcl',
    },
  ]
  const context = { tab, languageId: 'kcl' }
  expect(resolveWorkspace(candidates, context)?.id).toBe('modeling')
  expect(resolveWorkspace(candidates, context, 'code')?.id).toBe('code')
  expect(resolveWorkspace(candidates, { tab }, 'modeling')?.id).toBe('code')
})
it('shares only the active file and Workspace and distinguishes explicit Project from entrypoint discovery', () => {
  const path = 'parts/gear #2.kcl'
  const snapshot = {
    contents: {
      path: '/root',
      name: 'root',
      children: [
        { name: 'main.kcl', path: '/root/main.kcl', children: null },
        { name: 'gear #2.kcl', path: '/root/' + path, children: null },
      ],
    },
    metadata: { title: 'Gear', readWriteAccess: true },
  }
  const url = new URL(
    projectWorkspaceHref({ ...tab, file: { project, path } }, 'modeling'),
    'https://app.zoo.dev'
  )
  expect(url.pathname).toBe('/project/cloud-id')
  expect([...url.searchParams]).toEqual([
    ['file', path],
    ['workspace', 'modeling'],
  ])
  expect(projectRouteFile(resolveNavigation(url).target, snapshot)).toEqual({
    path: '/root/' + path,
    relative: path,
  })
  for (const workspace of ['project', 'interface-project']) {
    url.search = '?workspace=' + workspace
    expect(
      projectRouteFile(resolveNavigation(url).target, snapshot)
    ).toBeUndefined()
  }
  url.search = ''
  expect(
    projectRouteFile(resolveNavigation(url).target, snapshot)
  ).toMatchObject({
    relative: 'main.kcl',
  })
  for (const invalid of [
    '../main.kcl',
    '/main.kcl',
    'missing.kcl',
    'a\\b.kcl',
  ]) {
    url.searchParams.set('file', invalid)
    expect(
      projectRouteFile(resolveNavigation(url).target, snapshot)
    ).toBeInstanceOf(Error)
  }
})

it('retains split weights when arbitrary Areas collapse and expand', () => {
  fc.assert(
    fc.property(
      fc.array(
        fc.constantFrom(
          'feature-tree',
          'files',
          'code',
          'logs',
          'modeling-scene',
          'ttc'
        )
      ),
      (steps) => {
        let layout: WorkspaceLayout = structuredClone(modeling)
        const expanded = new Set([
          'feature-tree',
          'files',
          'modeling-scene',
          'ttc',
        ])
        for (const id of steps) {
          if (!expanded.delete(id)) expanded.add(id)
          layout = updateLayout(layout, id, (node) =>
            node.kind === 'area'
              ? { ...node, collapsed: !node.collapsed }
              : node
          )
        }
        expect(
          new Set(
            leaves(layout)
              .filter((a) => !a.collapsed)
              .map((a) => a.id)
          )
        ).toEqual(expanded)
        expect(layout).toMatchObject({
          sizes: [20, 50, 30],
          children: [
            { sizes: [50, 50, 50, 50, 50, 50, 50] },
            {},
            { sizes: [32, 68] },
          ],
        })
      }
    )
  )
})

it('restores a replacement contribution and protects its document when it is unavailable', () => {
  const storage = memory(
    JSON.stringify({
      version: 1,
      workspace: 'code',
      defaultVersion: 1,
      root: {
        kind: 'split',
        id: 'root',
        sizes: [40, 60],
        children: [
          {
            kind: 'panes',
            id: 'tools',
            open: [],
            sizes: [],
            children: [
              { kind: 'area', id: 'files', areaId: 'files', scope: 'project' },
            ],
          },
          { kind: 'area', id: 'editor', areaId: 'editors.code', scope: 'file' },
        ],
      },
    })
  )
  const areas = [
    { id: 'files', scope: 'project' },
    { id: 'ttc', scope: 'project' },
    { id: 'editors.code', scope: 'file' },
  ] as const
  const first = createArrangement(workspace, undefined, storage, areas)
  expect(leaves(first.get())[0]).toMatchObject({ collapsed: true })
  first.set(
    updateLayout(first.get(), 'files', (node) => ({ ...node, areaId: 'ttc' }))
  )
  const next = createArrangement(workspace, undefined, storage, areas)
  expect(leaves(next.get())[0]).toMatchObject({
    areaId: 'ttc',
    collapsed: true,
  })
  const missing = createArrangement(
    workspace,
    undefined,
    storage,
    areas.filter((a) => a.id !== 'ttc')
  )
  missing.set(
    updateLayout(missing.get(), 'editor', (item) => ({
      ...item,
      collapsed: true,
    }))
  )
  const restored = createArrangement(workspace, undefined, storage, areas)
  expect(leaves(restored.get())).toMatchObject([
    { areaId: 'ttc', collapsed: true },
    { areaId: 'editors.code', collapsed: true },
  ])
  const raw = storage.getItem()
  missing.set(workspace.layout)
  missing.set(structuredClone(workspace.layout))
  expect(storage.getItem()).toBe(raw)
})

it('retains a browsing layout across scopes without overriding the normal file editor', () => {
  const browse: Workspace = {
    ...home,
    id: 'browse',
    scopes: ['global', 'project', 'file'],
  }
  const candidates = [{ workspace: browse }, { workspace }]
  for (const binding of [
    { scope: 'global' } as const,
    { scope: 'project', project } as const,
    tab,
  ])
    expect(resolveWorkspace(candidates, { tab: binding }, 'browse')).toBe(
      browse
    )
  expect(resolveWorkspace(candidates, { tab })).toBe(workspace)
})
