import { runAttachment } from '@src/lib/composer/runAttachment'
import {
  rankCommandSearchResults,
  readCommandPaletteUsage,
  recordCommandPaletteUsage,
} from '@src/lib/commandPaletteUsage'
import type { Command } from '@src/lib/commandTypes'
import { commandKey, sortCommands } from '@src/lib/commandUtils'
import type {
  AttachmentCommand,
  ComposerBehavior,
  ComposerInput,
} from '@src/lib/composer/registry/contract'
import { draftSteps, type Retrieval } from '@src/lib/composer/retrieval'
import { disabled } from '@src/lib/commands/disabled'
export { disabled }
import Fuse from 'fuse.js'

export function commandBehavior(
  options: Command[],
  choose: NonNullable<ComposerInput['commands']>['choose'],
  getSuggestions: () => Retrieval = () => [],
  attachments: readonly AttachmentCommand[] = []
): ComposerBehavior {
  const history = readCommandPaletteUsage()
  const sorted = [...options, ...attachments]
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
    actions: ({ text, surface, attach, insert }) => {
      if (surface !== 'palette' && !text.trim()) return []
      const query = text.replace(/^\//, '')
      const results = query
        ? rankCommandSearchResults(fuse.search(query), history, disabled)
        : sorted
      const suggestions = getSuggestions()
      if (suggestions.length > 1) {
        return draftSteps(suggestions, options, disabled).map(
          ({ part, command, argument }, i) => ({
            id: 'step:' + i,
            label:
              i +
              1 +
              '. ' +
              (command
                ? String(command.displayName || command.name)
                : 'Unresolved step'),
            description:
              'Preview only · ' +
              (argument ? argument.key + ' = ' + argument.value : part),
            disabled: true,
            run: () => false,
          })
        )
      }
      const related = (suggestions[0]?.hits ?? [])
        .map((hit) => options[hit.index])
        .filter(
          (command) =>
            command && !results.includes(command) && !disabled(command)
        )
        .slice(0, 3)
      const combined = [...results, ...related]
      return (surface === 'palette' ? combined : combined.slice(0, 5)).map(
        (command) => ({
          id: 'cmd:' + commandKey(command),
          label: String(command.displayName || command.name),
          explicit: surface === 'conversation' || related.includes(command),
          description: related.includes(command)
            ? 'Suggested · ' + (command.description ?? 'Related command')
            : command.description,
          disabled: disabled(command),
          testId: 'cmd-bar-option',
          run: () => {
            if (disabled(command)) return false
            recordCommandPaletteUsage(command)
            const attachment = attachments.find((item) => item === command)
            if (attachment && attach) {
              return runAttachment(attachment).then((file) => {
                if (file) {
                  attach([file])
                  insert(0, text.length, '')
                }
                return false
              })
            }
            return choose(command) !== 'form' && surface !== 'palette'
          },
        })
      )
    },
  }
}
