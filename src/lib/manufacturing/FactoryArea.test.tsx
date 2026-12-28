import {
  registry,
  seedDraft,
  cloudPart,
} from '@src/lib/manufacturing/FactoryAreaFixtures'
import { projectAreas } from '@src/lib/designAreas/registry'
import { modelingStatusItemsFacet } from '@src/lib/kcl/registry/contract'
import { FactoryShortcut } from '@src/lib/manufacturing/FactoryShortcut'
import {
  authService,
  type AuthRegistryService,
} from '@src/lib/auth/registry/contract'
import { signal } from '@preact/signals-core'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { provide, slot } from 'plankton'
import { onTestFinished, expect, it, vi } from 'vitest'
import workspaces from '@src/lib/workspaces/registry'
import { area } from '@src/lib/workspaces/presets'
import manufacture from '@src/lib/manufacturing/registry'
import { factoryService } from '@src/lib/manufacturing/registry/contract'
import {
  workspaceDefinitionsFacet,
  workspaceAreasFacet,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import {
  areaChoices,
  resolveWorkspace,
  workspaceAreas,
} from '@src/lib/workspaces/matching'
import {
  createArrangement,
  leaves,
  validLayout,
} from '@src/lib/workspaces/layout'
import { emptyStatus } from '@src/lib/workspaces/status'

it('installs one removable Manufacture workspace without taking over file links', async () => {
  const extensions = slot([])
  await registry.configure([projectAreas, extensions])
  const definitions = registry.observe(workspaceDefinitionsFacet)
  const areas = registry.observe(workspaceAreasFacet)
  const project = { kind: 'cloud' as const, id: 'project' }
  for (let i = 0; i < 2; i++) {
    await registry.replace(extensions, manufacture)
    expect(areas.value.map((area) => area.id)).toEqual(['cad', 'manufacturing'])
    for (const id of ['home', 'modeling', 'code']) {
      const available = areaChoices(
        areas.value,
        id === 'home' ? 'global' : 'project',
        []
      ).choices.map(({ id }) => id)
      expect(available).toContain('manufacturing')
      expect(available).toContain('cad')
    }
    const compatible = areaChoices(areas.value, 'project', [])
    expect(compatible.choices.map((item) => item.id)).not.toContain(
      'factory.part'
    )
    expect(compatible.choices.map((item) => item.id)).not.toContain(
      'factory.jobs'
    )
    const home = resolveWorkspace(definitions.value, {
      tab: { scope: 'global' },
    })
    expect(home?.id).toBe('manufacture')
    const projectWorkspace = resolveWorkspace(
      definitions.value,
      {
        tab: { scope: 'project', project },
      },
      'manufacture'
    )
    expect(projectWorkspace).toBe(home)
    const expectedLayout = {
      direction: 'horizontal',
      sizes: [26, 34, 40],
      children: [
        { areaId: 'cad' },
        { areaId: 'viewer', scope: 'file' },
        { areaId: 'manufacturing' },
      ],
    }
    expect(home?.layout).toMatchObject(expectedLayout)
    expect(definitions.value).toHaveLength(1)
    if (!home) throw new Error('Missing Manufacture layout')
    expect(validLayout(home.layout)).toBe(true)
    for (const path of ['main.kcl', 'bracket.STEP', 'README.md']) {
      const tab = { scope: 'project' as const, project, file: path }
      expect(resolveWorkspace(definitions.value, { tab }, 'manufacture')).toBe(
        home
      )
      expect(resolveWorkspace(definitions.value, { tab })).toBeUndefined()
    }
    await registry.replace(extensions, [])
    expect(areas.value.map((area) => area.id)).toEqual(['cad'])
    expect(definitions.value).toEqual([])
    expect(registry.optional(factoryService)).toBeUndefined()
  }
})

it('adds the viewer only to the original saved Manufacture layout', async () => {
  await registry.configure([manufacture])
  const [{ workspace }] = registry.get(workspaceDefinitionsFacet)
  const original = {
    kind: 'split',
    id: 'manufacture',
    direction: 'horizontal',
    sizes: [60, 40],
    children: [area('cad', 'global'), area('manufacturing', 'global')],
  }
  function restore(root: typeof original, removedAreas?: string[]) {
    const storage = {
      getItem: () =>
        JSON.stringify({
          version: 4,
          workspace: workspace.id,
          defaultVersion: 1,
          root,
          removedAreas,
          statusBar: emptyStatus,
        }),
      setItem: vi.fn(),
    }
    const arrangement = createArrangement(workspace, undefined, storage)
    expect(storage.setItem).not.toHaveBeenCalled()
    expect(arrangement.problem.value).toBeUndefined()
    return arrangement.get()
  }
  expect(restore(original)).toEqual(workspace.layout)
  const resized = { ...original, sizes: [48, 52] }
  expect(restore(resized)).toEqual(resized)
  expect(restore(original, ['viewer'])).toEqual(original)
})

it('keeps placed Manufacture panes in saved and shared workspace copies', async () => {
  await registry.configure([manufacture])
  const defs = registry.get(workspaceDefinitionsFacet)
  const areas = registry.get(workspaceAreasFacet)
  for (const { workspace } of defs) {
    const custom = {
      ...workspace,
      id: 'user.' + workspace.defaultScope + '.quote',
    }
    const layout = createArrangement(custom).get()
    for (const copy of [
      custom.id,
      'shared.' + workspace.defaultScope + '.quote',
    ]) {
      const included = areaChoices(
        workspaceAreas(areas, { ...custom, id: copy }),
        workspace.defaultScope,
        []
      ).choices.map((item) => item.id)
      for (const { areaId } of leaves(layout)) {
        if (areas.some((item) => item.id === areaId))
          expect(included).toContain(areaId)
      }
    }
  }
})

it('keeps the Manufacture shortcut in standalone viewers and hides it in the project bar', async () => {
  await registry.configure([workspaces, manufacture])
  expect(registry.get(modelingStatusItemsFacet)).toContainEqual(
    expect.objectContaining({
      id: 'factory.request',
      workspace: 'hidden',
      side: 'end',
      Component: expect.anything(),
    })
  )
  const options = registry
    .get(workspaceDefinitionsFacet)
    .map((item) => item.workspace)
  const select = vi.fn()
  const tabs = registry.required(workspaceTabsService)
  const active = signal('modeling')
  tabs.visitHome('/home', 'home:example', 'start')
  onTestFinished(
    tabs.connectSelection(() => {
      const workspace = options.find((item) => item.id === active.value)!
      return {
        tabId: 'home:example',
        workspace,
        options,
        select,
        arrangement: createArrangement(workspace),
      }
    })
  )
  render(<FactoryShortcut />)
  const shortcut = screen.getByRole('button', {
    name: 'Open Manufacture workspace',
  })
  expect(shortcut).toHaveTextContent('Manufacture')
  fireEvent.click(shortcut)
  expect(select).toHaveBeenCalledWith('manufacture')
  act(() => {
    active.value = 'manufacture'
  })
  expect(screen.queryByRole('button')).toBeNull()
})

it('keeps a quote after editing a profile and releases it for a different user', async () => {
  const user = signal({ id: 'a', name: 'First' })
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ items: [] }))
  )
  await registry.configure([
    manufacture,
    provide(authService, {
      user,
      token: signal('token'),
      isLoggedIn: signal(true),
    } as unknown as AuthRegistryService),
  ])
  const state = registry.required(factoryService)
  const initial = state.peek()
  if (!('account' in initial)) throw new Error('Missing signed-in session')
  const draft = { parts: [cloudPart('main.kcl')] }
  seedDraft(initial.account, draft)
  user.value = { id: 'a', name: 'Edited' }
  expect(state.peek()).toBe(initial)
  expect(initial.account.draft.peek()).toBe(draft)
  user.value = { id: 'b', name: 'Other' }
  expect(state.peek()).not.toBe(initial)
  expect(initial.account.lifetime.aborted).toBe(true)
  expect(initial.account.draft.peek()).toEqual({})
})

