import { projectSamplesFacet } from '@src/lib/home/registry/contract'
import { signal } from '@preact/signals-core'
import {
  authService,
  type AuthRegistryService,
} from '@src/lib/auth/registry/contract'
import {
  billingService,
  type BillingRegistryService,
} from '@src/lib/billing/registry/contract'
import { createFileOperationsScheduler } from '@src/lib/fileSystem/scheduler'
import fsZds, { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { createMemoryFileSystem } from '@src/lib/fs-zds/memory'
import type { Navigate } from '@src/lib/navigation/entry'
import { routerService } from '@src/lib/navigation/registry/contract'
import { createNavigationService } from '@src/lib/navigation/registry/service'
import type {
  KclTask,
  PlaygroundBridge,
  WorkshopProjects,
  ZooConnection,
} from '@src/lib/playground/bridge'
import playground from '@src/lib/playground/registry'
import {
  type OpenProjectSession,
  projectSessionService,
} from '@src/lib/projectSession/next/contract'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import type { Project } from '@src/lib/projectSession/next/types'
import { areaPickerGroups } from '@src/lib/workspaces/areaPickerGroups'
import {
  createArrangement,
  leaves,
  updateLayout,
} from '@src/lib/workspaces/layout'
import { changeType } from '@src/lib/workspaces/layoutEdits'
import { areaChoices } from '@src/lib/workspaces/matching'
import { area as placement, designLayout } from '@src/lib/workspaces/presets'
import {
  workspaceAreasFacet,
  workspaceDefinitionsFacet,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import { emptyStatus } from '@src/lib/workspaces/status'
import { createTabActions } from '@src/lib/workspaces/tabActions'
import { createWorkspaceTabs } from '@src/lib/workspaces/tabs'
import {
  areaLookupsFacet,
  zookeeperQuickPromptService,
} from '@src/lib/zookeeper/registry/contract'
import { commandsFacet } from '@src/registry/contracts/commands'
import {
  type FileOperationsRegistryService,
  fileOperationsService,
} from '@src/registry/contracts/fileOperations'
import { act, render, waitFor } from '@testing-library/react'
import { dirname, join, resolve } from 'node:path'
import { plugins, provide, Registry } from 'plankton'
import { Suspense, useEffect } from 'react'
import { assert, expect, it, onTestFinished, vi } from 'vitest'

const mounted = vi.fn<(bridge: PlaygroundBridge) => void>()
const connection = vi.fn<(zoo?: ZooConnection) => void>()
const projectsPanel = vi.fn<(projects?: WorkshopProjects) => void>()
vi.mock('@src/lib/playground/ProjectPlay', () => ({
  default: function Scene({
    bridge,
    workshop,
    zoo,
  }: {
    bridge: PlaygroundBridge
    workshop?: WorkshopProjects
    zoo?: ZooConnection
  }) {
    connection(zoo)
    projectsPanel(workshop)
    useEffect(() => {
      mounted(bridge)
      return bridge.attach({ inspect: vi.fn(), execute: vi.fn() })
    }, [bridge])
    return <div>Scene</div>
  },
}))

async function setup(
  account?: AuthRegistryService,
  files?: FileOperationsRegistryService,
  root = '/camp'
) {
  mounted.mockClear()
  const registry = new Registry()
  onTestFinished(() => registry.dispose())
  const tabs = createWorkspaceTabs()
  const none = () => undefined
  const project = signal<Project>({
    contents: { name: 'Camp', path: root, children: [] },
    metadata: { readWriteAccess: true, title: 'Camp' },
  })
  const lifetime = new AbortController()
  const projects = files && createProjectSessionService(files)
  const router = createNavigationService()
  const actions = createTabActions(tabs, () => router, none, none)
  const navigate = vi.fn<Navigate>((_, options) => options?.onCommit?.())
  onTestFinished(router.connect(navigate))
  const opening: OpenProjectSession = projects?.openProject(project.peek()) ?? {
    signal: lifetime.signal,
    project,
    files: { read: vi.fn(), readBytes: vi.fn(), write: vi.fn() },
  }
  const ask = vi.fn<(prompt: string) => Error | undefined>(() => undefined)
  const forProject = vi.fn((session: OpenProjectSession) =>
    session === opening
      ? { visible: false, reveal: none, ask, startConversation: vi.fn() }
      : undefined
  )
  await registry.configure([
    playground,
    provide(routerService, router),
    ...(projects && files
      ? [
          provide(projectSessionService, projects),
          provide(fileOperationsService, files),
        ]
      : []),
    ...(account
      ? [
          provide(authService, account),
          provide(billingService, {
            send: vi.fn(),
          } as unknown as BillingRegistryService),
        ]
      : []),
    provide(workspaceTabsService, Object.assign(tabs, actions)),
    provide(zookeeperQuickPromptService, {
      forProject,
      attach: vi.fn(),
      openWithDraft: vi.fn(),
      openWithPrompt: vi.fn(),
    }),
  ])
  expect(registry.get(workspaceDefinitionsFacet)[0].workspace.label).toEqual(
    'Play'
  )
  const controller = registry.required(registry.get(plugins)[0].service)
  await controller.enable()
  const { workspace } = registry.get(workspaceDefinitionsFacet)[0]
  const area = registry.get(workspaceAreasFacet)[0]
  assert(area?.scope === 'project')
  tabs.items.value = [{ id: 'A', href: '/camp', scope: 'project', opening }]
  tabs.activeId.value = 'A'
  const arrangement = createArrangement(workspace)
  const openFile = vi.fn()
  const stop = tabs.connectSelection(() => ({
    tabId: 'A',
    workspace,
    options: [workspace],
    select: vi.fn(),
    openFile,
    arrangement,
  }))
  onTestFinished(stop)
  const view = render(
    <Suspense fallback={null}>
      <area.Component opening={opening} />
    </Suspense>
  )
  onTestFinished(view.unmount)
  await waitFor(() => expect(mounted).toHaveBeenCalled(), { timeout: 3500 })
  const bridge = mounted.mock.calls[0][0]
  assert(bridge.requestKcl && bridge.isCurrent)
  return {
    controller,
    ask,
    forProject,
    requestKcl: bridge.requestKcl,
    isCurrent: bridge.isCurrent,
    registry,
    area,
    tabs,
    opening,
    navigate,
    bridge,
    projects,
    arrangement,
    lifetime,
    project,
    openFile,
  }
}

it('keeps the Design side panels when swapping Play for Modeling', async () => {
  const { arrangement } = await setup()
  const rails = leaves(designLayout('project'))
    .filter((item) => item.areaId !== 'viewer')
    .map((item) => ({ ...item, collapsed: true }))
  const before = leaves(arrangement.get())
  expect(before.filter((item) => !item.collapsed)).toEqual([
    placement('playground', 'project'),
  ])
  expect(before.filter((item) => item.collapsed)).toEqual(rails)
  const after = changeType(arrangement.get(), 'playground', {
    areaId: 'kcl.modeling',
    scope: 'file',
  })
  expect(leaves(after).filter((item) => item.collapsed)).toEqual(rails)
})

it('resets the active workspace independently of the area in its center', async () => {
  const { registry } = await setup()
  const { workspace: play } = registry.get(workspaceDefinitionsFacet)[0]
  const design = {
    id: 'modeling',
    label: 'Design',
    defaultScope: 'project',
    defaultVersion: 2,
    layout: designLayout('modeling'),
  } as const
  const saved = new Map<string, string>()
  const storage = {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => saved.set(key, value),
  }
  const open = (workspace: typeof play) =>
    createArrangement(workspace, undefined, storage)
  const game = open(play)
  const model = open(design)
  game.revealPlacement('files')
  game.set(
    changeType(game.get(), 'playground', {
      areaId: 'kcl.modeling',
      scope: 'file',
    })
  )
  model.set(
    changeType(model.get(), 'modeling-scene', {
      areaId: 'playground',
      scope: 'project',
    })
  )
  const edited = game.get()
  const bar = { ...emptyStatus, hidden: ['units'] }
  game.setStatus(bar)
  game.begin()
  game.reset(play)
  expect(game.get()).toEqual(play.layout)
  expect(game.statusBar.value).toEqual(emptyStatus)
  expect(game.canReset(play)).toBe(false)
  game.undo()
  expect(game.get()).toEqual(edited)
  expect(game.statusBar.value).toEqual(bar)
  game.redo()
  expect(game.get()).toEqual(play.layout)
  game.cancel()
  expect(game.get()).toEqual(edited)
  expect(open(play).statusBar.value).toEqual(bar)

  game.begin()
  game.reset(play)
  game.submit()
  expect(open(play).get()).toEqual(play.layout)
  expect(open(play).statusBar.value).toEqual(emptyStatus)
  expect(open(design).get()).toEqual(model.get())
  expect(model.canReset(design)).toBe(true)
  model.reset(design)
  expect(open(design).get()).toEqual(design.layout)
  expect(open(play).get()).toEqual(play.layout)
})

it('restores the missing rails for a saved Modeling placement and keeps the layout writable', async () => {
  const { registry } = await setup()
  const { workspace } = registry.get(workspaceDefinitionsFacet)[0]
  const model = placement('playground', 'file', 'kcl.modeling')
  const old = {
    kind: 'split',
    id: 'playground-workspace',
    direction: 'horizontal',
    sizes: [72, 28],
    children: [model, placement('ttc', 'project', 'ttc', true)],
  }
  const saved = {
    version: 3,
    defaultVersion: 2,
    workspace: 'playground',
    root: old,
  }
  const storage = {
    getItem: () => JSON.stringify(saved),
    setItem: vi.fn(),
  }
  const layout = createArrangement(workspace, undefined, storage)
  expect(layout.problem.value).toBeUndefined()
  expect(leaves(layout.get()).filter((item) => !item.collapsed)).toEqual([
    model,
  ])
  layout.revealPlacement('files')
  expect(leaves(layout.get())).toContainEqual(placement('files', 'project'))
  expect(storage.setItem).toHaveBeenCalledOnce()
  const reopened = createArrangement(workspace, undefined, {
    ...storage,
    getItem: () => storage.setItem.mock.calls[0][1],
  })
  expect(reopened.get()).toEqual(layout.get())
  old.sizes = [60, 40]
  const resized = createArrangement(workspace, undefined, storage)
  expect(resized.get()).toEqual(old)
  expect(resized.problem.value).toBeUndefined()
})

it('offers Play beside Modeling in a project even without an active file', async () => {
  const { registry } = await setup()
  const areas = registry.get(workspaceAreasFacet)
  expect(areaChoices(areas, 'global', []).choices).toEqual([])
  const { choices } = areaChoices(areas, 'project', [])
  expect(
    areaPickerGroups([...choices, { id: 'kcl.modeling', label: 'Modeling' }])
  ).toMatchObject([
    { label: 'Design', options: [{ label: 'Modeling' }, { label: 'Play' }] },
  ])
})

it('uses the project root to switch games even when the titles match', async () => {
  vi.stubGlobal('electron', { playgroundCodex: vi.fn() })
  onTestFinished(() => {
    vi.unstubAllGlobals()
  })
  const { project, isCurrent } = await setup()
  const first = mounted.mock.lastCall?.[0]
  expect(first?.projectRoot).toBe('/camp')
  await act(async () => {
    const original = project.peek()
    project.value = {
      ...original,
      contents: { ...original.contents, path: '/other/camp' },
    }
  })
  const second = mounted.mock.lastCall?.[0]
  expect(second?.projectRoot).toBe('/other/camp')
  expect(second?.projectId).not.toBe(first?.projectId)
  expect(isCurrent()).toBe(false)
  expect(second?.isCurrent?.()).toBe(true)
})

it('returns to the configured model in the same project when Play has no open file', async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  const root = resolve('/play', 'cad')
  const { bridge, project, openFile, tabs } = await setup(
    undefined,
    undefined,
    root
  )
  const path = join(root, 'bracket.kcl')
  await act(async () => {
    const original = project.peek()
    project.value = {
      ...original,
      contents: {
        ...original.contents,
        children: ['main.kcl', 'bracket.kcl'].map((name) => ({
          name,
          path: join(root, name),
          children: null,
        })),
      },
      metadata: { ...original.metadata, defaultFile: 'bracket.kcl' },
    }
  })
  bridge.openModeling?.()
  expect(openFile).toHaveBeenCalledExactlyOnceWith(path, {
    workspace: 'modeling',
  })
  tabs.activeId.value = 'B'
  bridge.openModeling?.()
  expect(openFile).toHaveBeenCalledOnce()
})

it('contributes local projects to Home and respects switching tabs during creation', async () => {
  const playgroundCodex = vi.fn().mockResolvedValue({
    ok: true,
    type: 'example',
    path: '/Zoo/Warehouse 01 (2)',
  })
  vi.stubGlobal('electron', { playgroundCodex })
  onTestFinished(() => {
    vi.unstubAllGlobals()
  })
  const { registry, navigate, tabs } = await setup()
  const samples = registry.get(projectSamplesFacet)
  const warehouse = samples.get('playground.warehouse')
  const lake = samples.get('playground.pinewater')
  assert(warehouse && 'createLocal' in warehouse)
  assert(lake && 'createLocal' in lake)
  await warehouse.createLocal()
  expect(playgroundCodex).toHaveBeenCalledWith({
    type: 'createExample',
    example: 'warehouse',
  })
  const [href] = navigate.mock.calls[0]
  assert(typeof href === 'string')
  const url = new URL(href, 'https://app.zoo.dev')
  expect(decodeURIComponent(url.pathname)).toEqual(
    '/local//Zoo/Warehouse 01 (2)'
  )
  expect(url.searchParams.get('workspace')).toEqual('playground')
  expect(url.searchParams.get('scope')).toEqual('project')
  playgroundCodex.mockResolvedValueOnce({
    ok: false,
    error: 'Library is read-only.',
  })
  expect(await lake.createLocal()).toEqual(new Error('Library is read-only.'))
  const pending = lake.createLocal()
  tabs.activeId.value = 'B'
  await pending
  expect(playgroundCodex).toHaveBeenLastCalledWith({
    type: 'createExample',
    example: 'pinewater',
  })
  expect(navigate).toHaveBeenCalledOnce()
})

it('binds the desktop game to the writable local project and retires it on access loss', async () => {
  vi.stubGlobal('electron', { playgroundCodex: vi.fn() })
  onTestFinished(() => {
    vi.unstubAllGlobals()
  })
  const { project, isCurrent } = await setup()
  expect(mounted.mock.lastCall?.[0].projectRoot).toBe('/camp')
  expect(projectsPanel.mock.lastCall?.[0]).toBeDefined()
  act(() => {
    project.value = {
      ...project.peek(),
      metadata: { ...project.peek().metadata, readWriteAccess: false },
    }
  })
  await waitFor(() =>
    expect(mounted.mock.lastCall?.[0].projectRoot).toBeUndefined()
  )
  expect(isCurrent()).toBe(false)
  expect(projectsPanel.mock.lastCall?.[0]).toBeUndefined()
})

async function setupWorkshop(name = 'camp') {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  const root = resolve('/play', name)
  const memory = createMemoryFileSystem(fsZds)
  await memory.mkdir(root, { recursive: true })
  memory.readFileBounded = async (path) => memory.readFile(path)
  const scheduler = createFileOperationsScheduler(memory)
  onTestFinished(() => scheduler.dispose())
  const dialog = vi.fn(async () => ({
    canceled: true,
    filePaths: [] as string[],
  }))
  vi.stubGlobal('electron', { playgroundCodex: vi.fn(), open: dialog })
  const saved = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => saved.set(key, value),
    removeItem: (key: string) => saved.delete(key),
  })
  onTestFinished(() => {
    vi.unstubAllGlobals()
  })
  const scene = await setup(undefined, scheduler.operations, root)
  const workshop = projectsPanel.mock.lastCall?.[0]
  assert(workshop?.portals)
  async function add(path: string, contents = '// Original') {
    await memory.mkdir(dirname(path), { recursive: true })
    await memory.writeFile(path, new TextEncoder().encode(contents))
  }
  const keyboard = join(root, 'projects', 'diy-macro-keyboard', 'main.kcl')
  const file = resolve('/designs', 'Lake & dock', 'rail #1.KCL')
  return {
    ...scene,
    root,
    workshop,
    portals: workshop.portals,
    memory,
    dialog,
    saved,
    add,
    file,
    keyboard,
  }
}

