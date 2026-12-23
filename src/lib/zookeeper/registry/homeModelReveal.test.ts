import { removeArea } from '@src/lib/workspaces/layoutEdits'
import { expect, it, vi } from 'vitest'
import { signal } from '@preact/signals-core'
import type { Registry } from 'plankton'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { projectSourcesService } from '@src/lib/projectSession/next/contract'
import { createWorkspaceTabs, selectedTab } from '@src/lib/workspaces/tabs'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { createArrangement, leaves } from '@src/lib/workspaces/layout'
import { newProjectHome } from '@src/lib/workspaces/presets'
import { editorsService } from '@src/lib/editors/registry/contract'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { homePreview } from '@src/lib/workspaces/presets'
import { kclExecutionSettingsService } from '@src/lib/kcl/scene/executionSettingsContract'
import {
  prepareHomeModelReveal,
  watchCloudHomeModel,
} from '@src/lib/zookeeper/registry/homeModelReveal'

vi.mock('@src/lib/fs-zds', async () => ({
  default: (await import('node:path')).posix,
}))
vi.mock('@src/lang/wasm', () => ({
  isKclEmptyOrOnlySettings: (code: string) => !code,
}))
vi.mock('@src/lib/kcl/execution/runtime', () => ({
  snapshotHasModelGeometry: async () => true,
}))

function fixture(workspace = newProjectHome, cloud = false) {
  const projects = createProjectSessionService({
    readFile: vi.fn(),
    writeFile: vi.fn(),
  })
  const tabs = createWorkspaceTabs()
  const path = '/car'
  const entry = 'assembly.kcl'
  const opening = projects.openProject(
    {
      ...(cloud
        ? { storage: { type: 'cloud' as const, projectId: 'car' } }
        : {}),
      contents: {
        path,
        name: 'car',
        children: [entry, 'body.kcl', 'wheel.kcl'].map((name) => ({
          name,
          path: path + '/' + name,
          children: null,
        })),
      },
      metadata: { title: 'car', readWriteAccess: true, defaultFile: entry },
    },
    { reuse: true }
  )
  function select(file: string) {
    tabs.visitProject(
      { scope: 'file', file: { project: { kind: 'local', path }, path: file } },
      opening,
      projects.retain,
      'home.preview',
      'home'
    )
  }
  select(entry)
  const arrangement = createArrangement(workspace, undefined, {
    getItem: () => null,
    setItem: vi.fn(),
  })
  tabs.connectSelection(() => ({
    options: [],
    select: vi.fn(),
    tabId: 'home',
    workspace,
    arrangement,
  }))
  const busy = signal(true)
  const groups = [entry, 'body.kcl', 'wheel.kcl'].map((name) => ({
    editor: {
      src: signal(path + '/' + name),
      contents: signal('geometry'),
      signal: opening.signal,
    },
  }))
  const editors = {
    editors: signal(groups.map((g) => g.editor)),
    openingFor: () => opening,
    areaGroupsForProject: () => groups,
  }
  const revision = signal(0)
  const services = new Map<unknown, unknown>([
    [workspaceTabsService, tabs],
    [editorsService, editors],
    [fileOperationsService, {}],
    [projectSessionService, projects],
    [projectSourcesService, { revision, capture: async () => ({}) }],
    [kclExecutionSettingsService, { configuration: signal({}) }],
  ])
  const registry = {
    optional: (key: unknown) => services.get(key),
    observe: () => signal(Promise.resolve({})),
  } as unknown as Registry
  function write(name: string, id = 'prompt') {
    return prepareHomeModelReveal(
      registry,
      opening,
      id,
      busy
    )?.([
      {
        path: path + '/' + name,
        contents: name === entry ? 'import "body.kcl" as body\nbody' : 'cube()',
      },
    ])
  }
  const current = () => {
    const tab = selectedTab(tabs)
    return tab && tab.scope !== 'global' ? tab.file : undefined
  }
  const viewers = () =>
    leaves(arrangement.get()).filter((item) => item.areaId === 'kcl.modeling')
  function locked() {
    return viewers().map(
      (item) => arrangement.fileLocks.get(opening, item.id, item.areaId)?.path
    )
  }
  return {
    registry,
    opening,
    revision,
    main: groups[0].editor.contents,
    entry,
    write,
    current,
    viewers,
    select,
    arrangement,
    tabs,
    locked,
    busy,
  }
}

it('follows committed parts independently and releases the only viewer on the selected assembly', async () => {
  const { entry, write, current, viewers, locked, busy } = fixture()
  await write('body.kcl')
  expect(current()).toBe(entry)
  expect(locked()).toEqual(['/car/body.kcl'])
  const original = viewers()
  await write('wheel.kcl')
  expect(locked()).toEqual(['/car/wheel.kcl'])
  await write(entry)
  expect(locked()).toEqual(['/car/assembly.kcl'])
  busy.value = false
  await vi.waitFor(() => expect(locked()).toEqual([undefined]))
  expect(viewers()).toEqual(original)
})

it('removes only the duplicate on completion', async () => {
  const { write, viewers, busy } = fixture(homePreview)
  const original = viewers()
  await write('body.kcl')
  expect(viewers()).toHaveLength(2)
  busy.value = false
  await vi.waitFor(() => expect(viewers()).toEqual(original))
})

it('keeps the assembly next to a manually selected wheel', async () => {
  const { write, select, locked, current, busy } = fixture(homePreview)
  await write('body.kcl')
  select('wheel.kcl')
  busy.value = false
  await vi.waitFor(() =>
    expect(locked()).toEqual(
      expect.arrayContaining(['/car/assembly.kcl', undefined])
    )
  )
  expect(current()).toBe('wheel.kcl')
})

it('leaves a dismissed viewer closed', async () => {
  const { entry, write, viewers, arrangement, busy } = fixture()
  await write('body.kcl')
  arrangement.set(removeArea(arrangement.get(), viewers()[0].id))
  await write(entry)
  busy.value = false
  expect(viewers()).toHaveLength(0)
})

it('handles queued writes and leaves an unlocked view alone', async () => {
  const { entry, write, locked, viewers, arrangement, busy } = fixture()
  await Promise.all([write('body.kcl'), write('wheel.kcl')])
  expect(locked()).toEqual(['/car/wheel.kcl'])
  arrangement.fileLocks.unlock(viewers()[0].id)
  await write(entry)
  busy.value = false
  expect(locked()).toEqual([undefined])
})

it('does not navigate back from another tab', async () => {
  const { entry, write, tabs, busy } = fixture()
  await write('body.kcl')
  const pending = write(entry)
  tabs.visitHome('/home')
  busy.value = false
  await pending
  expect(selectedTab(tabs)?.scope).toBe('global')
})

it('opens Modeling to the right of chat when cloud geometry syncs after the turn', async () => {
  const { registry, opening, revision, main, busy, viewers, arrangement } =
    fixture(newProjectHome, true)
  main.value = ''
  const stop = watchCloudHomeModel(registry, opening, busy)
  try {
    busy.value = false
    await vi.waitFor(() => expect(viewers()).toHaveLength(0))
    main.value = 'geometry'
    revision.value++
    await vi.waitFor(() => expect(viewers()).toHaveLength(1))
    const ids = leaves(arrangement.get()).map((item) => item.areaId)
    expect(ids.indexOf('kcl.modeling')).toBe(ids.indexOf('ttc') + 1)
  } finally {
    stop?.()
  }
})
