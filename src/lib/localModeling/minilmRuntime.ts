import {
  commandDefinition,
  eligibleArguments,
  findRequestValue,
  localCommandCatalog,
  namedTarget,
  requestAxis,
  type LocalModelingCommand,
} from '@src/lib/localModeling/catalog'
import { possibleLocalModelingCommands } from '@src/lib/localModeling/command'
import {
  loadMiniLM,
  subscribeMiniLMProgress,
} from '@src/lib/localModeling/minilmModel'

export { preloadMiniLM } from '@src/lib/localModeling/minilmModel'

export async function prepareMiniLMIntent(
  input: string,
  signal?: AbortSignal,
  onProgress?: (percent: number | undefined) => void
): Promise<string> {
  const unsubscribe = onProgress
    ? subscribeMiniLMProgress(onProgress)
    : undefined
  try {
    const model = await loadMiniLM()
    signal?.throwIfAborted()
    const embedding = await model.embed(input, {
      pooling: 'mean',
      normalize: true,
    })
    signal?.throwIfAborted()
    const vector = embedding.data as Float32Array
    let bestIndex = -1
    let bestScore = -Infinity
    for (let index = 0; index < model.examples.length; index++) {
      let score = 0
      for (let dimension = 0; dimension < vector.length; dimension++) {
        score +=
          vector[dimension] * model.vectors[index * vector.length + dimension]
      }
      if (score > bestScore) {
        bestScore = score
        bestIndex = index
      }
    }
    const chosen = model.examples[bestIndex]?.[1]
    const eligible = possibleLocalModelingCommands(input)[0]
    if (
      !chosen ||
      chosen !== eligible ||
      !Object.hasOwn(localCommandCatalog, chosen)
    )
      return '{"command":"unsupported"}'
    const command = chosen as LocalModelingCommand
    const definition = commandDefinition(command)
    const axis = definition.axisRelation
      ? requestAxis(input, definition.axisRelation)
      : undefined
    const argument = eligibleArguments(command, input).find(
      (item) =>
        (!axis ||
          definition.axisRelation !== 'along' ||
          item.name === axis.toLowerCase()) &&
        findRequestValue(input, item.value) !== undefined
    )
    if (!argument) return '{"command":"unsupported"}'
    const value = findRequestValue(input, argument.value)
    if (!value) return '{"command":"unsupported"}'
    const targetName = definition.namedTarget ? namedTarget(input) : undefined
    if (definition.namedTarget && !targetName)
      return '{"command":"unsupported"}'
    return JSON.stringify({
      command,
      parameters: {
        argument: argument.name,
        value: argument.value === 'percent' ? `${value}%` : value,
        ...(definition.axisRelation === 'around' ? { axis } : {}),
      },
      target: {
        scope: definition.namedTarget
          ? 'named'
          : command === 'Appearance' && /\bmodel\b/i.test(input)
            ? 'model'
            : 'selected',
        ...(targetName ? { name: targetName } : {}),
      },
    })
  } finally {
    unsubscribe?.()
  }
}