it('saves a portal only on confirmation and returns to its approach after a Play visit', async () => {
  const { root, portals, dialog, add, saved, navigate, bridge } =
    await setupWorkshop('Warehouse 01')
  const folder = resolve('/projects', 'Other #1 & 2')
  await add(join(folder, 'main.kcl'))
  await add(join(folder, 'play', 'game.ts'))
  dialog.mockResolvedValueOnce({ canceled: false, filePaths: [folder] })
  const picked = await portals.choose()
  assert(picked && !(picked instanceof Error))
  expect(dialog).toHaveBeenCalledWith(
    expect.objectContaining({ properties: ['openDirectory'] })
  )
  expect(picked).toEqual({ title: 'Other #1 & 2', workspace: 'playground' })
  expect(saved.size).toBe(0)
  expect(portals.load('t01')).toBeUndefined()
  expect(portals.save('t01', picked)).toBeUndefined()
  expect([...saved.keys()]).toEqual([
    `zoo.playground.portal:${JSON.stringify([root, 't01'])}`,
  ])
  expect(await portals.choose()).toBeUndefined()
  const displayed = portals.load('t01')
  assert(displayed)
  expect(displayed).toEqual(picked)
  expect(portals.load('t02')).toBeUndefined()
  expect(navigate).not.toHaveBeenCalled()
  expect(await portals.open('t01', displayed)).toBeUndefined()
  const [href, options] = navigate.mock.calls[0]
  assert(typeof href === 'string')
  const url = new URL(href, 'https://app.zoo.dev')
  expect(decodeURIComponent(url.pathname)).toBe('/local/' + folder)
  expect(url.searchParams.get('workspace')).toBe('playground')
  expect(url.searchParams.get('scope')).toBe('project')
  expect(url.searchParams.has('file')).toBe(false)
  expect(options?.state).toEqual({ newWorkspaceTab: 'independent' })
  const resume = vi.fn()
  bridge.attach({ inspect: vi.fn(), execute: vi.fn() }, resume)
  expect(resume).toHaveBeenCalledWith('t01')
  expect(portals.save('t01', undefined)).toBeUndefined()
  expect(saved.size).toBe(0)
  expect(await portals.open('t01', displayed)).toBeInstanceOf(Error)
  expect(navigate).toHaveBeenCalledOnce()
})

