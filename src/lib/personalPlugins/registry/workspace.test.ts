import { expect, it } from 'vitest'
import {
  workspaceChoices,
  type WorkspaceCandidate,
} from '@src/lib/workspaces/matching'
import { leaves, validLayout } from '@src/lib/workspaces/layout'
import { pluginWorkspace } from '@src/lib/personalPlugins/registry/workspace'
it('offers the authoring arrangement without claiming unrelated scripts', () => {
  const candidates = pluginWorkspace(true)
  const project = { kind: 'local', path: '/test' } as const
  const choose = (file?: string) =>
    workspaceChoices(candidates, { tab: { scope: 'project', project, file } })
  expect(choose('plain.ts').options).toHaveLength(0)
  expect(choose().options).toHaveLength(1)
  for (const file of ['hello.zds.ts', 'folder/Hello.ZDS.JS']) {
    const selected = choose(file).workspace!
    expect(validLayout(selected.layout)).toBeTruthy()
    expect(leaves(selected.layout).map((leaf) => leaf.areaId)).toEqual([
      'files',
      'editors.code',
      'personalPlugins.builder',
      'ttc',
    ])
  }
})

it('respects the automatic opening preference and keeps explicit choices', () => {
  const [plugins] = pluginWorkspace(true)
  const design: WorkspaceCandidate = {
    workspace: { ...plugins.workspace, id: 'code', label: 'Design' },
  }
  const project = { kind: 'local', path: '/test' } as const
  const context = {
    tab: { scope: 'project', project, file: 'hello.zds.ts' },
  } as const
  const choices = (automatic: boolean, requested?: string, locked = false) =>
    workspaceChoices(
      [design, ...pluginWorkspace(automatic)],
      context,
      requested,
      undefined,
      locked
    )
  expect(choices(true).workspace?.id).toBe('personalPlugins')
  expect(choices(false).workspace?.id).toBe('code')
  expect(choices(true, 'code').workspace?.id).toBe('code')
  expect(choices(false, 'personalPlugins').workspace?.id).toBe(
    'personalPlugins'
  )
  expect(
    choices(true, 'personalPlugins', true).options.map((option) => option.id)
  ).toEqual(['code', 'personalPlugins'])
  expect(
    workspaceChoices([design, ...pluginWorkspace(true)], {
      tab: { scope: 'project', project },
    }).workspace?.id
  ).toBe('code')
})
