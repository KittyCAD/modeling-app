import {
  commandDefinition,
  eligibleArguments,
  localCommandCatalog,
  type LocalModelingCommand,
} from '@src/lib/localModeling/catalog'
import { possibleLocalModelingCommands } from '@src/lib/localModeling/command'
import {
  subscribeModelProgress,
  withLocalModelingModel,
} from '@src/lib/localModeling/model'

export { preloadLocalModelingModel } from '@src/lib/localModeling/model'

function commandSchema(input: string) {
  return {
    type: 'object',
    properties: {
      command: {
        type: 'string',
        enum: possibleLocalModelingCommands(input),
      },
    },
    required: ['command'],
    additionalProperties: false,
  }
}

function parameterSchema(command: LocalModelingCommand, input: string) {
  const definition = commandDefinition(command)
  const extra =
    definition.axisRelation === 'around'
      ? { axis: { type: 'string', enum: ['X', 'Y', 'Z'] } }
      : definition.namedTarget
        ? { targetName: { type: 'string' } }
        : {}
  return {
    type: 'object',
    properties: {
      argument: {
        type: 'string',
        enum: eligibleArguments(command, input).map(
          (argument) => argument.name
        ),
      },
      value: { type: 'string' },
      scope: {
        type: 'string',
        enum: definition.namedTarget
          ? ['named']
          : command === 'Appearance' && /\bmodel\b/i.test(input)
            ? ['model']
            : ['selected'],
      },
      ...extra,
    },
    required: ['argument', 'value', 'scope', ...Object.keys(extra)],
    additionalProperties: false,
  }
}

const commandPrompt = `Choose one native CAD command for the user's single-step request. Target type matters. If the request is unsupported, ambiguous, or asks multiple actions, choose unsupported. Never invent geometry. Available commands:\n${Object.entries(
  localCommandCatalog
)
  .map(
    ([name, definition]) =>
      `- ${name}: ${definition.description} Example: ${definition.example}`
  )
  .join(
    '\n'
  )}\nExamples of unsupported requests: drill a hole; move a part without an axis; change a sketch width; multi-step work. Reply using the required JSON schema.`

function parameterPrompt(command: LocalModelingCommand) {
  const definition = commandDefinition(command)
  return `For ${command}: ${definition.parameterGuidance} Reply using the required JSON schema.`
}

export async function prepareLocalModelingIntent(
  input: string,
  signal?: AbortSignal,
  onProgress?: (percent: number | undefined) => void
): Promise<string> {
  const unsubscribe = onProgress
    ? subscribeModelProgress(onProgress)
    : undefined
  try {
    return await withLocalModelingModel(async (model, activeSignal) => {
      activeSignal.throwIfAborted()
      const classification = await model.createChatCompletion({
        messages: [
          { role: 'system', content: commandPrompt },
          {
            role: 'user',
            content: `REQUEST: ${input}\nChoose one: ${possibleLocalModelingCommands(input).join(', ')}.`,
          },
        ],
        temperature: 0,
        max_tokens: 32,
        response_format: {
          type: 'json_schema',
          json_schema: {
            name: 'command',
            schema: commandSchema(input),
            strict: true,
          },
        },
        abortSignal: activeSignal,
      })
      const commandText = classification.choices[0]?.message.content ?? ''
      let parsedCommand: unknown
      try {
        parsedCommand = JSON.parse(commandText)
      } catch {
        return ''
      }
      if (
        !parsedCommand ||
        typeof parsedCommand !== 'object' ||
        Object.keys(parsedCommand).length !== 1 ||
        !('command' in parsedCommand) ||
        typeof parsedCommand.command !== 'string'
      )
        return ''
      if (parsedCommand.command === 'unsupported') return commandText
      if (!Object.hasOwn(localCommandCatalog, parsedCommand.command)) return ''
      const command = parsedCommand.command as LocalModelingCommand
      activeSignal.throwIfAborted()
      const parameters = await model.createChatCompletion({
        messages: [
          { role: 'system', content: parameterPrompt(command) },
          { role: 'user', content: `COMMAND: ${command}; REQUEST: ${input}` },
        ],
        temperature: 0,
        max_tokens: 72,
        response_format: {
          type: 'json_schema',
          json_schema: {
            name: 'parameters',
            schema: parameterSchema(command, input),
            strict: true,
          },
        },
        abortSignal: activeSignal,
      })
      const parameterText = parameters.choices[0]?.message.content ?? ''
      let parsedParameters: unknown
      try {
        parsedParameters = JSON.parse(parameterText)
      } catch {
        return ''
      }
      if (!parsedParameters || typeof parsedParameters !== 'object') return ''
      const proposal = parsedParameters as Record<string, unknown>
      const definition = commandDefinition(command)
      const keys = [
        'argument',
        'value',
        'scope',
        ...(definition.axisRelation === 'around' ? ['axis'] : []),
        ...(definition.namedTarget ? ['targetName'] : []),
      ]
      if (
        Object.keys(proposal).length !== keys.length ||
        !keys.every((key) => Object.hasOwn(proposal, key))
      )
        return ''
      return JSON.stringify({
        command,
        parameters: {
          argument: proposal.argument,
          value: proposal.value,
          ...(definition.axisRelation === 'around'
            ? { axis: proposal.axis }
            : {}),
        },
        target: {
          scope: proposal.scope,
          ...(definition.namedTarget ? { name: proposal.targetName } : {}),
        },
      })
    }, signal)
  } finally {
    unsubscribe?.()
  }
}