it('resolves a named sibling only when opening an existing Play project', async () => {
  const { root, portals, add, memory, saved, navigate } =
    await setupWorkshop('Warehouse 01')
  const name = 'Pinewater Lake'
  const sibling = join(dirname(root), name)
  const stat = vi.spyOn(memory, 'stat')
  for (const invalid of [
    '..',
    '../Other',
    'sub/Other',
    'sub\\Other',
    'Warehouse 01',
    sibling,
  ]) {
    expect(portals.load('t01', invalid)).toBeUndefined()
  }
  const project = portals.load('t01', name)
  assert(project)
  expect(project).toEqual({ title: name, workspace: 'playground' })
  expect(stat).not.toHaveBeenCalled()
  expect(saved.size).toBe(0)
  expect(await portals.open('t01', project)).toBeInstanceOf(Error)
  await add(join(sibling, 'main.kcl'))
  expect(await portals.open('t01', project)).toBeInstanceOf(Error)
  expect(navigate).not.toHaveBeenCalled()
  await add(join(sibling, 'play', 'game.ts'))
  expect(await portals.open('t01', project)).toBeUndefined()
  const [href] = navigate.mock.calls[0]
  assert(typeof href === 'string')
  const url = new URL(href, 'https://app.zoo.dev')
  expect(decodeURIComponent(url.pathname)).toBe('/local/' + sibling)
  expect(url.searchParams.get('workspace')).toBe('playground')
})

