import {
  commandDefinition,
  findRequestValue,
  localCommandCatalog,
  namedTarget,
  normalizeProposedValue,
  requestAxis,
  type LocalModelingCommand,
} from '@src/lib/localModeling/catalog'
import { findOneColor, findOneLength } from '@src/lib/localModeling/values'

export type { LocalModelingCommand } from '@src/lib/localModeling/catalog'

export async function preloadLocalModelingCommand(): Promise<void> {
  const { preloadLocalModelingModel } = await import(
    '@src/lib/localModeling/runtime'
  )
  await preloadLocalModelingModel()
}

export type LocalModelingSuggestion = {
  command: LocalModelingCommand
  argument: string
  expression: string
  scope: 'selected' | 'model' | 'named'
  axis?: 'X' | 'Y' | 'Z'
  targetName?: string
}

export type LocalModelingResult =
  | { status: 'suggested'; suggestion: LocalModelingSuggestion }
  | { status: 'unsupported'; reason: string }
  | { status: 'unavailable'; reason: string }

const unsupportedReason =
  'Describe one supported modeling edit with its target and explicit value.'
const unsafeRequestPattern =
  /\?|^\s*(?:what|how|why|when|where|can|could|should)\b|\b(?:do not|don't|dont|not|never|without|except|then|also|plus|more|less|again|previous|before)\b/i
const otherActionPattern =
  /\b(?:delete|duplicate|copy|hide|show|rename|save|generate|drill|hole|loft|revolve|sweep|mirror|pattern|union|subtract|boolean|render|export|texture|mesh|slot|bolt|sphere|cylinder|circle|groove|draw|measure|measured|measurement|dialog)\b|\band\s+(?:make|set|change|round|fillet|chamfer|bevel|extrude|move|translate|rotate|scale|offset|paint|colou?r|create|delete|remove)\b/i

export function extractExplicitColor(input: string): string | undefined {
  return possibleLocalModelingCommands(input).includes('Appearance')
    ? findOneColor(input)
    : undefined
}

export function extractExplicitDimension(input: string): string | undefined {
  return possibleLocalModelingCommands(input).some(
    (command) => command !== 'Appearance' && command !== 'unsupported'
  )
    ? findOneLength(input)
    : undefined
}

export function possibleLocalModelingCommands(
  input: string
): (LocalModelingCommand | 'unsupported')[] {
  if (
    !input.trim() ||
    input.length > 160 ||
    unsafeRequestPattern.test(input) ||
    otherActionPattern.test(input)
  )
    return ['unsupported']

  const matches = (
    Object.keys(localCommandCatalog) as LocalModelingCommand[]
  ).filter((command) => {
    const definition = commandDefinition(command)
    if (!definition.evidence.test(input) || !definition.target.test(input))
      return false
    if (command === 'Appearance' && /\b(face|edge)\b/i.test(input)) return false
    if (definition.namedTarget && !namedTarget(input)) return false
    if (definition.axisRelation && !requestAxis(input, definition.axisRelation))
      return false
    return definition.arguments.some((argument) => {
      if (argument.evidence && !argument.evidence.test(input)) return false
      return findRequestValue(input, argument.value) !== undefined
    })
  })
  if (matches.length !== 1) return ['unsupported']
  return [...matches, 'unsupported']
}

export function isLocalModelingCandidate(
  input: string,
  hasSelection: boolean
): boolean {
  const command = possibleLocalModelingCommands(input)[0]
  if (command === 'unsupported') return false
  return (
    hasSelection ||
    command === 'parameter.edit' ||
    (command === 'Appearance' && /\bmodel\b/i.test(input)) ||
    (command === 'Appearance' &&
      /\b(opacity|roughness|metalness)\b/i.test(input))
  )
}

export function interpretLocalModelingResponse(
  input: string,
  responseText: string
): LocalModelingResult {
  let parsed: unknown
  try {
    parsed = JSON.parse(responseText)
  } catch {
    return { status: 'unsupported', reason: unsupportedReason }
  }
  if (!parsed || typeof parsed !== 'object')
    return { status: 'unsupported', reason: unsupportedReason }
  const proposal = parsed as Record<string, unknown>
  if (
    Object.keys(proposal).length !== 3 ||
    !proposal.parameters ||
    typeof proposal.parameters !== 'object' ||
    !proposal.target ||
    typeof proposal.target !== 'object'
  )
    return { status: 'unsupported', reason: unsupportedReason }
  const parameters = proposal.parameters as Record<string, unknown>
  const target = proposal.target as Record<string, unknown>
  const candidate = possibleLocalModelingCommands(input)[0]
  if (
    candidate === 'unsupported' ||
    proposal.command !== candidate ||
    typeof parameters.argument !== 'string' ||
    typeof parameters.value !== 'string' ||
    typeof target.scope !== 'string'
  )
    return { status: 'unsupported', reason: unsupportedReason }

  const definition = commandDefinition(candidate)
  const argument = definition.arguments.find(
    (item) => item.name === parameters.argument
  )
  if (!argument || (argument.evidence && !argument.evidence.test(input)))
    return { status: 'unsupported', reason: unsupportedReason }
  if (
    candidate === 'Appearance' &&
    argument.name === 'color' &&
    /\b(backface|metalness|roughness|opacity)\b/i.test(input)
  )
    return { status: 'unsupported', reason: unsupportedReason }
  if (candidate === 'Chamfer' && /\b(angle|asymmetric|second)\b/i.test(input))
    return { status: 'unsupported', reason: unsupportedReason }

  const expectedValue = findRequestValue(input, argument.value)
  const proposedValue = normalizeProposedValue(parameters.value, argument.value)
  if (!expectedValue || proposedValue !== expectedValue)
    return { status: 'unsupported', reason: unsupportedReason }

  const expectedScope =
    candidate === 'parameter.edit'
      ? 'named'
      : candidate === 'Appearance' && /\bmodel\b/i.test(input)
        ? 'model'
        : 'selected'
  const scopeIsSafe =
    target.scope === expectedScope ||
    (candidate === 'Appearance' &&
      expectedScope === 'selected' &&
      target.scope === 'model')
  if (!scopeIsSafe) return { status: 'unsupported', reason: unsupportedReason }

  const axis = definition.axisRelation
    ? requestAxis(input, definition.axisRelation)
    : undefined
  const targetName = definition.namedTarget ? namedTarget(input) : undefined
  const expectedParameterKeys = [
    'argument',
    'value',
    ...(candidate === 'Rotate' ? ['axis'] : []),
  ]
  const expectedTargetKeys = [
    'scope',
    ...(definition.namedTarget ? ['name'] : []),
  ]
  if (
    Object.keys(parameters).length !== expectedParameterKeys.length ||
    !expectedParameterKeys.every((key) => Object.hasOwn(parameters, key)) ||
    Object.keys(target).length !== expectedTargetKeys.length ||
    !expectedTargetKeys.every((key) => Object.hasOwn(target, key)) ||
    (candidate === 'Translate' &&
      parameters.argument !== axis?.toLowerCase()) ||
    (candidate === 'Rotate' && parameters.axis !== axis) ||
    (definition.namedTarget && target.name !== targetName)
  )
    return { status: 'unsupported', reason: unsupportedReason }

  return {
    status: 'suggested',
    suggestion: {
      command: candidate,
      argument: parameters.argument,
      expression: proposedValue,
      scope: expectedScope,
      ...(candidate === 'Rotate' && axis ? { axis } : {}),
      ...(targetName ? { targetName } : {}),
    },
  }
}

export async function suggestLocalModelingCommand(
  input: string,
  signal?: AbortSignal,
  onProgress?: (percent: number | undefined) => void
): Promise<LocalModelingResult> {
  if (possibleLocalModelingCommands(input)[0] === 'unsupported')
    return { status: 'unsupported', reason: unsupportedReason }
  try {
    const { prepareLocalModelingIntent } = await import(
      '@src/lib/localModeling/runtime'
    )
    signal?.throwIfAborted()
    const response = await prepareLocalModelingIntent(input, signal, onProgress)
    signal?.throwIfAborted()
    return interpretLocalModelingResponse(input, response)
  } catch {
    return {
      status: 'unavailable',
      reason: 'The local model could not run. Check the connection and retry.',
    }
  }
}
