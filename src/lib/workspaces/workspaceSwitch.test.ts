import { signal } from '@preact/signals-core'
import { expect, it, vi } from 'vitest'
import { createArrangement } from '@src/lib/workspaces/layout'
import { area } from '@src/lib/workspaces/presets'
import type { ActiveWorkspace } from '@src/lib/workspaces/tabs'
import { switchWorkspace } from '@src/lib/workspaces/workspaceSwitch'

function setup() {
  const selection = signal<ActiveWorkspace>()
  const workspaces = ['home', 'design', 'manufacture'].map((id) =>
    createArrangement(
      {
        id,
        label: id,
        defaultVersion: 1,
        defaultScope: 'global',
        layout: area(id, 'global'),
      },
      undefined,
      { getItem: () => null, setItem: vi.fn() }
    )
  )
  function visit(id: string, tabId = 'one') {
    const arrangement = workspaces.find((item) => item.definition.id === id)
    if (!arrangement) throw new Error('Unknown Workspace')
    selection.value = {
      tabId,
      workspace: arrangement.definition,
      options: workspaces.map((item) => item.definition),
      arrangement,
      select: (next) => visit(next),
    }
  }
  visit('home')
  const [home, design, manufacture] = workspaces
  return { selection, visit, home, design, manufacture }
}

it('steps through picker and button switches alongside layout edits in order', async () => {
  const { selection, home, design, manufacture } = setup()
  await switchWorkspace(selection, 'home')
  expect(home.canUndo()).toBe(false)
  const custom = area('usage', 'global')
  await switchWorkspace(selection, 'design')
  design.set(custom)
  await switchWorkspace(selection, 'manufacture', { areaId: 'manufacturing' })
  manufacture.undo()
  expect(selection.peek()?.arrangement).toBe(design)
  expect(design.get()).toEqual(custom)
  design.undo()
  expect(design.get()).toEqual(design.definition.layout)
  design.undo()
  expect(selection.peek()?.arrangement).toBe(home)
  expect(home.canUndo()).toBe(false)
  home.redo()
  expect(selection.peek()?.arrangement).toBe(design)
  design.redo()
  expect(design.get()).toEqual(custom)
  design.redo()
  expect(selection.peek()?.arrangement).toBe(manufacture)
  expect(manufacture.canRedo()).toBe(false)
})

it('keeps the switch available if navigation fails or the destination becomes unavailable', async () => {
  const { selection, design, home } = setup()
  const entry = await switchWorkspace(selection, 'design')
  const current = selection.peek()!
  selection.value = { ...current, options: [design.definition] }
  expect(design.canUndo()).toBe(false)
  selection.value = {
    ...current,
    select: async () => {
      selection.value = { ...current, tabId: 'elsewhere' }
    },
  }
  expect(await entry?.undo()).toBe(false)
  expect(home.canRedo()).toBe(false)
  expect(design.canUndo()).toBe(false)
  selection.value = current
  expect(design.canUndo()).toBe(true)
  design.undo()
  expect(selection.peek()?.arrangement).toBe(home)
})

it('waits for the selected route and suppresses duplicate clicks during navigation', async () => {
  const { selection, visit, design, home } = setup()
  await switchWorkspace(selection, 'design')
  const { promise, resolve } = Promise.withResolvers<undefined>()
  const select = vi.fn(() => promise)
  selection.value = { ...selection.peek()!, select }
  design.undo()
  expect(design.canUndo()).toBe(false)
  design.undo()
  expect(select).toHaveBeenCalledOnce()
  expect(home.canRedo()).toBe(false)
  resolve(undefined)
  visit('home')
  await vi.waitFor(() => expect(home.canRedo()).toBe(true))
  home.set(area('usage', 'global'))
  expect(home.canRedo()).toBe(false)
})