it('prefers a manual link and only skips the unlinked sibling for the same portal', async () => {
  const { portals, add, dialog } = await setupWorkshop()
  const name = 'Pinewater Lake'
  const folder = resolve('/designs', 'Foundry')
  await add(join(folder, 'main.kcl'))
  dialog.mockResolvedValueOnce({ canceled: false, filePaths: [folder] })
  const picked = await portals.choose()
  assert(picked && !(picked instanceof Error))
  expect(portals.save('t01', picked, name)).toBeUndefined()
  expect(portals.load('t01', name)).toEqual(picked)
  expect(portals.save('t01', undefined, name)).toBeUndefined()
  expect(portals.load('t01', name)).toBeUndefined()
  expect(portals.load('t02', name)?.title).toBe(name)
  expect(portals.load('t01', 'River')?.title).toBe('River')
  expect(portals.load('t01', name)).toBeUndefined()
})

it('rejects a sibling suggestion changed before or during navigation', async () => {
  const { root, portals, add, navigate } = await setupWorkshop()
  const name = 'Pinewater Lake'
  await add(join(dirname(root), name, 'play', 'game.ts'))
  const project = portals.load('t01', name)
  assert(project)
  const pending = portals.open('t01', project)
  portals.load('t01', 'River')
  expect((await pending)?.message).toMatch(/link changed/)
  expect((await portals.open('t01', project))?.message).toMatch(/link changed/)
  expect(navigate).not.toHaveBeenCalled()
})

