import {
  commandDefinition,
  eligibleArguments,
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
const maximumParameterNames = 32

function editDistance(left: string, right: string): number {
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index)
  for (let leftIndex = 0; leftIndex < left.length; leftIndex++) {
    const current = [leftIndex + 1]
    for (let rightIndex = 0; rightIndex < right.length; rightIndex++) {
      current.push(
        Math.min(
          current[rightIndex] + 1,
          previous[rightIndex + 1] + 1,
          previous[rightIndex] + Number(left[leftIndex] !== right[rightIndex])
        )
      )
    }
    previous = current
  }
  return previous[right.length]
}

function parameterNameParts(name: string): string[] {
  return [
    name.toLowerCase(),
    ...name
      .replace(/([a-z\d])([A-Z])/g, '$1 $2')
      .split(/[^a-z\d]+/i)
      .map((part) => part.toLowerCase()),
  ]
}

function safeParameterTarget(
  requestedName: string,
  proposedName: unknown,
  parameterNames: readonly string[]
): proposedName is string {
  if (typeof proposedName !== 'string') return false
  if (!parameterNames.length) return proposedName === requestedName
  if (!parameterNames.includes(proposedName)) return false
  const exact = parameterNames.filter(
    (name) => name.toLowerCase() === requestedName.toLowerCase()
  )
  if (exact.length) return exact.length === 1 && proposedName === exact[0]
  const requested = requestedName.toLowerCase()
  const maximumDistance = requested.length >= 5 ? 2 : 1
  const plausible = parameterNames.filter((name) =>
    parameterNameParts(name).some(
      (part) =>
        Math.abs(part.length - requested.length) <= maximumDistance &&
        editDistance(requested, part) <= maximumDistance
    )
  )
  return plausible.length === 1 && proposedName === plausible[0]
}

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
    if (
      !definition.evidence.test(input) ||
      !definition.target.test(input) ||
      definition.rejectEvidence?.test(input)
    )
      return false
    if (command === 'Appearance' && /\b(face|edge)\b/i.test(input)) return false
    if (definition.namedTarget && !namedTarget(input)) return false
    if (definition.axisRelation && !requestAxis(input, definition.axisRelation))
      return false
    return eligibleArguments(command, input).some((argument) => {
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
  const definition = commandDefinition(command)
  return (
    hasSelection ||
    definition.namedTarget ||
    definition.unselectedEvidence?.test(input) === true
  )
}

export function interpretLocalModelingResponse(
  input: string,
  responseText: string,
  parameterNames: readonly string[] = []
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
  const argument = eligibleArguments(candidate, input).find(
    (item) => item.name === parameters.argument
  )
  if (!argument) return { status: 'unsupported', reason: unsupportedReason }

  const expectedValue = findRequestValue(input, argument.value)
  const proposedValue = normalizeProposedValue(parameters.value, argument.value)
  if (!expectedValue || proposedValue !== expectedValue)
    return { status: 'unsupported', reason: unsupportedReason }

  const expectedScope = definition.namedTarget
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
    ...(definition.axisRelation === 'around' ? ['axis'] : []),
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
    (definition.axisRelation === 'along' &&
      parameters.argument !== axis?.toLowerCase()) ||
    (definition.axisRelation === 'around' && parameters.axis !== axis) ||
    (definition.namedTarget &&
      (!targetName ||
        !safeParameterTarget(targetName, target.name, parameterNames)))
  )
    return { status: 'unsupported', reason: unsupportedReason }

  return {
    status: 'suggested',
    suggestion: {
      command: candidate,
      argument: parameters.argument,
      expression: proposedValue,
      scope: expectedScope,
      ...(definition.axisRelation === 'around' && axis ? { axis } : {}),
      ...(definition.namedTarget && typeof target.name === 'string'
        ? { targetName: target.name }
        : {}),
    },
  }
}

export async function suggestLocalModelingCommand(
  input: string,
  signal?: AbortSignal,
  onProgress?: (percent: number | undefined) => void,
  parameterNames: readonly string[] = []
): Promise<LocalModelingResult> {
  const candidate = possibleLocalModelingCommands(input)[0]
  if (candidate === 'unsupported')
    return { status: 'unsupported', reason: unsupportedReason }
  const currentParameterNames =
    candidate === 'parameter.edit' ? [...new Set(parameterNames)] : []
  if (
    currentParameterNames.length > maximumParameterNames ||
    currentParameterNames.join(', ').length > 800
  )
    return { status: 'unsupported', reason: unsupportedReason }
  try {
    const { prepareLocalModelingIntent } = await import(
      '@src/lib/localModeling/runtime'
    )
    signal?.throwIfAborted()
    const response = await prepareLocalModelingIntent(
      input,
      signal,
      onProgress,
      currentParameterNames
    )
    signal?.throwIfAborted()
    return interpretLocalModelingResponse(
      input,
      response,
      currentParameterNames
    )
  } catch {
    return {
      status: 'unavailable',
      reason: 'The local model could not run. Check the connection and retry.',
    }
  }
}
