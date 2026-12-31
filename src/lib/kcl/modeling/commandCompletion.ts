import { Effect } from 'effect'
import { waitFor, type AnyActorRef } from 'xstate'
import type { KclManager } from '@src/lang/KclManager'
import { isCodeTheSame } from '@src/lib/codeEditor'
import type { Command } from '@src/lib/commandTypes'
import { asError } from '@src/lib/commands/operation'

const completingCommands = new Set([
  'Fillet',
  'Shell',
  'Extrude',
  'Appearance',
  'Chamfer',
  'Offset plane',
  'Translate',
  'Rotate',
  'Scale',
])

/** Give the palette and local callers the same completed KCL result. */
export function withModelingCommandCompletion(
  command: Command,
  model: KclManager,
  unavailableReason: () => string | undefined
): Command {
  const actor = command.machineActor
  if (!actor || !completingCommands.has(command.name)) {
    return command
  }
  const native = command.operation
  const applyingState = `Applying ${command.name.toLowerCase()}`

  return {
    ...command,
    operation: {
      prepare: (input) =>
        native.prepare(input).pipe(
          Effect.map((execute) => {
            const pathAtPrepare = model.path
            const codeAtPrepare = model.code
            return Effect.tryPromise({
              try: async () => {
                const unavailable = unavailableReason()
                if (unavailable) {
                  return Promise.reject(new Error(unavailable))
                }
                if (
                  model.path !== pathAtPrepare ||
                  !isCodeTheSame(model.code, codeAtPrepare)
                ) {
                  return Promise.reject(
                    new Error(
                      'The model changed before this command could run. Retry it.'
                    )
                  )
                }
                if (!actor.getSnapshot().can({ type: command.name })) {
                  return Promise.reject(
                    new Error(
                      'That modeling command is unavailable in the current context.'
                    )
                  )
                }

                const before = model.code
                const waitController = new AbortController()
                const completed = waitFor(
                  actor,
                  (state) => state.matches(applyingState),
                  { signal: waitController.signal, timeout: 10_000 }
                ).then(async (applying) => {
                  const invoked = Object.values(applying.children)[0] as
                    | AnyActorRef
                    | undefined
                  if (!invoked) {
                    return Promise.reject(
                      new Error('The modeling command did not start.')
                    )
                  }
                  const outcome = await waitFor(
                    invoked,
                    (state) =>
                      state.status === 'done' ||
                      state.status === 'error' ||
                      state.status === 'stopped',
                    { signal: waitController.signal, timeout: 120_000 }
                  )
                  if (outcome.status === 'error') {
                    return Promise.reject(asError(outcome.error))
                  }
                  if (outcome.status !== 'done') {
                    return Promise.reject(
                      new Error(
                        'The modeling command stopped before completion.'
                      )
                    )
                  }
                  await waitFor(actor, (state) => state.matches('idle'), {
                    signal: waitController.signal,
                    timeout: 10_000,
                  })
                })
                void completed.catch(() => undefined)
                try {
                  const result = await Effect.runPromise(execute)
                  await completed
                  if (isCodeTheSame(model.code, before)) {
                    return Promise.reject(
                      new Error('The command did not change the model.')
                    )
                  }
                  if (!isCodeTheSame(model.code, model.lastSuccessfulCode)) {
                    return Promise.reject(
                      new Error(
                        'The code changed, but the model did not finish executing.'
                      )
                    )
                  }
                  return result
                } finally {
                  waitController.abort()
                }
              },
              catch: asError,
            })
          })
        ),
    },
  }
}
