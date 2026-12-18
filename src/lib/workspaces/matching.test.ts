import * as Schema from 'effect/Schema'
import { describe, expect, it } from 'vitest'
import { WorkspaceFileRule } from '@src/lib/workspaces/matching'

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
