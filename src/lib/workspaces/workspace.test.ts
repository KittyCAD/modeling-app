import { resolveNavigation } from '@src/lib/workspaces/navigation'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { LayoutType, type Layout } from '@src/lib/layout/types'
import {
  createArrangement,
  updateLayout,
  leaves,
  type Layout as WorkspaceLayout,
  type Workspace,
} from '@src/lib/workspaces/layout'
import type { AreaContribution } from '@src/lib/workspaces/registry/contract'
import { areaChoices, resolveWorkspace } from '@src/lib/workspaces/matching'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import {
  area,
  homeComposer as home,
  modeling,
  recentChats,
} from '@src/lib/workspaces/presets'
import {
  createWorkspaceTabs,
  projectWorkspaceHref,
} from '@src/lib/workspaces/tabs'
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
      controlBar: { type: 'standard' },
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
it('offers a global fallback only when its bound Area is unavailable', () => {
  const fallback: AreaContribution = {
    scope: 'global',
    id: 'empty',
    fallbackFor: 'browser',
    label: 'Browse',
    icon: 'folder',
    Component: () => null,
  }
  const browser: AreaContribution = {
    scope: 'project',
    id: 'browser',
    label: 'Browse',
    icon: 'folder',
    Component: () => null,
  }
  const areas = [fallback, browser]
  expect(areaChoices(areas, 'global', []).choices).toEqual([fallback])
  expect(areaChoices(areas, 'project', []).choices).toEqual([browser])
  expect(areaChoices(areas, 'file', []).choices).toEqual([browser])
  expect(areaChoices([fallback], 'file', []).choices).toEqual([fallback])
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

it('uses only the first matching reader and honors an explicit Project destination over raw file parameters', () => {
  const publish = vi.fn(() => '/custom')
  const ignored = vi.fn()
  const { target, publish: selected } = resolveNavigation(
    new URL('https://app.zoo.dev/custom?file=missing.kcl'),
    [
      { read: () => undefined, publish: projectWorkspaceHref },
      { read: () => ({ file: null, workspace: 'project' }), publish },
      { read: ignored, publish: projectWorkspaceHref },
    ]
  )
  expect(ignored).not.toHaveBeenCalled()
  expect(selected).toBe(publish)
  expect(
    projectRouteFile(target, {
      contents: {
        path: '/root',
        name: 'root',
        children: [
          { path: '/root/main.kcl', name: 'main.kcl', children: null },
        ],
      },
      metadata: { title: 'Root', readWriteAccess: true },
    })
  ).toBeUndefined()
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
  const raw = storage.getItem()
  const missing = createArrangement(
    workspace,
    undefined,
    storage,
    areas.filter((a) => a.id !== 'ttc')
  )
  missing.set(workspace.layout)
  missing.set(structuredClone(workspace.layout))
  expect(storage.getItem()).toBe(raw)
})

it('shares the scene policy across Home and two openings until the last claim closes', () => {
  const tabs = createWorkspaceTabs()
  const projects = createProjectSessionService({
    readFile: vi.fn(),
    writeFile: vi.fn(),
  })
  function visit(path: string) {
    const opening = projects.openProject({
      contents: { name: path, path, children: [] },
      metadata: { title: path, readWriteAccess: true },
    })
    tabs.visitProject(
      {
        scope: 'file',
        file: { project: { kind: 'local', path }, path: 'main.kcl' },
      },
      opening,
      projects.retain
    )
    const id = tabs.activeId.peek()
    if (!id) throw new Error('No active Tab')
    return { opening, id }
  }
  const first = visit('/one')
  const policy = tabs.connectionPolicy
  projects.suspend()
  tabs.visitHome('/home')
  const second = visit('/two')
  expect(tabs.connectionPolicy).toBe(policy)
  expect(first.opening.signal.aborted).toBe(false)
  tabs.close(first.id)
  expect(first.opening.signal.aborted).toBe(true)
  expect(tabs.connectionPolicy).toBe(policy)
  projects.suspend()
  tabs.close(second.id)
  expect(second.opening.signal.aborted).toBe(true)
  visit('/three')
  expect(tabs.connectionPolicy).not.toBe(policy)
  tabs.dispose()
  projects.suspend()
})

it('rebinds the chosen Home in place and protects its project when Back revisits the library', () => {
  const tabs = createWorkspaceTabs()
  const projects = createProjectSessionService({
    readFile: vi.fn(),
    writeFile: vi.fn(),
  })
  tabs.visitHome('/library/first', 'home', 'entry')
  tabs.visitHome('/library/second', 'home:second')
  tabs.visitHome('/library/first', 'home', 'entry')
  const opening = projects.openProject({
    contents: { name: 'Part', path: '/part', children: [] },
    metadata: { title: 'Part', readWriteAccess: true },
  })
  const file = {
    scope: 'file' as const,
    file: {
      project: { kind: 'local' as const, path: '/part' },
      path: 'main.kcl',
    },
  }
  tabs.visitProject(
    file,
    opening,
    projects.retain,
    'modeling',
    tabs.activeId.peek()
  )
  expect(tabs.items.peek()).toMatchObject([
    { id: 'home', scope: 'file', file: 'main.kcl' },
    { id: 'home:second', href: '/library/second' },
  ])
  projects.suspend()
  tabs.visitHome('/library/first', 'home', 'entry')
  expect(opening.signal.aborted).toBe(false)
  expect(tabs.items.peek()).toMatchObject([
    { scope: 'file', opening },
    { scope: 'global', href: '/library/second' },
    { scope: 'global', href: '/library/first' },
  ])
  tabs.dispose()
  expect(opening.signal.aborted).toBe(true)
})
