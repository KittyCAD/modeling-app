import { settingsLink } from '@src/lib/settings/navigation'
import { expect, it, vi } from 'vitest'
import {
  resolveNavigation,
  projectNavigation,
} from '@src/lib/workspaces/navigation'
import { projectRouteFile } from '@src/lib/projectSession/next/routeEditor'
import { projectWorkspaceHref } from '@src/lib/workspaces/tabs'
const project = { kind: 'cloud' as const, id: 'cloud-id' }
const tab = { scope: 'project' as const, project, file: 'part.kcl' }
it('opens the only KCL file for a bare project link without a configured entrypoint', () => {
  const { target } = resolveNavigation(
    new URL('https://app.zoo.dev/project/cloud-id')
  )
  expect(
    projectRouteFile(target, {
      contents: {
        path: '/root',
        name: 'root',
        children: [
          { name: 'part.kcl', path: '/root/part.kcl', children: null },
        ],
      },
      metadata: { title: 'Part', readWriteAccess: true },
    })
  ).toEqual({ path: '/root/part.kcl', relative: 'part.kcl' })
})

it('follows a moved Editor on refresh while keeping missing deep links invalid', () => {
  const target = { kind: 'file' as const, path: 'old/part.kcl' }
  const path = '/root/new/part.kcl'
  const snapshot = {
    contents: {
      path: '/root',
      name: 'root',
      children: [
        { name: 'main.kcl', path: '/root/main.kcl', children: null },
        {
          name: 'new',
          path: '/root/new',
          children: [{ name: 'part.kcl', path, children: null }],
        },
      ],
    },
    metadata: { title: 'Gear', readWriteAccess: true },
  }
  expect(projectRouteFile(target, snapshot, 'refresh', path)).toEqual({
    path,
    relative: 'new/part.kcl',
  })
  expect(projectRouteFile(target, snapshot, 'navigate', path)).toBeInstanceOf(
    Error
  )
  expect(
    projectRouteFile(target, snapshot, 'refresh', '/other/main.kcl')
  ).toEqual({ path: '/root/main.kcl', relative: 'main.kcl' })
})

it('recovers an open Tab after deletion but rejects a missing file link', () => {
  const target = { kind: 'file' as const, path: 'deleted.kcl' }
  const snapshot = {
    contents: {
      path: '/root',
      name: 'root',
      children: [{ name: 'main.kcl', path: '/root/main.kcl', children: null }],
    },
    metadata: { title: 'Gear', readWriteAccess: true },
  }
  expect(projectRouteFile(target, snapshot)).toBeInstanceOf(Error)
  expect(projectRouteFile(target, snapshot, 'refresh')).toEqual({
    path: '/root/main.kcl',
    relative: 'main.kcl',
  })
  snapshot.contents.children = []
  expect(projectRouteFile(target, snapshot, 'refresh')).toBeUndefined()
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
    projectWorkspaceHref({ ...tab, file: path }, 'modeling'),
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
  url.search = '?workspace=project'
  expect(
    projectRouteFile(resolveNavigation(url).target, snapshot)
  ).toBeUndefined()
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

it.each([
  'project',
  'interface-project',
  'user.project.review',
  'shared.project.review',
])('keeps %s at project scope unless a file is explicit', (workspace) => {
  const url = new URL('https://app.zoo.dev/project/cloud-id')
  url.searchParams.set('workspace', workspace)
  expect(resolveNavigation(url).target).toEqual({ kind: 'project' })
  url.searchParams.set('file', 'notes.md')
  expect(resolveNavigation(url).target).toEqual({
    kind: 'file',
    path: 'notes.md',
  })
})

it('checks every reader and honors an explicit Project destination over raw file parameters', () => {
  const publish = vi.fn(() => '/custom')
  const ignored = vi.fn()
  const { target, publish: selected } = resolveNavigation(
    new URL('https://app.zoo.dev/custom?file=missing.kcl'),
    [
      { kind: 'project', read: () => undefined, publish: projectWorkspaceHref },
      {
        kind: 'project',
        read: () => ({ target: { kind: 'project' }, workspace: 'project' }),
        publish,
      },
      { kind: 'project', read: ignored, publish: projectWorkspaceHref },
    ]
  )
  expect(ignored).toHaveBeenCalledOnce()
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
vi.mock('@src/lib/fs-zds', async () => ({
  default: (await import('node:path')).posix,
}))

it('links to the user setting without losing the active file or reopening a nested dialog', () => {
  const { to: href } = settingsLink(
    {
      pathname: '/project/p/settings',
      search: '?file=parts%2Fgear.kcl&workspace=code&tab=project',
    },
    { tab: 'user', target: 'workspaces' }
  )
  expect(href).toBe(
    '/project/p/settings?file=parts%2Fgear.kcl&workspace=code&tab=user#workspaces'
  )
})

it('keeps an explicit project selection at the file list until a file is selected', () => {
  const { target } = resolveNavigation(
    new URL(
      'https://app.zoo.dev/project/cloud-id?workspace=browse&scope=project'
    )
  )
  expect(
    projectRouteFile(target, {
      contents: {
        path: '/root',
        name: 'root',
        children: [
          { name: 'part.kcl', path: '/root/part.kcl', children: null },
        ],
      },
      metadata: { title: 'Part', readWriteAccess: true },
    })
  ).toBeUndefined()
})

it('requires one project owner regardless of contribution order', () => {
  const url = new URL('https://app.zoo.dev/project/bracket?file=guide.md')
  const other = {
    ...projectNavigation,
    read: () => ({ target: { kind: 'project' as const }, workspace: null }),
  }
  for (const readers of [
    [projectNavigation, other],
    [other, projectNavigation],
  ]) {
    expect(resolveNavigation(url, readers).problem).toMatch(
      /Multiple providers/
    )
  }
  expect(resolveNavigation(url, []).problem).toMatch(/No provider/)
})