it('opens a CAD-only portal in Design and lets the user replace a missing target', async () => {
  const { portals, add, memory, dialog, navigate } = await setupWorkshop()
  const folder = resolve('/projects', 'Foundry')
  const main = join(folder, 'main.kcl')
  await add(main)
  dialog.mockResolvedValueOnce({ canceled: false, filePaths: [folder] })
  const project = await portals.choose()
  assert(project && !(project instanceof Error))
  expect(project).toEqual({ title: 'Foundry', workspace: 'design' })
  expect(portals.save('t02', project)).toBeUndefined()
  expect(await portals.open('t02', project)).toBeUndefined()
  const [href] = navigate.mock.calls[0]
  assert(typeof href === 'string')
  const url = new URL(href, 'https://app.zoo.dev')
  expect(url.searchParams.get('file')).toBe('main.kcl')
  expect(url.searchParams.get('workspace')).toBe('design')
  await memory.rm(main)
  expect(portals.load('t02')).toEqual(project)
  expect(await portals.open('t02', project)).toBeInstanceOf(Error)
  expect(navigate).toHaveBeenCalledOnce()
})

it('rejects untrusted portal links, the hub itself, and a Play folder replaced by a link', async () => {
  const { root, portals, add, memory, dialog, saved, navigate } =
    await setupWorkshop()
  const folder = resolve('/projects', 'Lab')
  const play = join(folder, 'play')
  await add(join(play, 'game.ts'))
  await add(join(root, 'play', 'game.ts'))
  for (const path of [root, 'relative', play]) {
    dialog.mockResolvedValueOnce({ canceled: false, filePaths: [path] })
    expect(await portals.choose()).toBeInstanceOf(Error)
  }
  dialog.mockResolvedValue({ canceled: false, filePaths: [folder] })
  const picked = await portals.choose()
  assert(picked && !(picked instanceof Error))
  expect(portals.save('../other', picked)).toBeInstanceOf(Error)
  expect(portals.save('t03', { ...picked })).toBeInstanceOf(Error)
  expect(saved.size).toBe(0)
  expect(portals.save('t03', picked)).toBeUndefined()
  const stat = memory.stat
  vi.spyOn(memory, 'stat').mockImplementation(async (path, options) => {
    const entry = await stat(path, options)
    return path === play && options?.followSymlinks === false
      ? { ...entry, mode: 0o120777 }
      : entry
  })
  expect(await portals.choose()).toBeInstanceOf(Error)
  expect(await portals.open('t03', picked)).toBeInstanceOf(Error)
  expect(navigate).not.toHaveBeenCalled()
})

it('ignores a portal picker or navigation completed after a tab or link change', async () => {
  const { portals, add, tabs, dialog, navigate, saved } = await setupWorkshop()
  const folder = resolve('/projects', 'Foundry')
  await add(join(folder, 'main.kcl'))
  dialog.mockResolvedValue({ canceled: false, filePaths: [folder] })
  const choosing = portals.choose()
  tabs.activeId.value = 'B'
  expect(await choosing).toBeUndefined()
  tabs.activeId.value = 'A'
  const picked = await portals.choose()
  assert(picked && !(picked instanceof Error))
  expect(portals.save('t01', picked)).toBeUndefined()
  const unlinked = portals.open('t01', picked)
  portals.save('t01', undefined)
  expect(await unlinked).toBeInstanceOf(Error)
  expect(saved.size).toBe(0)
  portals.save('t01', picked)
  const switched = portals.open('t01', picked)
  tabs.activeId.value = 'B'
  expect(portals.load('t01')).toBeUndefined()
  expect(portals.save('t01', undefined)).toBeInstanceOf(Error)
  expect(await switched).toBeInstanceOf(Error)
  expect(navigate).not.toHaveBeenCalled()
})

