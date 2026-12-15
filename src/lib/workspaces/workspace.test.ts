import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { LayoutType, type Layout } from '@src/lib/layout/types'
import {
  createArrangement,
  togglePane,
  type Layout as WorkspaceLayout,
  type Workspace,
} from '@src/lib/workspaces/layout'
import { resolveWorkspace } from '@src/lib/workspaces/matching'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { modeling } from '@src/lib/workspaces/presets'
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
        kind: 'panes',
        id: 'tools',
        side: 'left',
        open: ['files'],
        sizes: [100],
        children: [
          {
            kind: 'area',
            id: 'files',
            areaId: 'files',
            scope: 'project',
            label: 'Files',
            icon: 'folder',
          },
        ],
      },
      {
        kind: 'area',
        id: 'editor',
        areaId: 'editors.code',
        scope: 'file',
        label: 'Code',
        icon: 'code',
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
      controlBar: {
        type: 'standard',
        actions: [
          {
            id: 'export',
            label: 'Export',
            actionType: 'export',
            icon: 'code',
          },
        ],
      },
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
  it('preserves split ratios and open panes from v6 without carrying commands into a new Tab', () => {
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
          expect(storage.getItem()).not.toContain('export')
          const reopened = createArrangement(workspace, undefined, storage)
          expect(reopened.get()).toEqual(first.get())
          expect(reopened.get()).toMatchObject({
            sizes: old.sizes,
            children: [
              { open: open ? ['files'] : [], sizes: open ? [100] : [] },
              {},
            ],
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
  expect(projectRouteFile(url, snapshot)).toEqual({
    path: '/root/' + path,
    relative: path,
  })
  url.search = '?workspace=project'
  expect(projectRouteFile(url, snapshot)).toBeUndefined()
  url.search = ''
  expect(projectRouteFile(url, snapshot)).toMatchObject({
    relative: 'main.kcl',
  })
  for (const invalid of [
    '../main.kcl',
    '/main.kcl',
    'missing.kcl',
    'a\\b.kcl',
  ]) {
    url.searchParams.set('file', invalid)
    expect(projectRouteFile(url, snapshot)).toBeInstanceOf(Error)
  }
})

it('keeps visible pane sizes paired with their IDs through toggles and exclusive opens', () => {
  fc.assert(
    fc.property(
      fc.array(
        fc.tuple(
          fc.constantFrom('feature-tree', 'files', 'code', 'logs'),
          fc.boolean()
        )
      ),
      (steps) => {
        let layout: WorkspaceLayout = structuredClone(modeling)
        if (layout.kind !== 'split' || layout.children[0].kind !== 'panes')
          throw new Error('Expected Modeling sidebar')
        const expected = new Set(layout.children[0].open)
        for (const [id, single] of steps) {
          if (expected.has(id)) expected.delete(id)
          else {
            if (single) expected.clear()
            expected.add(id)
          }
          layout = togglePane(layout, id, single)
          if (layout.kind !== 'split' || layout.children[0].kind !== 'panes')
            throw new Error('Lost Modeling sidebar')
          const left = layout.children[0]
          expect(left.open).toEqual([...expected])
          expect(left.sizes).toHaveLength(expected.size)
          expect(left.sizes.reduce((a, b) => a + b, 0)).toBeCloseTo(
            expected.size ? 100 : 0
          )
        }
      }
    )
  )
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
