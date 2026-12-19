import { Effect } from 'effect'
import type { Command } from '@src/lib/commandTypes'
import { commandKey } from '@src/lib/commandUtils'
import { disabled } from '@src/lib/commands/disabled'
import { argumentHint } from '@src/lib/composer/retrieval'
import type { Macro } from '@src/lib/macros/library'

/** A saved ID is a lookup, never authority to run a command. Capture the
 * target at preview time so a focus change cannot redirect a later step. */
export function planSequence(
  steps: Macro['steps'],
  catalog: () => readonly Command[]
) {
  const resolve = (id: string) => {
    const matches = catalog().filter((c) => commandKey(c) === id)
    return matches.length === 1 ? matches[0] : undefined
  }
  const plan: {
    label: string
    current: () => boolean
    prepare: () => Effect.Effect<Effect.Effect<unknown, Error>, Error>
  }[] = []
  for (const { id, argument } of steps) {
    const command = resolve(id)
    const operation = command?.operation
    const target = operation?.sequenceTarget?.()
    if (
      !command ||
      !operation ||
      !target ||
      disabled(command) ||
      command.needsReview ||
      command.prepare
    )
      return
    if (
      argument &&
      (argumentHint(argument.value, command)?.key !== argument.key ||
        (command.args?.[argument.key]?.hidden !== false &&
          command.args?.[argument.key]?.hidden !== undefined))
    )
      return
    const input = argument ? { [argument.key]: argument.value } : {}
    const label =
      String(command.displayName || command.name) +
      (argument ? ' ' + argument.value : '')
    const current = () =>
      resolve(id) === command &&
      command.operation === operation &&
      !disabled(command) &&
      operation.sequenceTarget?.() === target
    plan.push({ label, current, prepare: () => operation.prepare(input) })
  }
  if (plan.length < 2) return
  return {
    labels: plan.map((step) => step.label),
    execute: Effect.gen(function* () {
      // Decode every step before any side effects. Recheck each target again
      // after async operations, including the last one before it starts.
      const tasks = yield* Effect.forEach(plan, (step, i) =>
        step
          .prepare()
          .pipe(
            Effect.mapError(
              (error) =>
                new Error(
                  'Step ' + (i + 1) + ' (' + step.label + '): ' + error.message
                )
            )
          )
      )
      const stale = plan.findIndex((step) => !step.current())
      if (stale !== -1)
        return yield* Effect.fail(
          new Error(
            'Step ' +
              (stale + 1) +
              ' (' +
              plan[stale].label +
              ') is no longer available.'
          )
        )
      for (const [i, task] of tasks.entries()) {
        const step = plan[i]
        const prefix = 'Step ' + (i + 1) + ' (' + step.label + ')'
        if (!step.current())
          return yield* Effect.fail(
            new Error(prefix + ' is no longer available.')
          )
        yield* task.pipe(
          Effect.mapError((error) => new Error(prefix + ': ' + error.message))
        )
      }
    }),
  }
}