it('checks the confirmed destination before and after disk access and honors Cancel', async () => {
  const { portals, add, dialog, saved, navigate } = await setupWorkshop()
  const folder = resolve('/projects', 'Foundry')
  const other = resolve('/archive', 'Foundry')
  await add(join(folder, 'main.kcl'))
  await add(join(other, 'main.kcl'))
  dialog.mockResolvedValueOnce({ canceled: false, filePaths: [folder] })
  const picked = await portals.choose()
  assert(picked && !(picked instanceof Error))
  expect(portals.save('t01', picked)).toBeUndefined()
  const displayed = portals.load('t01')
  assert(displayed)
  const [[key, original]] = [...saved]
  const replacement = JSON.stringify({ folder: other, workspace: 'design' })
  saved.set(key, replacement)
  expect((await portals.open('t01', displayed))?.message).toMatch(
    /link changed/
  )
  saved.set(key, original)
  const opening = portals.open('t01', displayed)
  saved.set(key, replacement)
  expect((await opening)?.message).toMatch(/link changed/)
  saved.set(key, original)
  const controller = new AbortController()
  const canceled = portals.open('t01', displayed, controller.signal)
  controller.abort()
  expect(await canceled).toBeInstanceOf(Error)
  expect(navigate).not.toHaveBeenCalled()
})

it('chooses one local KCL entrypoint and opens the original in an independent Design tab', async () => {
  const { workshop, root, add, file, memory, dialog, saved, navigate, bridge } =
    await setupWorkshop()
  await add(file)
  dialog.mockResolvedValueOnce({ canceled: false, filePaths: [file] })
  const chosen = await workshop.choose()
  assert(chosen && !(chosen instanceof Error))
  expect(dialog).toHaveBeenCalledWith(
    expect.objectContaining({
      properties: ['openFile'],
      filters: [{ name: 'KCL files', extensions: ['kcl'] }],
    })
  )
  expect(JSON.parse(JSON.stringify(chosen))).toEqual({
    title: 'Lake & dock',
    file: 'rail #1.KCL',
    keyboard: false,
  })
  expect([...saved]).toEqual([[`zoo.playground.workshop:${root}`, file]])
  expect(navigate).not.toHaveBeenCalled()
  expect(await workshop.choose()).toBeUndefined()
  const restored = await workshop.load()
  assert(restored)
  expect(restored.title).toBe(chosen.title)
  expect(await restored.open()).toBeUndefined()
  expect(navigate).toHaveBeenCalledOnce()
  const [href, options] = navigate.mock.calls[0]
  assert(typeof href === 'string')
  const url = new URL(href, 'https://app.zoo.dev')
  expect(decodeURIComponent(url.pathname)).toBe('/local/' + dirname(file))
  expect(url.searchParams.get('file')).toBe('rail #1.KCL')
  expect(url.searchParams.get('workspace')).toBe('design')
  expect(options?.state).toEqual({ newWorkspaceTab: 'independent' })
  expect(memory.peekText(file)).toBe('// Original')
  const resume = vi.fn()
  bridge.attach({ inspect: vi.fn(), execute: vi.fn() }, resume)
  bridge.attach({ inspect: vi.fn(), execute: vi.fn() }, resume)
  expect(resume).toHaveBeenCalledOnce()
})

it('keeps the building, nested projects and linked station files independent', async () => {
  const { workshop, root, add, dialog, file, navigate, bridge } =
    await setupWorkshop('Hub')
  await add(join(root, 'main.kcl'))
  for (const id of ['m01', 'm02'])
    await add(join(root, 'projects', id, 'main.kcl'))
  expect((await workshop.load('main'))?.title).toBe('Hub')
  const first = await workshop.load('m01')
  assert(first)
  expect(first.title).toBe('m01')
  await add(file)
  dialog.mockResolvedValueOnce({ canceled: false, filePaths: [file] })
  await workshop.choose('m01')
  expect((await workshop.load('m01'))?.file).toBe('rail #1.KCL')
  const second = await workshop.load('m02')
  assert(second)
  expect(second.title).toBe('m02')
  expect(await first.open()).toBeInstanceOf(Error)
  expect(await second.open()).toBeUndefined()
  const [href] = navigate.mock.calls[0]
  assert(typeof href === 'string')
  expect(
    decodeURIComponent(new URL(href, 'https://app.zoo.dev').pathname)
  ).toBe('/local/' + join(root, 'projects', 'm02'))
  const resume = vi.fn()
  bridge.attach({ inspect: vi.fn(), execute: vi.fn() }, resume)
  expect(resume).toHaveBeenCalledWith('m02')
  expect(await workshop.load('../sibling')).toBeUndefined()
  expect(await workshop.choose('C:/other')).toBeInstanceOf(Error)
  expect(dialog).toHaveBeenCalledOnce()
})

