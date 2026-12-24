import type { Workspace } from '@src/lib/workspaces/layout'
import { area } from '@src/lib/workspaces/presets'
import * as Schema from 'effect/Schema'
import { describe, expect, it } from 'vitest'
import {
  WorkspaceFileRule,
  workspaceChoices,
  type WorkspaceMatchContext,
} from '@src/lib/workspaces/matching'

describe('Workspace file rules', () => {
  const accepts = Schema.is(WorkspaceFileRule)

  it.each(['main.kcl', 'parts/hinge.kcl', '.zoo/settings.json'])(
    'accepts a project-relative path %s',
    (path) => expect(accepts({ kind: 'path', path })).toBe(true)
  )

  it.each([
    '',
    '/main.kcl',
    'C:/main.kcl',
    'file:main.kcl',
    'parts\\main.kcl',
    'a\0b',
    'parts/',
    'parts//a',
    './a',
    'parts/../a',
  ])('rejects ambiguous or non-relative paths (%j)', (path) =>
    expect(accepts({ kind: 'path', path })).toBe(false)
  )
})

it('matches project layouts against the selected file only when a rule requires it', () => {
  const project = { kind: 'cloud' as const, id: 'assembly' }
  const tab = { scope: 'project' as const, project }
  const base: Workspace = {
    id: 'project',
    label: 'Design',
    defaultScope: 'project',
    defaultVersion: 1,
    layout: area('files', 'project'),
  }
  const review: Workspace = {
    ...base,
    id: 'review',
    label: 'Review',
    fileRules: [
      { kind: 'language', id: 'kcl' },
      { kind: 'extension', extension: '.step' },
      { kind: 'path', path: 'parts/notes.md' },
    ],
  }
  const candidates = [{ workspace: base }, { workspace: review }]
  expect(
    workspaceChoices(candidates, { tab, languageId: 'kcl' }, review.id).options
  ).toEqual([base])
  for (const file of ['main.kcl', 'plate.STEP', 'parts/notes.md']) {
    const context = {
      tab: { ...tab, file },
      languageId: file === 'main.kcl' ? 'kcl' : undefined,
    }
    expect(workspaceChoices(candidates, context).workspace).toBe(review)
    expect(workspaceChoices(candidates, context, base.id).workspace).toBe(base)
  }
  expect(
    workspaceChoices(candidates, { tab: { ...tab, file: 'notes.md' } }).options
  ).toEqual([base])
})

it('distinguishes a retained layout when its name has been reused', () => {
  const retained: Workspace = {
    id: 'user.global.first',
    label: 'Workshop',
    defaultScope: 'global',
    defaultVersion: 1,
    layout: area('home.composer', 'global'),
  }
  const saved = {
    ...retained,
    id: 'user.global.second',
    layout: area('home.libraries', 'global'),
  }
  const context = { tab: { scope: 'global' as const } }
  const choices = (items: Workspace[]) =>
    workspaceChoices(
      items.map((workspace) => ({ workspace })),
      context,
      retained.id,
      retained
    )
  expect(choices([]).options).toEqual([retained])
  const { workspace, options } = choices([saved])
  expect(workspace).toBe(retained)
  expect(options).toEqual([
    saved,
    { ...retained, label: 'This tab · Workshop' },
  ])
  expect(retained.label).toBe('Workshop')
  const other = {
    ...saved,
    id: 'user.global.third',
    label: 'This tab · Workshop',
  }
  expect(choices([saved, other]).options.map((item) => item.label)).toEqual([
    'Workshop',
    'This tab · Workshop',
    'This tab (2) · Workshop',
  ])
})

it('keeps the open KCL layout when its rule changes, while new Tabs use the new rule', () => {
  const previous: Workspace = {
    id: 'user.project.review',
    label: 'Review',
    defaultScope: 'project',
    defaultVersion: 1,
    layout: area('code', 'file'),
    fileRules: [{ kind: 'extension', extension: '.kcl' }],
  }
  const revised: Workspace = {
    ...previous,
    fileRules: [{ kind: 'extension', extension: '.step' }],
  }
  const candidates = [{ workspace: revised }]
  const context: WorkspaceMatchContext = {
    tab: {
      scope: 'project',
      project: { kind: 'local', path: '/project' },
      file: 'main.kcl',
    },
  }
  expect(
    workspaceChoices(candidates, context, previous.id, previous).workspace
  ).toBe(previous)
  expect(
    workspaceChoices(candidates, context, revised.id, undefined, true).workspace
  ).toBe(revised)
  expect(
    workspaceChoices(candidates, context, previous.id).workspace
  ).toBeUndefined()
  expect(
    workspaceChoices(
      candidates,
      {
        tab: {
          scope: 'project',
          project: { kind: 'local', path: '/project' },
          file: 'part.step',
        },
      },
      previous.id,
      previous
    ).options
  ).toEqual([revised])
})