it('keeps the draft through credential and membership refresh but drops it on an organization switch', async () => {
  const token = signal('first')
  const loading = signal(false)
  const current = signal<{ id: string; name: string } | undefined>({
    id: 'one',
    name: 'Shop',
  })
  const error = signal<Error | undefined>()
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ items: [] }))
  )
  await registry.configure([
    manufacture,
    provide(authService, {
      user: signal({ id: 'a' }),
      token,
      isLoggedIn: signal(true),
      organization: { current, loading, error },
    } as unknown as AuthRegistryService),
  ])
  const state = registry.required(factoryService)
  const initial = state.peek()
  if (!('account' in initial)) throw new Error('Missing signed-in session')
  const draft = { parts: [cloudPart('main.kcl')] }
  seedDraft(initial.account, draft)
  token.value = 'second'
  loading.value = true
  expect(initial.account.canReplace(draft)).toBe(false)
  current.value = undefined
  expect(state.peek()).toHaveProperty('message')
  error.value = new Error('Offline')
  loading.value = false
  expect(state.peek()).toHaveProperty('message')
  loading.value = true
  error.value = undefined
  current.value = { id: 'one', name: 'New shop name' }
  loading.value = false
  expect(state.peek()).toBe(initial)
  expect(initial.account.draft.peek()).toBe(draft)
  expect(initial.account.canReplace(draft)).toBe(true)
  expect(initial.account.owner).toBe('New shop name')
  expect(initial.account.clientFor(initial.account.lifetime).token).toBe(
    'second'
  )
  current.value = { id: 'two', name: 'Other shop' }
  expect(initial.account.lifetime.aborted).toBe(true)
  expect(initial.account.draft.peek()).toEqual({})
  expect(state.peek()).not.toBe(initial)
})
