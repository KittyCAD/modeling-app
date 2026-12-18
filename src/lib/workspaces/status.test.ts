import { expect, it } from 'vitest'
import {
  createArrangement,
  leaves,
  type Workspace,
} from '@src/lib/workspaces/layout'
import { area, statusBar } from '@src/lib/workspaces/presets'
import {
  moveArea,
  changeType,
  removeArea,
} from '@src/lib/workspaces/layoutEdits'
import {
  emptyStatus,
  linked,
  populate,
  placeStatus,
  statusKey,
} from '@src/lib/workspaces/status'

const first = area('first', 'global', 'activity', true)
const second = area('second', 'global', 'activity')
const definition: Workspace = {
  id: 'test',
  label: 'Test',
  defaultVersion: 1,
  defaultScope: 'global',
  layout: {
    kind: 'split',
    id: 'root',
    direction: 'horizontal',
    sizes: [1, 1],
    children: [first, second],
  },
}
function memory() {
  const data = new Map<string, string>()
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value)
    },
  }
}

it('reveals the pinned copy, follows it through a swap, and restores it with undo', () => {
  const storage = memory()
  const current = createArrangement(definition, undefined, storage)
  const pin = linked(first, 'activity.unread')
  current.begin()
  current.setStatus(placeStatus(emptyStatus, pin, { side: 'end' }))
  current.set(moveArea(current.get(), first.id, second.id, 'swap'))
  expect(current.statusBar.value.end).toEqual([pin])
  current.revealPlacement(first.id)
  expect(leaves(current.get())).toEqual([
    second,
    { ...first, collapsed: false },
  ])
  current.set(
    changeType(current.get(), first.id, {
      scope: 'global',
      areaId: 'home.welcome',
    })
  )
  expect(current.statusBar.value.end).toEqual([])
  current.undo()
  expect(current.statusBar.value.end).toEqual([pin])
  current.set(removeArea(current.get(), first.id))
  expect(current.statusBar.value.end).toEqual([])
  current.undo()
  current.cancel()
  expect(current.get()).toEqual(definition.layout)
  expect(current.statusBar.value).toEqual(emptyStatus)
})

it('migrates a v3 arrangement and only publishes submitted status changes to future Tabs', () => {
  const storage = memory()
  const key = 'zds.workspace.test'
  const prior = JSON.stringify({
    version: 3,
    workspace: 'test',
    defaultVersion: 1,
    root: second,
  })
  storage.setItem(key, prior)
  const current = createArrangement(definition, undefined, storage)
  expect(current.get()).toEqual(second)
  const next = placeStatus(emptyStatus, linked(second, 'extension.removed'), {
    side: 'start',
  })
  current.begin()
  current.setStatus(next)
  expect(storage.getItem(key)).toBe(prior)
  current.submit()
  const fresh = createArrangement(definition, undefined, storage)
  expect(fresh.statusBar.value).toEqual(next)
  current.undo()
  expect(current.statusBar.value).toEqual(emptyStatus)
  expect(fresh.statusBar.value).toEqual(next)
})

it('moves a contributed item between groups once and keeps hidden items hidden when providers return', () => {
  const initial = populate(emptyStatus, ['settings', 'version'], ['help'])
  const [settings, version] = initial.start
  const moved = placeStatus(initial, settings, {
    side: 'end',
    before: statusKey(initial.end[0]),
  })
  expect(moved.end).toEqual([settings, ...initial.end])
  const hidden = placeStatus(moved, version)
  expect(
    populate(hidden, ['settings', 'version'], ['help', 'new']).start
  ).toEqual([])
  expect(placeStatus(hidden, version, { side: 'start' }).start).toEqual([
    version,
  ])
})

it('places Activity after Environment on new and previously saved default bars', () => {
  const workspace = { ...definition, statusBar }
  const storage = memory()
  const verify = () => {
    const current = createArrangement(workspace, undefined, storage)
    const bar = populate(
      current.statusBar.value,
      ['version', 'environment'],
      ['modeling:screenshot', 'help']
    )
    expect(bar.start).toEqual([
      { kind: 'item', itemId: 'version' },
      { kind: 'item', itemId: 'environment' },
      {
        kind: 'launcher',
        areaType: 'activity',
        companionId: 'activity.unread',
      },
    ])
    expect(bar.end).toEqual([
      { kind: 'item', itemId: 'modeling:screenshot' },
      { kind: 'item', itemId: 'help' },
    ])
  }
  verify()
  storage.setItem(
    'zds.workspace.test',
    JSON.stringify({
      version: 4,
      workspace: 'test',
      defaultVersion: 1,
      root: second,
      statusBar: { start: [], end: statusBar.start, hidden: [] },
    })
  )
  verify()
})

it('keeps an explicitly revealed placement open when it would automatically collapse', () => {
  const current = createArrangement(
    {
      ...definition,
      layout: { ...first, collapsed: false, autoCollapse: true },
    },
    undefined,
    memory()
  )
  current.revealPlacement(first.id)
  expect(leaves(current.get())[0].autoCollapse).toBeUndefined()
  expect(current.reveal.peek()?.placementId).toBe(first.id)
})
