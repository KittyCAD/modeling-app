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
import { routerService } from '@src/registry/contracts/router'
import { kclExecutionSettingsService } from '@src/lib/kcl/scene/executionSettingsContract'
import { prepareHomeModelReveal } from '@src/lib/zookeeper/registry/homeModelReveal'

vi.mock('@src/lib/fs-zds', async () => ({
  default: (await import('node:path')).posix,
}))
vi.mock('@src/lang/wasm', () => ({ isKclEmptyOrOnlySettings: () => false }))
vi.mock('@src/lib/kcl/execution/runtime', () => ({
  snapshotHasModelGeometry: async () => true,
}))

function fixture() {
  const projects = createProjectSessionService({
    readFile: vi.fn(),
    writeFile: vi.fn(),
  })
  const tabs = createWorkspaceTabs()
  const path = '/car'
  const entry = 'assembly.kcl'
  const opening = projects.openProject(
    {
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
  const arrangement = createArrangement(newProjectHome, undefined, {
    getItem: () => null,
    setItem: vi.fn(),
  })
  tabs.connectSelection(() => ({
    options: [],
    select: vi.fn(),
    tabId: 'home',
    workspace: newProjectHome,
    arrangement,
  }))
  const router = {
    location: signal({ state: {} }),
    navigate: async (href: string) =>
      select(new URL(href, 'https://app.zoo.dev').searchParams.get('file')!),
  }
  const services = new Map<unknown, unknown>([
    [workspaceTabsService, tabs],
    [routerService, router],
    [projectSourcesService, { capture: async () => ({}) }],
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
      id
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
  return { entry, write, current, viewers, select, arrangement, tabs }
}

it('previews the first part then shows the populated project entry in the same Home viewer', async () => {
  const { entry, write, current, viewers } = fixture()
  await write('body.kcl')
  await vi.waitFor(() => expect(current()).toBe('body.kcl'))
  const preview = viewers()
  expect(preview).toHaveLength(1)
  await write(entry)
  await vi.waitFor(() => expect(current()).toBe(entry))
  expect(viewers()).toEqual(preview)
})

it('keeps a manually selected file', async () => {
  const { entry, write, current, select } = fixture()
  await write('body.kcl')
  select('wheel.kcl')
  await write(entry)
  expect(current()).toBe('wheel.kcl')
})

it('leaves a dismissed viewer closed', async () => {
  const { entry, write, current, viewers, arrangement } = fixture()
  await write('body.kcl')
  arrangement.set(removeArea(arrangement.get(), viewers()[0].id))
  await write(entry)
  expect(viewers()).toHaveLength(0)
  expect(current()).toBe('body.kcl')
})

it('ignores a later prompt and other parts', async () => {
  const { entry, write, current } = fixture()
  await write('body.kcl')
  await write('wheel.kcl')
  await write(entry, 'later')
  expect(current()).toBe('body.kcl')
})

it('handles writes queued before the preview opens', async () => {
  const { entry, write, current, viewers } = fixture()
  await Promise.all([write('body.kcl'), write(entry)])
  expect(current()).toBe(entry)
  expect(viewers()).toHaveLength(1)
})

it('does not navigate back from another tab', async () => {
  const { entry, write, tabs } = fixture()
  await write('body.kcl')
  const pending = write(entry)
  tabs.visitHome('/home')
  await pending
  expect(selectedTab(tabs)?.scope).toBe('global')
})
