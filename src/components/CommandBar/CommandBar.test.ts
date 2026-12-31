import { Registry } from 'plankton'
import { paletteCommands } from '@src/lib/commands/paletteCommands'
import { deferOperation } from '@src/lib/commands/operation'
import { describe, expect, it } from 'vitest'

import {
  getSearchScopes,
  isCommandVisibleInSearch,
  paletteOptions,
} from '@src/components/CommandBar/commandSearchVisibility'
import type { Command } from '@src/lib/commandTypes'
import {
  CODE_EDITOR_FOCUSED_COMMAND_SCOPE,
  DEFAULT_COMMAND_SCOPES,
  GLOBAL_COMMAND_SCOPES,
  MODE_MODELING_COMMAND_SCOPE,
  SETTINGS_COMMAND_SCOPE,
} from '@src/registry/contracts/commands'

function command(overrides: Partial<Command> = {}): Command {
  return {
    name: 'Test command',
    groupId: 'test',
    needsReview: false,
    operation: deferOperation(() => undefined),
    ...overrides,
    scopes: overrides.scopes ?? GLOBAL_COMMAND_SCOPES,
  }
}

it('keeps Modeling commands searchable alongside Code only when offered', () => {
  const code = CODE_EDITOR_FOCUSED_COMMAND_SCOPE
  const modeling = MODE_MODELING_COMMAND_SCOPE
  const search = (...active: string[]) =>
    getSearchScopes(active, DEFAULT_COMMAND_SCOPES)
  expect(search(modeling, code)).toContain(modeling)
  expect(search(modeling, code)).toContain(code)
  expect(search(code)).not.toContain(modeling)
  expect(search(modeling, code, SETTINGS_COMMAND_SCOPE)).not.toContain(modeling)
})

describe('isCommandVisibleInSearch', () => {
  it('shows ordinary commands', () => {
    expect(isCommandVisibleInSearch(command(), false)).toBe(true)
  })

  it('hides commands explicitly hidden from search', () => {
    expect(
      isCommandVisibleInSearch(command({ hideFromSearch: true }), false)
    ).toBe(false)
  })

  it('allows commands with hideFromSearch explicitly false', () => {
    expect(
      isCommandVisibleInSearch(command({ hideFromSearch: false }), false)
    ).toBe(true)
  })

  it('hides commands hidden on both platforms', () => {
    expect(isCommandVisibleInSearch(command({ hide: 'both' }), false)).toBe(
      false
    )
  })

  it('hides web-hidden commands on web', () => {
    expect(isCommandVisibleInSearch(command({ hide: 'web' }), false)).toBe(
      false
    )
  })

  it('shows web-hidden commands on desktop', () => {
    expect(isCommandVisibleInSearch(command({ hide: 'web' }), true)).toBe(true)
  })

  it('hides desktop-hidden commands on desktop', () => {
    expect(isCommandVisibleInSearch(command({ hide: 'desktop' }), true)).toBe(
      false
    )
  })

  it('shows desktop-hidden commands on web', () => {
    expect(isCommandVisibleInSearch(command({ hide: 'desktop' }), false)).toBe(
      true
    )
  })
})

describe('paletteOptions', () => {
  const file = command({ id: 'zds.view.reset', displayName: 'Reset view' })
  const pane = command({
    id: 'kcl.camera.reset',
    replacesInSearch: file.id,
    displayName: 'Reset view',
    scopes: ['pane'],
  })
  const scopes = new Set([...GLOBAL_COMMAND_SCOPES, 'pane'])

  it('prefers the focused camera without deduplicating by display name', () => {
    const other = command({ id: 'other.reset', displayName: 'Reset view' })
    expect(paletteOptions([file, other, pane], scopes)).toEqual([other, pane])
    expect(paletteOptions([pane, file], scopes)).toEqual([pane])
  })

  it('keeps the file action when the pane command is unavailable', () => {
    expect(
      paletteOptions([file, pane], new Set(GLOBAL_COMMAND_SCOPES))
    ).toEqual([file])
    expect(
      paletteOptions([file, { ...pane, hideFromSearch: true }], scopes)
    ).toEqual([file])
    expect(
      paletteOptions([file, { ...pane, disabled: true }], scopes)
    ).toContain(file)
  })
})

it('shows only the available Reset view command in inline Composer', () => {
  const registry = new Registry()
  const file = command({ id: 'zds.view.reset', name: 'Reset view' })
  const pane = command({
    id: 'kcl.camera.reset',
    name: 'Reset camera',
    displayName: 'Reset view',
    replacesInSearch: file.id,
  })
  expect(paletteCommands(registry, [file, pane])).toEqual([pane])
  expect(
    paletteCommands(registry, [file, { ...pane, disabled: true }])
  ).toEqual([file])
})
