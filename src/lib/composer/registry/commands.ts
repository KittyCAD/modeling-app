import {
  rankCommandSearchResults,
  readCommandPaletteUsage,
  recordCommandPaletteUsage,
} from '@src/lib/commandPaletteUsage'
import type { Command } from '@src/lib/commandTypes'
import { commandKey, sortCommands } from '@src/lib/commandUtils'
import type { ComposerBehavior } from '@src/lib/composer/registry/contract'
import { disabled } from '@src/lib/commands/disabled'
export { disabled }
import Fuse from 'fuse.js'

export function commandBehavior(
  options: Command[],
  choose: (command: Command) => 'form' | undefined
): ComposerBehavior {
  const history = readCommandPaletteUsage()
  const sorted = [...options]
    .map((command) => ({ command, disabled: disabled(command) }))
    .sort(sortCommands)
    .map((item) => item.command)
  const fuse = new Fuse(sorted, {
    keys: ['displayName', 'name', 'description'],
    threshold: 0.3,
    ignoreLocation: true,
    includeScore: true,
  })
  return {
    id: 'commands',
    actions: ({ text, surface }) => {
      if (surface !== 'palette' && !text.trim()) return []
      const query = text.replace(/^\//, '')
      const results = query
        ? rankCommandSearchResults(fuse.search(query), history, disabled)
        : sorted
      return (surface === 'palette' ? results : results.slice(0, 5)).map(
        (command) => ({
          id: 'cmd:' + commandKey(command),
          label: String(command.displayName || command.name),
          description: command.description,
          disabled: disabled(command),
          testId: 'cmd-bar-option',
          run: () => {
            if (disabled(command)) return false
            recordCommandPaletteUsage(command)
            return choose(command) !== 'form' && surface !== 'palette'
          },
        })
      )
    },
  }
}
