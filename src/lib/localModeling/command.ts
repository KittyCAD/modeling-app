import {
  commandDefinition,
  eligibleArguments,
  findRequestValue,
  type LocalModelingCommand,
  localCommandCatalog,
  namedTarget,
  normalizeProposedValue,
  requestAxis,
} from '@src/lib/localModeling/catalog'
import type { LocalModelingModel } from '@src/lib/localModeling/model'

export type { LocalModelingCommand } from '@src/lib/localModeling/catalog'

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
const questionOrCompoundPattern =
  /^\s*(?:what|how|why|when|where|should|i have|i want)\b|\?[\s\S]*\S|\.\s+\S|\bmax(?:imum)?\s+possible\b|\bas\b[^.!?;\n]{0,60}\bas\s+possible\b/i
const unsafeQualifierPattern =
  /\b(?:do not|don't|dont|not|never|except|skip|unless|even if|then|also|plus|more|less|again|previous|before|rounder|smoother|thinner|thicker|wider|narrower|taller|shorter|larger|smaller|only|avoid|avoiding)\b/i
const ambiguousDirectionPattern =
  /\b(?:left|right|backward|forwards?|clockwise|counterclockwise|anticlockwise)\b|\b(?:move|translate|shift|rotate)\b[^.!?;\n]{0,100}\b(?:up|down)\b/i
const ambiguousSignPattern =
  /(?:[−–—]\s*|-\s+|\b(?:minus|negative)\s+)(?:\d|\.\d)/i
const multipleActionPattern =
  /\band\s+(?:add|extend|make|set|change|round|fillet|chamfer|bevel|extrude|move|translate|rotate|scale|offset|paint|colou?r|create|delete|remove)\b|\b(?:round|fillet|chamfer|bevel|extrude|move|translate|rotate|scale|offset|paint)\b.*\band\s+(?:hollow|shell)\b/i
const otherActionPattern =
  /\b(?:delete|duplicate|copy|hide|show|rename|save|generate|drill|hole|loft|revolve|sweep|mirror|pattern|union|subtract|boolean|render|export|print|texture|mesh|slot|bolt|sphere|cylinder|circle|groove|draw|trim|measure|measured|measurement|dialog|layers?|realistic|red[ei]sign)\b|\b(?:full\s+cad|shape\s+like|another\s+version)\b/i
const newObjectPattern =
  /\b(?:make|create|build|design)\s+(?:a|an|new)\s+(?:\w+\s+){0,2}(?:cube|box|cylinder|sphere|model|part|shape|object)\b/i
const colorMentionPattern =
  /#[0-9a-f]{6}\b|\b(?:black|blue|cyan|gr[ae]y|green|magenta|orange|pink|purple|red|white|yellow)\b/i
const explicitColorActionPattern =
  /^\s*(?:(?:please|can you|could you)\s+)?(?:paint|colou?r|recolou?r|tint|shade)\b|\b(?:set|change|update)\b[^.!?;\n]{0,80}\bcolou?r\b/i
const directColorTargetPattern =
  /\b(?:make|turn|set|change)\b[^.!?;\n]{0,80}\b(?:it|this|that|models?|bod(?:y|ies)|parts?|solids?|objects?)\b/i
const colorValuePattern =
  /#[0-9a-f]{6}\b|\b(?:black|blue|cyan|gr[ae]y|green|magenta|orange|pink|purple|red|white|yellow)\b/gi
const explicitCommands: Partial<Record<LocalModelingCommand, RegExp>> = {
  Fillet: /\b(?:fillet|round)\b/i,
  Shell: /\bhollow\b|\bshell\s+(?:this|the|selected|body|part|solid)\b/i,
  Extrude: /\b(?:extrude|extrusion)\b/i,
  Appearance:
    /\b(?:colou?r|paint|backface|metalness|roughness|opacity|opasity)\b/i,
  Chamfer: /\b(?:chamfer|bevel)\b/i,
  'Offset plane': /\boffset\b/i,
  Translate: /\b(?:move|translate|shift)\b/i,
  Rotate: /\brotate\b/i,
  Scale: /\bscale\b/i,
}
const maximumParameterNames = 32

function isUnsafeRequest(input: string): boolean {
  return (
    questionOrCompoundPattern.test(input) ||
    unsafeQualifierPattern.test(input) ||
    ambiguousDirectionPattern.test(input) ||
    ambiguousSignPattern.test(input)
  )
}

function hasColorEditAction(input: string): boolean {
  if (explicitColorActionPattern.test(input)) return true
  const action = directColorTargetPattern.exec(input)
  if (!action) return false
  const afterTarget = input.slice(action.index + action[0].length)
  return [...afterTarget.matchAll(colorValuePattern)].some((match) =>
    /^\s*(?:$|[.!?;]|and\b|without\b)/i.test(
      afterTarget.slice(match.index + match[0].length)
    )
  )
}

function conflictsWithExplicitCommand(
  input: string,
  proposed: LocalModelingCommand
): boolean {
  return Object.entries(explicitCommands).some(
    ([command, pattern]) => command !== proposed && pattern?.test(input)
  )
}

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
  if (!parameterNames.length) return false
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

export function isLocalModelingCandidate(input: string): boolean {
  return input.trim().length > 0 && input.length <= 320
}

export function possibleLocalModelingCommands(
  input: string,
  parameterNames: readonly string[] = []
): (LocalModelingCommand | 'unsupported')[] {
  if (
    !isLocalModelingCandidate(input) ||
    isUnsafeRequest(input) ||
    otherActionPattern.test(input) ||
    newObjectPattern.test(input) ||
    multipleActionPattern.test(input)
  )
    return ['unsupported']
  const matchingValueType = (
    Object.keys(localCommandCatalog) as LocalModelingCommand[]
  ).filter((command) => {
    const definition = commandDefinition(command)
    return (
      (command !== 'parameter.edit' || parameterNames.length > 0) &&
      definition.target.test(input) &&
      (!definition.action || definition.action.test(input)) &&
      (!definition.evidence || definition.evidence.test(input)) &&
      (!definition.rejectEvidence || !definition.rejectEvidence.test(input)) &&
      (command !== 'Appearance' ||
        findRequestValue(input, 'color') === undefined ||
        hasColorEditAction(input)) &&
      (!definition.axisRelation ||
        requestAxis(input, definition.axisRelation) !== undefined) &&
      eligibleArguments(command, input).some(
        (argument) => findRequestValue(input, argument.value) !== undefined
      )
    )
  })
  if (commandDefinition('Fillet').target.test(input)) {
    const round = /\b(?:fillet|round(?:ed|ing|over)?|radius)\b/i.test(input)
    const bevel = /\b(?:chamfer|bevel(?:ed|ing)?)\b/i.test(input)
    if (round && bevel) return ['unsupported']
    if (round)
      return [
        ...matchingValueType.filter((command) => command === 'Fillet'),
        'unsupported',
      ]
    if (bevel)
      return [
        ...matchingValueType.filter((command) => command === 'Chamfer'),
        'unsupported',
      ]
  }
  return [...matchingValueType, 'unsupported']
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
  const candidate = proposal.command
  if (
    !possibleLocalModelingCommands(input, parameterNames).includes(
      candidate as LocalModelingCommand
    ) ||
    isUnsafeRequest(input) ||
    otherActionPattern.test(input) ||
    newObjectPattern.test(input) ||
    multipleActionPattern.test(input) ||
    typeof candidate !== 'string' ||
    !Object.hasOwn(localCommandCatalog, candidate) ||
    typeof parameters.argument !== 'string' ||
    typeof parameters.value !== 'string' ||
    typeof target.scope !== 'string'
  )
    return { status: 'unsupported', reason: unsupportedReason }

  const command = candidate as LocalModelingCommand
  const definition = commandDefinition(command)
  if (
    definition.rejectEvidence?.test(input) ||
    (definition.action && !definition.action.test(input)) ||
    (definition.evidence && !definition.evidence.test(input)) ||
    !definition.target.test(input) ||
    conflictsWithExplicitCommand(input, command) ||
    (colorMentionPattern.test(input) &&
      findRequestValue(input, 'numeric') !== undefined &&
      findRequestValue(input, 'color') === undefined) ||
    (command === 'Appearance' && /\b(face|edge)\b/i.test(input))
  )
    return { status: 'unsupported', reason: unsupportedReason }
  const argument = eligibleArguments(command, input).find(
    (item) => item.name === parameters.argument
  )
  if (!argument) return { status: 'unsupported', reason: unsupportedReason }
  if (
    command === 'Appearance' &&
    argument.name === 'color' &&
    !hasColorEditAction(input)
  )
    return { status: 'unsupported', reason: unsupportedReason }

  const expectedValue = findRequestValue(input, argument.value)
  const proposedValue = normalizeProposedValue(parameters.value, argument.value)
  if (!expectedValue || proposedValue !== expectedValue)
    return { status: 'unsupported', reason: unsupportedReason }

  const wholeModelRequest =
    /\bmodel\b|\b(?:all|every)\s+(?:(?:visible|selected)\s+)?(?:objects?|bodies|parts|solids)\b/i.test(
      input
    )
  const expectedScope = definition.namedTarget
    ? 'named'
    : command === 'Appearance' && wholeModelRequest
      ? 'model'
      : 'selected'
  const scopeIsSafe =
    target.scope === expectedScope ||
    (command === 'Appearance' &&
      (target.scope === 'selected' || target.scope === 'model'))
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
      command,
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
  localModel: LocalModelingModel,
  input: string,
  signal?: AbortSignal,
  parameterNames: readonly string[] = []
): Promise<LocalModelingResult> {
  if (!isLocalModelingCandidate(input))
    return { status: 'unsupported', reason: unsupportedReason }
  const currentParameterNames = [...new Set(parameterNames)]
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
      localModel,
      input,
      signal,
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
      reason: 'Mini could not complete this request. Try again.',
    }
  }
}
