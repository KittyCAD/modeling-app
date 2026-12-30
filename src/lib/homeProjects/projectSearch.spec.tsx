import { runCommand } from '@src/lib/commands/operation'
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ListSearch } from '@src/lib/designAreas/ListSearch'
import { useProjectSearchFocus } from '@src/lib/homeProjects/useProjectSearchFocus'
import { projectSearchFocusRequest } from '@src/lib/searchFocusRequests'
import {
  createKeymapItemsFromContributions,
  createKeymapTree,
  HOME_KEYMAP_SCOPE,
  KEYMAP_SCHEMA_VERSION,
  matchKeymapKeystrokes,
  resolveKeymapItems,
} from '@src/registry/contracts/keymap'
import {
  APP_COMMAND_IDS,
  createAppCommands,
} from '@src/registry/extensions/commands/appCommands'
import { defaultKeymap } from '@src/registry/extensions/keymap/defaultKeymap'

function Search() {
  const projectSearchRef = useProjectSearchFocus()
  return (
    <ListSearch
      label="Search projects"
      projectSearchRef={projectSearchRef}
      query=""
      onChange={vi.fn()}
    />
  )
}

afterEach(() => {
  cleanup()
  projectSearchFocusRequest.value = 0
})

it('routes both default Home shortcuts and a user override through the search command', async () => {
  render(<Search />)
  const field = screen.getByRole('searchbox')
  const items = createKeymapItemsFromContributions([defaultKeymap])
  const command = APP_COMMAND_IDS.search.focusProjects
  const commands = createAppCommands(() => undefined)
  const scope = [HOME_KEYMAP_SCOPE]
  const defaults = createKeymapTree(items)
  const remapped = createKeymapTree(
    resolveKeymapItems(items, {
      version: KEYMAP_SCHEMA_VERSION,
      bindings: [{ command, when: scope, keystrokes: ['mod+shift+f'] }],
    })
  )
  for (const chord of ['ctrl+.', 'mod+f']) {
    expect(matchKeymapKeystrokes(remapped, scope, [chord])).not.toMatchObject({
      item: { command },
    })
  }
  for (const [tree, chord] of [
    [defaults, 'ctrl+.'],
    [defaults, 'mod+f'],
    [remapped, 'mod+shift+f'],
  ] as const) {
    field.blur()
    const match = matchKeymapKeystrokes(tree, scope, [chord])
    if (match.type !== 'full') throw new Error('Missing shortcut ' + chord)
    expect(match.item.command).toBe(command)
    await act(async () => {
      const action = commands.find((item) => item.id === match.item.command)
      if (!action) throw new Error('Missing search command')
      await runCommand(action)
    })
    expect(field).toHaveFocus()
  }
})
