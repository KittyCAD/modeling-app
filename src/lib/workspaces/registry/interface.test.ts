import { expect, it, vi } from 'vitest'
import {
  createArrangement,
  leaves,
  type Layout,
  validLayout,
} from '@src/lib/workspaces/layout'
import {
  matchesWorkspace,
  resolveWorkspace,
} from '@src/lib/workspaces/matching'
import { area } from '@src/lib/workspaces/presets'
import { presets } from '@src/lib/workspaces/registry'
import { emptyStatus } from '@src/lib/workspaces/status'

vi.mock('@src/lib/boot', () => ({ useApp: vi.fn() }))
vi.mock('@src/lib/wasm_lib_wrapper', () => ({}))

function restore(id: string, defaultVersion: number, root: Layout) {
  const workspace = presets.find((p) => p.workspace.id === id)?.workspace
  if (!workspace) throw new Error('Missing preset ' + id)
  const storage = {
    getItem: () =>
      JSON.stringify({
        version: 4,
        workspace: id,
        defaultVersion,
        root,
        statusBar: { ...emptyStatus, hidden: ['custom-status'] },
      }),
    setItem: vi.fn(),
  }
  const arrangement = createArrangement(workspace, undefined, storage)
  expect(storage.setItem).not.toHaveBeenCalled()
  expect(arrangement.problem.value).toBeUndefined()
  expect(arrangement.statusBar.value.hidden).toEqual(['custom-status'])
  return arrangement
}

it('offers one Interface workspace without changing what opens by default', () => {
  const project = { kind: 'cloud', id: 'example' } as const
  for (const [tab, expected] of [
    [{ scope: 'global' }, 'home.dashboard'],
    [{ scope: 'project', project }, 'project'],
    [{ scope: 'file', file: { project, path: 'notes.md' } }, 'code'],
  ] as const) {
    const choices = presets.filter(
      (p) => matchesWorkspace(p, { tab }) && p.workspace.label === 'Interface'
    )
    expect(choices).toHaveLength(1)
    expect(resolveWorkspace(presets, { tab })?.id).toBe(expected)
    const { layout } = choices[0].workspace
    expect(validLayout(layout, tab.scope)).toBe(true)
    expect(leaves(layout).map((item) => item.areaId)).toEqual([
      'api.playground',
      'api.tokens',
      'api.usage',
    ])
  }
})

it('includes Interface on the Home dashboard', () => {
  const home = presets.find((p) => p.workspace.id === 'home.dashboard')
  const areas = home && leaves(home.workspace.layout).map((item) => item.areaId)
  expect(areas).toContain('interface')
})

it.each([
  {
    id: 'api',
    version: 1,
    sizes: [45, 55],
    ids: ['api.tokens', 'api.usage'],
    added: 'api.playground',
  },
])(
  'upgrades the stock $id split and preserves customized layouts',
  ({ id, version, sizes, ids, added }) => {
    const root: Layout = {
      kind: 'split',
      id,
      direction: 'horizontal',
      sizes,
      children: ids.map((entry) => area(entry, 'global')),
    }
    const current = restore(id, version, root)
    expect(current.get()).toEqual(current.definition.layout)
    expect(leaves(current.get()).map((item) => item.areaId)).toContain(added)
    const resized = { ...root, sizes: [58, 42] }
    expect(restore(id, version, resized).get()).toEqual(resized)
    const custom = {
      ...root,
      children: [
        root.children[1],
        area('mine', 'global', 'api.integrations', true),
      ],
    }
    expect(restore(id, version, custom).get()).toEqual(custom)
  }
)

it.each(['api', 'interface-project', 'interface-file'])(
  'upgrades the prior %s sidebar and keeps its width',
  (id) => {
    const root: Layout = {
      kind: 'split',
      id: 'api',
      direction: 'horizontal',
      sizes: [39, 61],
      children: [
        {
          kind: 'split',
          id: 'api-setup',
          direction: 'vertical',
          sizes: [58, 42],
          children: [
            area('api.integrations', 'global'),
            area('api.tokens', 'global'),
          ],
        },
        {
          kind: 'split',
          id: 'api-activity',
          direction: 'vertical',
          sizes: [72, 28],
          children: [
            area('api.playground', 'global'),
            area('api.usage', 'global'),
          ],
        },
      ],
    }
    const result = restore(id, 2, root)
    expect(result.get()).toEqual({
      ...result.definition.layout,
      sizes: [61, 39],
    })
  }
)

it('preserves a custom reference placement while retiring redundant recipes', () => {
  const reference = area('my-map', 'global', 'api.playground')
  const recipes = area('my-examples', 'global', 'api.recipes')
  const root: Layout = {
    kind: 'split',
    id: 'custom',
    direction: 'vertical',
    sizes: [12, 33, 55],
    children: [recipes, area('mine', 'global', 'api.tokens', true), reference],
  }
  expect(restore('api', 2, root).get()).toEqual({
    ...root,
    sizes: [33, 55],
    children: root.children.slice(1),
  })
  expect(restore('api', 2, recipes).get()).toEqual(
    area('my-examples', 'global', 'api.playground')
  )
})
