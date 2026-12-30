import { signal } from '@preact/signals-core'
import {
  authService,
  type AuthRegistryService,
} from '@src/lib/auth/registry/contract'
import {
  billingService,
  type BillingRegistryService,
} from '@src/lib/billing/registry/contract'
import type {
  KclTask,
  PlaygroundBridge,
  ZooConnection,
} from '@src/lib/playground/bridge'
import playground from '@src/lib/playground/registry'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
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
import { act, render, waitFor } from '@testing-library/react'
import { plugins, provide, Registry } from 'plankton'
import { Suspense, useEffect } from 'react'
import { assert, expect, it, onTestFinished, vi } from 'vitest'

const mounted = vi.fn<(bridge: PlaygroundBridge) => void>()
const connection = vi.fn<(zoo?: ZooConnection) => void>()
vi.mock('@src/lib/playground/Playground', () => ({
  default: function Scene({
    bridge,
    zoo,
  }: {
    bridge: PlaygroundBridge
    zoo?: ZooConnection
  }) {
    connection(zoo)
    useEffect(() => {
      mounted(bridge)
      return bridge.attach({ inspect: vi.fn(), execute: vi.fn() })
    }, [bridge])
    return <div>Scene</div>
  },
}))

async function setup(account?: AuthRegistryService) {
  mounted.mockClear()
  const registry = new Registry()
  onTestFinished(() => registry.dispose())
  const tabs = createWorkspaceTabs()
  const none = () => undefined
  const actions = createTabActions(tabs, none, none, none)
  const project = signal<Project>({
    contents: { name: 'Camp', path: '/camp', children: [] },
    metadata: { readWriteAccess: true, title: 'Camp' },
  })
  const lifetime = new AbortController()
  const opening: OpenProjectSession = {
    signal: lifetime.signal,
    project,
    files: { read: vi.fn(), readBytes: vi.fn(), write: vi.fn() },
  }
  const ask = vi.fn<(prompt: string) => Error | undefined>(() => undefined)
  const forProject = vi.fn((session: OpenProjectSession) =>
    session === opening ? { visible: false, reveal: none, ask } : undefined
  )
  await registry.configure([
    playground,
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
  const stop = tabs.connectSelection(() => ({
    tabId: 'A',
    workspace,
    options: [workspace],
    select: vi.fn(),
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
    arrangement,
    lifetime,
    project,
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

it('binds the desktop game to the writable local project and retires it on access loss', async () => {
  vi.stubGlobal('electron', { playgroundCodex: vi.fn() })
  onTestFinished(() => {
    vi.unstubAllGlobals()
  })
  const { project, isCurrent } = await setup()
  expect(mounted.mock.lastCall?.[0].projectRoot).toBe('/camp')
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
