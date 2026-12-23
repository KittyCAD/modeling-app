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

it('keeps the open KCL layout when its rule changes, while new Tabs use the new rule', () => {
  const previous: Workspace = {
    id: 'user.file.review',
    label: 'Review',
    defaultScope: 'file',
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
      scope: 'file',
      file: { project: { kind: 'local', path: '/project' }, path: 'main.kcl' },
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
          scope: 'file',
          file: {
            project: { kind: 'local', path: '/project' },
            path: 'part.step',
          },
        },
      },
      previous.id,
      previous
    ).options
  ).toEqual([revised])
})
