import {
  commandDefinition,
  eligibleArguments,
  type LocalModelingCommand,
  localCommandCatalog,
  namedTarget,
} from '@src/lib/localModeling/catalog'
import { possibleLocalModelingCommands } from '@src/lib/localModeling/command'
import type { LocalModelingModel } from '@src/lib/localModeling/model'
import type { Wllama } from '@wllama/wllama'

function commandSchema(input: string, parameterNames: readonly string[]) {
  return {
    type: 'object',
    properties: {
      command: {
        type: 'string',
        enum: possibleLocalModelingCommands(input, parameterNames),
      },
    },
    required: ['command'],
    additionalProperties: false,
  }
}

function parameterSchema(
  command: LocalModelingCommand,
  input: string,
  parameterNames: readonly string[]
) {
  const definition = commandDefinition(command)
  const extra =
    definition.axisRelation === 'around'
      ? { axis: { type: 'string', enum: ['X', 'Y', 'Z'] } }
      : definition.namedTarget
        ? {
            targetName: parameterNames.length
              ? { type: 'string', enum: [...parameterNames, 'unsupported'] }
              : { type: 'string' },
          }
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
          : command === 'Appearance'
            ? ['selected', 'model']
            : ['selected'],
      },
      ...extra,
    },
    required: ['argument', 'value', 'scope', ...Object.keys(extra)],
    additionalProperties: false,
  }
}

const commandPrompt = `Choose one native CAD command for the user's single-step request. Infer the command from the user's intent, including common paraphrases and misspellings. Target type matters. If the request is unsupported, ambiguous, or asks multiple actions, choose unsupported. Never invent geometry. Available commands:\n${Object.entries(
  localCommandCatalog
)
  .map(
    ([name, definition]) =>
      `- ${name}: ${definition.description} Example: ${definition.example}`
  )
  .join(
    '\n'
  )}\nWhen an available numeric parameter matches a requested dimension such as height, width, or depth, changing that dimension to a value is parameter.edit. Translate changes position only and requires an explicit X, Y, or Z axis; never use it for a dimension change. Examples of unsupported requests: drill a hole; move a part without an axis; multi-step work. Reply using the required JSON schema.`

function parameterPrompt(
  command: LocalModelingCommand,
  parameterNames: readonly string[]
) {
  const definition = commandDefinition(command)
  return `For ${command}: ${definition.parameterGuidance}${parameterNames.length ? ` Available numeric parameters: ${parameterNames.join(', ')}.` : ''} Reply using the required JSON schema.`
}

function classifyCommand(
  model: Wllama,
  input: string,
  parameterNames: readonly string[],
  signal: AbortSignal
) {
  return model.createChatCompletion({
    messages: [
      { role: 'system', content: commandPrompt },
      {
        role: 'user',
        content: `REQUEST: ${input}${namedTarget(input) && parameterNames.length ? `\nAVAILABLE NUMERIC PARAMETERS: ${parameterNames.join(', ')}` : ''}`,
      },
    ],
    temperature: 0,
    max_tokens: 32,
    response_format: {
      type: 'json_schema',
      json_schema: {
        name: 'command',
        schema: commandSchema(input, parameterNames),
        strict: true,
      },
    },
    abortSignal: signal,
  })
}

export async function warmLocalModelingEngine(
  model: Wllama,
  signal: AbortSignal
): Promise<void> {
  signal.throwIfAborted()
  await classifyCommand(model, '__startup_warmup__', [], signal)
  signal.throwIfAborted()
}

export async function prepareLocalModelingIntent(
  localModel: LocalModelingModel,
  input: string,
  signal?: AbortSignal,
  parameterNames: readonly string[] = []
): Promise<string> {
  return localModel.withModel(async (model, activeSignal) => {
    activeSignal.throwIfAborted()
    const classification = await classifyCommand(
      model,
      input,
      parameterNames,
      activeSignal
    )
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
    const namesForCommand = command === 'parameter.edit' ? parameterNames : []
    activeSignal.throwIfAborted()
    const parameters = await model.createChatCompletion({
      messages: [
        {
          role: 'system',
          content: parameterPrompt(command, namesForCommand),
        },
        { role: 'user', content: `COMMAND: ${command}; REQUEST: ${input}` },
      ],
      temperature: 0,
      max_tokens: 72,
      response_format: {
        type: 'json_schema',
        json_schema: {
          name: 'parameters',
          schema: parameterSchema(command, input, namesForCommand),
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
}
