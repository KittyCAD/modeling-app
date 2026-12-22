import { planSequence } from '@src/lib/macros/run'
import Fuse from 'fuse.js'
import { Effect, Schema } from 'effect'
import { defineOperation, operationCommand } from '@src/lib/commands/operation'
import { commandKey } from '@src/lib/commandUtils'
import type { Command } from '@src/lib/commandTypes'
import type {
  ComposerBehavior,
  ComposerInput,
  ComposerAction,
} from '@src/lib/composer/registry/contract'
import { argumentHint } from '@src/lib/composer/retrieval'
import { GLOBAL_COMMAND_SCOPES } from '@src/registry/contracts/commands'
import type { Macro, macroLibrary } from '@src/lib/macros/library'

type Library = ReturnType<typeof macroLibrary>
type Catalog = NonNullable<ComposerInput['commands']>

function saveCommand(
  library: Library,
  steps: Macro['steps'],
  summary: string
): Command {
  const save = defineOperation(
    Schema.Struct({ name: Schema.Trim }),
    ({ name }) =>
      Effect.gen(function* () {
        const macro: Macro = { name, steps, version: 1 }
        const error = yield* Effect.tryPromise({
          try: () => library.save(macro),
          catch: (cause) => new Error('Could not save macro', { cause }),
        })
        if (error) return yield* Effect.fail(error)
        return macro
      })
  )
  return operationCommand(
    {
      name: 'save-macro',
      groupId: 'commands',
      displayName: 'Save as macro',
      submitLabel: 'Save',
      description: summary,
      scopes: GLOBAL_COMMAND_SCOPES,
      needsReview: false,
      args: {
        name: {
          inputType: 'string',
          displayName: 'Macro name',
          required: true,
          description: 'Find saved steps by typing /macro in Composer.',
          validation: async ({ data }) => library.validate(data.name),
        },
      },
    },
    save
  )
}

function sequenceActions(
  steps: Macro['steps'],
  commands: Catalog,
  title: string
): ComposerAction[] {
  const plan = planSequence(
    steps,
    commands.currentOptions ?? (() => commands.options)
  )
  if (!plan) return []
  return [
    {
      id: 'macro:run',
      explicit: true,
      label: 'Run all steps…',
      description: plan.labels.join(' → '),
      run: () => {
        commands.choose(
          operationCommand(
            {
              name: 'run-macro',
              groupId: 'commands',
              displayName: title,
              description: plan.labels.join(' → '),
              submitLabel: 'Run ' + plan.labels.length + ' steps',
              needsReview: false,
              args: {},
              scopes: GLOBAL_COMMAND_SCOPES,
            },
            defineOperation(Schema.Struct({}), () => plan.execute)
          )
        )
        return false
      },
    },
  ]
}

function draftActions(
  library: Library | undefined,
  commands: Catalog
): ComposerAction[] {
  if (commands.steps.length < 2) return []
  const steps: Macro['steps'][number][] = []
  const labels: string[] = []
  for (const step of commands.steps) {
    const { command, argument } = step
    if (!command || commands.disabled(command)) return []
    steps.push({ id: commandKey(command), argument })
    labels.push(
      String(command.displayName || command.name) +
        (argument ? ' ' + argument.value : '')
    )
  }
  const run = sequenceActions(steps, commands, 'Run command sequence')
  if (!library) return run
  return [
    {
      id: 'commands.saveMacro',
      label: 'Save as macro…',
      explicit: true,
      description: 'Keep these steps in your personal library',
      run: () => {
        commands.choose(saveCommand(library, steps, labels.join(' → ')))
        return false
      },
    },
    ...run,
  ]
}

function stepAction(
  step: Macro['steps'][number],
  i: number,
  commands: Catalog,
  surface: ComposerInput['surface']
): ComposerAction {
  const matches = commands.options.filter((c) => commandKey(c) === step.id)
  const command = matches.length === 1 ? matches[0] : undefined
  const hint = step.argument
  const valid =
    command &&
    (!hint ||
      (argumentHint(hint.value, command)?.key === hint.key &&
        command.args?.[hint.key]?.hidden !== true))
  const available = valid && !commands.disabled(command)
  return {
    id: 'macro-step:' + i + ':' + step.id,
    label:
      i + 1 + '. ' + String(command?.displayName || command?.name || step.id),
    explicit: true,
    disabled: !available,
    description: !available
      ? 'Unavailable in this context'
      : hint
        ? hint.key + ' = ' + hint.value
        : 'Run this step',
    run: () => {
      if (!available || commands.disabled(command)) return false
      const result = commands.choose(
        command,
        hint ? { [hint.key]: hint.value } : undefined
      )
      return result !== 'form' && surface !== 'palette'
    },
  }
}

function notice(label: string): ComposerAction[] {
  return [{ id: 'macro:notice', label, disabled: true, run: () => false }]
}
export function macroBehavior(library?: Library): ComposerBehavior {
  return {
    id: 'commands.macros',
    menu({ text, commands, insert, surface, hasFiles }) {
      if (!/^\/macro(?:\s|$)/i.test(text)) return
      if (!library) return notice('Sign in to use personal macros.')
      if (hasFiles || !commands)
        return notice('Open macros without file attachments.')
      const query = text.slice(6).trim()
      const items = library.items.value
      const exact = items.find(
        (m) => m.name.toLowerCase() === query.toLowerCase()
      )
      if (exact) {
        const actions = exact.steps.map((step, i) =>
          stepAction(step, i, commands, surface)
        )
        actions.push(...sequenceActions(exact.steps, commands, exact.name))
        return actions
      }
      const matches = query
        ? new Fuse(items, { keys: ['name'], threshold: 0.35 })
            .search(query)
            .map((r) => r.item)
        : items
      return matches.length
        ? matches.map((m) => openAction(m, text, insert))
        : notice(
            query
              ? 'No matching macros.'
              : 'Save a command sequence to create your first macro.'
          )
    },
    actions({ text, commands, insert }) {
      if (!commands) return []
      if (commands.steps.length) return draftActions(library, commands)
      if (!library) return []
      const query = text.trim().toLowerCase()
      if (!query) return []
      return library.items.value
        .filter(
          (m) => m.name.toLowerCase().includes(query) || query === 'macro'
        )
        .slice(0, 4)
        .map((m) => openAction(m, text, insert))
    },
  }
}
function openAction(
  macro: Macro,
  text: string,
  insert: ComposerInput['insert']
): ComposerAction {
  return {
    id: 'macro:' + macro.name,
    label: 'Macro · ' + macro.name,
    description: macro.steps.length + ' steps',
    explicit: true,
    run: () => {
      insert(0, text.length, '/macro ' + macro.name)
      return false
    },
  }
}