it.each(['Pinewater Lake (2)', 'My lake'])(
  'opens the keyboard subproject under %s in Design',
  async (name) => {
    const { workshop, keyboard, add, navigate, saved } =
      await setupWorkshop(name)
    await add(keyboard)
    const project = await workshop.load()
    assert(project)
    expect(await project.open()).toBeUndefined()
    const [href] = navigate.mock.calls[0]
    assert(typeof href === 'string')
    const url = new URL(href, 'https://app.zoo.dev')
    expect(decodeURIComponent(url.pathname)).toBe('/local/' + dirname(keyboard))
    expect(url.searchParams.get('file')).toBe('main.kcl')
    expect(saved.size).toBe(0)
  }
)

it('prefers a remembered selection over the keyboard subproject', async () => {
  const { workshop, file, keyboard, add, dialog, memory, navigate } =
    await setupWorkshop('Pinewater Lake')
  expect(await workshop.load()).toBeUndefined()
  await add(keyboard)
  const example = await workshop.load()
  assert(example)
  expect(example).toMatchObject({
    title: 'DIY Macro Keyboard',
    file: 'main.kcl',
    keyboard: true,
  })
  await add(file)
  dialog.mockResolvedValueOnce({ canceled: false, filePaths: [file] })
  const chosen = await workshop.choose()
  assert(chosen && !(chosen instanceof Error))
  expect((await workshop.load())?.file).toBe('rail #1.KCL')
  expect(await example.open()).toBeInstanceOf(Error)
  await memory.rm(file)
  expect(await chosen.open()).toBeInstanceOf(Error)
  expect(await workshop.load()).toBeUndefined()
  expect(navigate).not.toHaveBeenCalled()
})

it('never loads a keyboard from Documents implicitly or persists invalid files', async () => {
  const { workshop, file, add, dialog, saved } =
    await setupWorkshop('Pinewater Lake')
  await add(
    resolve(
      '/documents',
      'zoo-design-studio-projects',
      'diy-macro-keyboard',
      'main.kcl'
    )
  )
  expect(await workshop.load()).toBeUndefined()
  const other = resolve('/designs', 'notes.txt')
  await add(other)
  for (const path of [other, file, '../other.kcl']) {
    dialog.mockResolvedValueOnce({ canceled: false, filePaths: [path] })
    expect(await workshop.choose()).toBeInstanceOf(Error)
  }
  expect(saved.size).toBe(0)
})

it('rejects a linked projects directory on load and again before opening Design', async () => {
  const { workshop, keyboard, add, root, memory, navigate } =
    await setupWorkshop()
  await add(keyboard)
  const project = await workshop.load()
  assert(project)
  const stat = memory.stat
  vi.spyOn(memory, 'stat').mockImplementation(async (path, options) => {
    const entry = await stat(path, options)
    return path === join(root, 'projects') && options?.followSymlinks === false
      ? { ...entry, mode: 0o120777 }
      : entry
  })
  expect(await project.open()).toBeInstanceOf(Error)
  expect(await workshop.load()).toBeUndefined()
  expect(navigate).not.toHaveBeenCalled()
})

it('rejects late selections and navigation after a Play tab switch', async () => {
  const { workshop, file, add, dialog, saved, tabs, navigate } =
    await setupWorkshop()
  await add(file)
  dialog.mockResolvedValue({ canceled: false, filePaths: [file] })
  const choosing = workshop.choose()
  tabs.activeId.value = 'B'
  expect(await choosing).toBeUndefined()
  expect(saved.size).toBe(0)
  tabs.activeId.value = 'A'
  const selected = await workshop.choose()
  assert(selected && !(selected instanceof Error))
  const opening = selected.open()
  tabs.activeId.value = 'B'
  expect(await opening).toBeInstanceOf(Error)
  expect(navigate).not.toHaveBeenCalled()
})

it('retains the workshop adapter across metadata updates and returns only after committed navigation', async () => {
  const { workshop, file, add, dialog, projects, opening, navigate, bridge } =
    await setupWorkshop()
  await add(file)
  dialog.mockResolvedValueOnce({ canceled: false, filePaths: [file] })
  const selected = await workshop.choose()
  assert(selected && !(selected instanceof Error))
  act(() => projects?.updateMetadata(opening, { title: 'Renamed' }))
  expect(projectsPanel.mock.lastCall?.[0]).toBe(workshop)
  navigate.mockImplementationOnce(() => {})
  expect(await selected.open()).toBeInstanceOf(Error)
  const resume = vi.fn()
  bridge.attach({ inspect: vi.fn(), execute: vi.fn() }, resume)
  expect(resume).not.toHaveBeenCalled()
})

