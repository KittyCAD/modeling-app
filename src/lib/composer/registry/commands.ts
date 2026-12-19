import Fuse from 'fuse.js'
import {
  rankCommandSearchResults,
  readCommandPaletteUsage,
  recordCommandPaletteUsage,
} from '@src/lib/commandPaletteUsage'
import type { Command } from '@src/lib/commandTypes'
import { sortCommands } from '@src/lib/commandUtils'
import { getActorNextEvents } from '@src/lib/utils'
import type { ComposerBehavior } from '@src/lib/composer/registry/contract'

function disabled(option: Command) {
  return !!(
    option.disabled ||
    ('machineActor' in option &&
      option.machineActor !== undefined &&
      (!getActorNextEvents(option.machineActor.getSnapshot()).includes(
        option.name
      ) ||
        !option.machineActor.getSnapshot().can({ type: option.name })))
  )
}
export function commandBehavior(
  options: Command[],
  choose: (command: Command) => void
): ComposerBehavior {
  const history = readCommandPaletteUsage()
  const sorted = options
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
        (command, i) => ({
          id: 'cmd:' + command.id + ':' + i,
          label: String(command.displayName || command.name),
          description: command.description,
          disabled: disabled(command),
          testId: 'cmd-bar-option',
          run: () => {
            recordCommandPaletteUsage(command)
            choose(command)
            return surface === 'palette' ? false : true
          },
        })
      )
    },
  }
}
