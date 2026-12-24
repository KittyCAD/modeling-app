import { removeArea } from '@src/lib/workspaces/layoutEdits'
import { expect, it, vi } from 'vitest'
import { signal } from '@preact/signals-core'
import type { Registry } from 'plankton'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { projectSourcesService } from '@src/lib/projectSession/next/contract'
import { createWorkspaceTabs, selectedTab } from '@src/lib/workspaces/tabs'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import {
  createArrangement,
  leaves,
  updateLayout,
} from '@src/lib/workspaces/layout'
import { newProjectHome } from '@src/lib/workspaces/presets'
import { editorsService } from '@src/lib/editors/registry/contract'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { homePreview } from '@src/lib/workspaces/presets'
import { kclExecutionSettingsService } from '@src/lib/kcl/scene/executionSettingsContract'
import { createHomeModelReveal } from '@src/lib/zookeeper/registry/homeModelReveal'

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
      { scope: 'project', project: { kind: 'local', path }, file },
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
    createAreaGroup: vi.fn(),
  }
  const revision = signal(0)
  const readFile = vi.fn()
  const services = new Map<unknown, unknown>([
    [workspaceTabsService, tabs],
    [editorsService, editors],
    [fileOperationsService, { readFile }],
    [projectSessionService, projects],
    [projectSourcesService, { revision, capture: async () => ({}) }],
    [kclExecutionSettingsService, { configuration: signal({}) }],
  ])
  const registry = {
    optional: (key: unknown) => services.get(key),
    observe: () => signal(Promise.resolve({})),
  } as unknown as Registry
  const lifetime = new AbortController()
  const preview = createHomeModelReveal(registry, opening, lifetime.signal)
  function write(name: string, id = 'prompt') {
    return preview.prepare(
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
    preview,
    editors,
    groups,
    readFile,
    lifetime,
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
  const { write, viewers, busy, arrangement } = fixture(homePreview)
  const original = viewers()
  const layout = arrangement.get()
  await write('body.kcl')
  expect(viewers()).toHaveLength(2)
  busy.value = false
  await vi.waitFor(() => expect(viewers()).toEqual(original))
  expect(arrangement.get()).toEqual(layout)
  expect(arrangement.canUndo()).toBe(false)
  expect(arrangement.canRedo()).toBe(false)
})

it.each([false, true])(
  'keeps a resize in layout history without the completed preview (undo first: %s)',
  async (undoFirst) => {
    const { write, viewers, busy, arrangement } = fixture(homePreview)
    const original = arrangement.get()
    const resize = (root: typeof original) =>
      updateLayout(root, 'home-preview', (item) => ({
        ...item,
        sizes: [20, 50, 30],
      }))
    const resized = resize(original)
    expect(resized).not.toEqual(original)
    await write('body.kcl')
    expect(viewers()).toHaveLength(2)
    arrangement.set(resize(arrangement.get()))
    if (undoFirst) arrangement.undo()
    busy.value = false
    await vi.waitFor(() => expect(viewers()).toHaveLength(1))
    if (!undoFirst) {
      expect(arrangement.get()).toEqual(resized)
      arrangement.undo()
    }
    expect(arrangement.get()).toEqual(original)
    expect(arrangement.canUndo()).toBe(false)
    arrangement.redo()
    expect(arrangement.get()).toEqual(resized)
    expect(arrangement.canRedo()).toBe(false)
  }
)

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
  const { preview, revision, main, busy, viewers, arrangement } = fixture(
    newProjectHome,
    true
  )
  main.value = ''
  const stop = preview.watchCloud(busy)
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

it('follows a queued prompt before the controller becomes idle', async () => {
  const { write, locked, viewers, busy } = fixture()
  await write('body.kcl', 'first')
  await write('wheel.kcl', 'second')
  expect(locked()).toEqual(['/car/wheel.kcl'])
  expect(viewers()).toHaveLength(1)
  busy.value = false
  await vi.waitFor(() => expect(locked()).toEqual([undefined]))
})

it('ignores a late assembly read from the previous prompt', async () => {
  const { write, groups, readFile, busy, locked } = fixture()
  const read = Promise.withResolvers<Uint8Array>()
  const [entry] = groups.splice(0, 1)
  readFile.mockReturnValue(read.promise)
  await write('body.kcl', 'first')
  busy.value = false
  await vi.waitFor(() => expect(readFile).toHaveBeenCalled())
  busy.value = true
  await write('wheel.kcl', 'second')
  groups.unshift(entry)
  read.resolve(new TextEncoder().encode('assembly'))
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(locked()).toEqual(['/car/wheel.kcl'])
})

it('reuses the assembly pane across turns without replacing the selected wheel', async () => {
  const { write, select, current, locked, viewers, busy } = fixture(homePreview)
  await write('body.kcl', 'first')
  select('wheel.kcl')
  busy.value = false
  await vi.waitFor(() => expect(locked()).toContain('/car/assembly.kcl'))
  const original = viewers()
  busy.value = true
  await write('body.kcl', 'second')
  expect(viewers()).toEqual(original)
  expect(locked()).toContain('/car/body.kcl')
  expect(current()).toBe('wheel.kcl')
})

it('retries the cloud assembly after a part has already appeared', async () => {
  const { preview, main, revision, busy, write, locked, viewers } = fixture(
    newProjectHome,
    true
  )
  vi.useFakeTimers()
  main.value = ''
  const stop = preview.watchCloud(busy)
  try {
    await write('body.kcl')
    busy.value = false
    await vi.runOnlyPendingTimersAsync()
    expect(locked()).toEqual(['/car/body.kcl'])
    const original = viewers()
    main.value = 'geometry'
    revision.value++
    await vi.runOnlyPendingTimersAsync()
    expect(locked()).toEqual([undefined])
    expect(viewers()).toEqual(original)
  } finally {
    stop?.()
    vi.useRealTimers()
  }
})

it('leaves a manually unlocked preview alone on the next turn', async () => {
  const { write, viewers, arrangement, locked } = fixture()
  await write('body.kcl', 'first')
  arrangement.fileLocks.unlock(viewers()[0].id)
  await write('wheel.kcl', 'second')
  expect(locked()).toEqual([undefined])
})

it('reports editor read and group errors and can recover on the next write', async () => {
  const { write, editors, groups, readFile, locked } = fixture()
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    editors.editors.value = [groups[0].editor, groups[2].editor]
    readFile.mockRejectedValueOnce(new Error('file read failed'))
    await write('body.kcl')
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining('file read failed')
    )
    groups.pop()
    editors.createAreaGroup.mockReturnValueOnce(
      new Error('group creation failed')
    )
    await write('wheel.kcl')
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining('group creation failed')
    )
    expect(locked()).toEqual([])
    await write('assembly.kcl')
    expect(locked()).toEqual(['/car/assembly.kcl'])
  } finally {
    log.mockRestore()
  }
})

it('drops prepared writes after the presentation detaches', async () => {
  const { preview, lifetime, busy, viewers } = fixture()
  const reveal = preview.prepare('prompt', busy)
  lifetime.abort()
  await reveal?.([{ path: '/car/body.kcl', contents: 'cube()' }])
  expect(viewers()).toEqual([])
})
