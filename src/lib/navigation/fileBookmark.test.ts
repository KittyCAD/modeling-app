import { testNavigation } from '@src/test-setup/navigation'
import { readSettingsSection } from '@src/lib/settings/navigation'
import { redirectFileBookmark } from '@src/lib/navigation/fileBookmark'
import { globalScope } from '@src/lib/workspaces/registry/globalScope'
import { projectScope } from '@src/lib/projectSession/registry/projectScope'
import fsZds, { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import path from 'node:path'
import { beforeAll, expect, it, onTestFinished, vi } from 'vitest'

beforeAll(async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
})

it.each([
  '/?settings=user#workspaces',
  '/file/cloud%3Aapi-id/settings?tab=user#workspaces',
])('keeps the requested Settings field when normalizing %s', async (link) => {
  const router = testNavigation(
    [
      { scope: globalScope },
      { path: '/file/*', loader: redirectFileBookmark(() => []) },
      { scope: projectScope },
      { path: '*' },
    ],
    { initialEntries: [link] }
  )
  onTestFinished(() => router.dispose())
  await vi.waitFor(() =>
    expect(router.navigation.presentation.peek()?.entry.search).toBe(
      '?settings=user'
    )
  )
  expect(readSettingsSection(router.entry)).toEqual({
    tab: 'user',
    target: 'workspaces',
  })
})

function bookmark(id: string, roots: string[] = []) {
  const libraries = vi.fn(() =>
    roots.map((path) => ({ type: 'directory' as const, title: path, path }))
  )
  const result = redirectFileBookmark(libraries)({
    url: new URL(
      `https://app.zoo.dev/file/${encodeURIComponent(id)}/settings?tab=user`
    ),
    signal: new AbortController().signal,
  })
  return { result, libraries }
}

it.each([
  '/browser',
  '/browser/main.kcl',
  '/browser/old-project/main.kcl',
  'local:..',
])('redirects %s home before reading libraries', async (id) => {
  const { result, libraries } = bookmark(id)
  expect(await result).toEqual({ redirect: '/home' })
  expect(libraries).not.toHaveBeenCalled()
})

it.each([
  [
    'local:/projects/Part A/main.kcl',
    '/local/%2Fprojects%2FPart%20A/settings?tab=user&file=main.kcl',
  ],
  ['cloud:api-id', '/project/api-id/settings?tab=user'],
  [
    '/__zoo_cloud__/api-id/nested/part.kcl',
    '/project/api-id/settings?tab=user&file=nested%2Fpart.kcl',
  ],
  ['/outside/project', '/local/%2Foutside%2Fproject/settings?tab=user'],
])('recovers the project and dialog for %s', async (id, redirect) => {
  expect(await bookmark(id).result).toEqual({ redirect })
})

it('finds nested files relative to the project in the most specific library', async () => {
  const { result } = bookmark('/projects/team/Part/nested/main.kcl', [
    '/projects',
    '/projects/team',
  ])
  expect(await result).toEqual({
    redirect:
      '/local/%2Fprojects%2Fteam%2FPart/settings?tab=user&file=nested%2Fmain.kcl',
  })
})

it('recognizes mixed Windows separators without inventing a selected file', async () => {
  const originalFsPathFunctions = {
    sep: fsZds.sep,
    relative: fsZds.relative,
    join: fsZds.join,
    basename: fsZds.basename,
    dirname: fsZds.dirname,
    extname: fsZds.extname,
    resolve: fsZds.resolve,
  }
  Object.assign(fsZds, {
    sep: path.win32.sep,
    relative: path.win32.relative.bind(path.win32),
    join: path.win32.join.bind(path.win32),
    basename: path.win32.basename.bind(path.win32),
    dirname: path.win32.dirname.bind(path.win32),
    extname: path.win32.extname.bind(path.win32),
    resolve: path.win32.resolve.bind(path.win32),
  })

  try {
    const { result } = bookmark('C:/work/projects/Part', ['C:\\work\\projects'])
    expect(await result).toEqual({
      redirect: '/local/C%3A%5Cwork%5Cprojects%5CPart/settings?tab=user',
    })
  } finally {
    Object.assign(fsZds, originalFsPathFunctions)
  }
})