it('reports a disconnected bench without opening Design or showing a placeholder', async () => {
  const { workshop, file, add, dialog, navigate } = await setupWorkshop()
  await add(file)
  dialog.mockResolvedValueOnce({ canceled: false, filePaths: [file] })
  const selected = await workshop.choose()
  assert(selected && !(selected instanceof Error))
  const report = vi.fn()
  const stop = selected.watch(report)
  expect(report).toHaveBeenCalledWith({
    state: 'error',
    message: expect.stringContaining('Sign in'),
  })
  expect(navigate).not.toHaveBeenCalled()
  stop()
})

it('keeps game tools out of the CAD project connection', async () => {
  const { registry, area, forProject, requestKcl } = await setup()
  expect(registry.get(commandsFacet)).toEqual([])
  expect(registry.get(areaLookupsFacet)).toEqual([])
  expect(area.zookeeper).toBeUndefined()
  await requestKcl('test' as KclTask, 'test ramp')
  await requestKcl('generate', '   ')
  expect(forProject).not.toHaveBeenCalled()
})

it('keeps the game mounted across profile changes and retires hosted access on account changes', async () => {
  vi.stubGlobal('electron', { playgroundCodex: vi.fn() })
  onTestFinished(() => {
    vi.unstubAllGlobals()
  })
  const token = signal('first')
  const user = signal({ id: 'one', name: 'Player' })
  const organization = signal({ id: 'org' })
  const { controller } = await setup({
    token,
    user,
    isLoggedIn: signal(true),
    organization: { current: organization },
  } as unknown as AuthRegistryService)
  const read = () => connection.mock.lastCall?.[0]?.agent
  const first = read()
  expect(first?.current()).toBe(true)
  act(() => {
    user.value = { id: 'one', name: 'Updated' }
  })
  expect(read()).toBe(first)
  act(() => {
    organization.value = { id: 'another' }
  })
  expect(first?.current()).toBe(false)
  const second = read()
  expect(second?.current()).toBe(true)
  act(() => {
    token.value = ''
  })
  expect(second?.current()).toBe(false)
  expect(read()).toBeUndefined()
  act(() => {
    token.value = 'second'
  })
  const third = read()
  expect(third?.current()).toBe(true)
  expect(mounted).toHaveBeenCalledOnce()
  await controller.disable()
  expect(third?.current()).toBe(false)
})

it('hands off the approved KCL operation and original text to the active project chat', async () => {
  const { ask, forProject, requestKcl, opening } = await setup()
  for (const task of ['generate', 'import', 'export'] as const) {
    const text = 'Please ' + task + ' the bracket in KCL.'
    expect(await requestKcl(task, text)).toContain('Sent')
    expect(forProject).toHaveBeenLastCalledWith(opening)
    const prompt = ask.mock.lastCall?.[0]
    expect(prompt?.toLowerCase().startsWith(task + ' kcl')).toBe(true)
    expect(prompt?.endsWith(text)).toBe(true)
  }
  expect(ask).toHaveBeenCalledTimes(3)
  ask.mockReturnValueOnce(new Error('Finish your draft first.'))
  expect(await requestKcl('generate', 'Make a bolt in KCL.')).toBe(
    'Finish your draft first.'
  )
  forProject.mockReturnValueOnce(undefined)
  expect(await requestKcl('export', 'Export the bolt.')).toContain('Connect')
  expect(ask).toHaveBeenCalledTimes(4)
})

it('rejects delayed requests after changing the project or disabling Playground', async () => {
  const { tabs, opening, requestKcl, isCurrent, forProject, controller } =
    await setup()
  expect(isCurrent()).toBe(true)
  const initial = tabs.items.value
  tabs.items.value = [
    { id: 'A', href: '/other', scope: 'project', opening: { ...opening } },
  ]
  expect(isCurrent()).toBe(false)
  await requestKcl('generate', 'Make a bolt in KCL.')
  tabs.items.value = initial
  expect(isCurrent()).toBe(true)
  await controller.disable()
  expect(isCurrent()).toBe(false)
  await requestKcl('generate', 'Make a bolt in KCL.')
  expect(forProject).not.toHaveBeenCalled()
})

it('retires the bridge with the opening even before the view unmounts', async () => {
  const { lifetime, isCurrent, forProject, requestKcl } = await setup()
  lifetime.abort()
  expect(isCurrent()).toBe(false)
  await requestKcl('export', 'Export the bolt.')
  expect(forProject).not.toHaveBeenCalled()
})

it('prevents stale game replies and handoffs to hidden and read-only projects', async () => {
  const { isCurrent, requestKcl, arrangement, forProject, project } =
    await setup()
  const layout = arrangement.get()
  arrangement.set(
    updateLayout(layout, 'playground', (item) => ({ ...item, collapsed: true }))
  )
  expect(isCurrent()).toBe(false)
  await requestKcl('import', 'Import bolt.kcl')
  arrangement.set(layout)
  expect(isCurrent()).toBe(true)
  project.value = {
    ...project.peek(),
    metadata: { ...project.peek().metadata, readWriteAccess: false },
  }
  expect(isCurrent()).toBe(false)
  await requestKcl('import', 'Import bolt.kcl')
  expect(forProject).not.toHaveBeenCalled()
})
