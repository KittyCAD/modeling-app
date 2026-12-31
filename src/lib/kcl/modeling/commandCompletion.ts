import { Effect } from 'effect'
import type { KclManager } from '@src/lang/KclManager'
import type { ModelingStateUpdateResult } from '@src/lang/modelingWorkflows'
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

const activeModels = new WeakSet<KclManager>()

export function withModelingCommandCompletion(
  command: Command,
  model: KclManager,
  unavailableReason: () => string | undefined,
  runNative: (name: string, data: unknown) => Promise<ModelingStateUpdateResult>
): Command {
  const actor = command.machineActor
  if (!actor || !completingCommands.has(command.name)) return command

  return {
    ...command,
    operation: {
      prepare: (input) =>
        command.operation.prepare(input).pipe(
          Effect.map(() => {
            const pathAtPrepare = model.path
            const codeAtPrepare = model.code
            return Effect.tryPromise({
              try: async () => {
                const unavailable = unavailableReason()
                if (unavailable) return Promise.reject(new Error(unavailable))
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
                if (activeModels.has(model)) {
                  return Promise.reject(
                    new Error(
                      'Wait for the current modeling command to finish.'
                    )
                  )
                }

                activeModels.add(model)
                try {
                  const receipt = await runNative(command.name, input)
                  if (isCodeTheSame(model.code, codeAtPrepare)) {
                    return Promise.reject(
                      new Error('The command did not change the model.')
                    )
                  }
                  if (!isCodeTheSame(model.code, receipt.committedCode)) {
                    return Promise.reject(
                      new Error(
                        'The model changed while the command was running.'
                      )
                    )
                  }
                  if (!receipt.executionSucceeded) {
                    return Promise.reject(
                      receipt.executionError ??
                        new Error(
                          'The code changed, but the model did not finish executing.'
                        )
                    )
                  }
                  return receipt
                } finally {
                  activeModels.delete(model)
                }
              },
              catch: asError,
            })
          })
        ),
    },
  }
}
