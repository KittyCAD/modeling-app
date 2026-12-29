import {
  parseSimpleEditCandidate,
  validateSimpleEditResponse,
  type SimpleEditCommand,
} from '@src/lib/localModeling/simpleEdits'
import { findOneColor, findOneLength } from '@src/lib/localModeling/values'

type OriginalLocalModelingCommand =
  | 'Fillet'
  | 'Shell'
  | 'Extrude'
  | 'Appearance'
export type LocalModelingCommand =
  | OriginalLocalModelingCommand
  | SimpleEditCommand

export async function preloadLocalModelingCommand(): Promise<void> {
  const { preloadLocalModelingModel } = await import(
    '@src/lib/localModeling/runtime'
  )
  await preloadLocalModelingModel()
}

export type LocalModelingSuggestion = {
  command: LocalModelingCommand
  argument:
    | 'radius'
    | 'thickness'
    | 'length'
    | 'color'
    | 'offset'
    | 'x'
    | 'y'
    | 'z'
    | 'angle'
    | 'factor'
    | 'backfaceColor'
    | 'metalness'
    | 'roughness'
    | 'opacity'
    | 'value'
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

const commandArguments = {
  Fillet: 'radius',
  Shell: 'thickness',
  Extrude: 'length',
  Appearance: 'color',
} as const

const otherActionPattern =
  /\b(delete|duplicate|copy|hide|show|rename|save|generate)\b|\band\s+(?:create|remove)\b/i
const unsafeRequestPattern =
  /\b(?:do not|don't|dont|not|never|without|except|then|also|plus)\b/i

export function extractExplicitColor(input: string): string | undefined {
  if (!input.trim() || input.length > 160) return undefined
  if (
    /\?|^\s*(what|how|why|when|where|can|could|should)\b/i.test(input) ||
    /\b(fillet|shell|extrude|hollow|round|bevel|chamfer|drill|hole|move|translate|rotate|scale|offset|loft|revolve|sweep|mirror|pattern|union|subtract|boolean|render|export|texture|roughness|metalness|opacity|face|edge|coating|thickness|radius|walls?)\b/i.test(
      input
    ) ||
    otherActionPattern.test(input)
  )
    return undefined
  return findOneColor(input)
}

export function extractExplicitDimension(input: string): string | undefined {
  if (!input.trim() || input.length > 160) return undefined
  if (
    /\?|^\s*(what|how|why|when|where|can|could|should)\b/i.test(input) ||
    /\b(more|less|larger|smaller|longer|shorter|thicker|thinner|rounder|taller|again|previous|before|bevel|chamfer|drill|hole|move|translate|rotate|scale|color|colour|paint|offset|plane|loft|revolve|sweep|mirror|pattern|array|union|subtract|boolean|render|export|texture|sphere|slot|bolt|roughness|mesh|red|blue|green|black|white|yellow|cut|circle|groove|dialog|inset|thicken|draw|measure|measured|measurement)\b/i.test(
      input
    ) ||
    otherActionPattern.test(input)
  )
    return undefined
  if (
    ['fillet', 'shell', 'extrude'].filter((name) =>
      new RegExp(`\\b${name}\\b`, 'i').test(input)
    ).length > 1
  )
    return undefined
  return findOneLength(input)
}

function hasCommandEvidence(
  input: string,
  command: OriginalLocalModelingCommand
): boolean {
  switch (command) {
    case 'Fillet':
      return (
        /\b(edges?|corners?|rims?|boundar(?:y|ies))\b/i.test(input) &&
        /\b(fillets?|round(?:ed)?|smooth|soften|radius|curve)\b/i.test(input)
      )
    case 'Shell':
      return (
        /\b(hollow|shell|walls|wall thickness)\b/i.test(input) &&
        /\b(this|selected|body|part|face|solid|enclosure)\b/i.test(input)
      )
    case 'Extrude':
      return (
        /\b(sketch(?:ed)?|profiles?|regions?|areas?)\b/i.test(input) &&
        /\b(extrud(?:e|ed|ing)|extrusion|pull|push|extend|raise|project|depth|height|solid)\b/i.test(
          input
        )
      )
    case 'Appearance':
      return (
        /\b(color|colour|paint|make|set|change|turn)\b/i.test(input) &&
        /\b(this|selected|model|body|part|solid|object|shape|it)\b/i.test(input)
      )
  }
}

function matchingCommands(input: string): OriginalLocalModelingCommand[] {
  if (extractExplicitColor(input))
    return hasCommandEvidence(input, 'Appearance') ? ['Appearance'] : []
  if (extractExplicitDimension(input))
    return (['Fillet', 'Shell', 'Extrude'] as const).filter((command) =>
      hasCommandEvidence(input, command)
    )
  return []
}

export function possibleLocalModelingCommands(
  input: string
): (LocalModelingCommand | 'unsupported')[] {
  const command =
    parseSimpleEditCandidate(input)?.suggestion.command ??
    matchingCommands(input)[0]
  switch (command) {
    case 'Fillet':
    case 'Chamfer':
      return ['Fillet', 'Chamfer', 'unsupported']
    case 'Shell':
    case 'Translate':
      return ['Shell', 'Translate', 'unsupported']
    case 'Extrude':
      return ['Extrude', 'unsupported']
    case 'Appearance':
      return ['Appearance', 'unsupported']
    case 'Offset plane':
      return ['Offset plane', 'unsupported']
    case 'Rotate':
      return ['Rotate', 'unsupported']
    case 'Scale':
      return ['Scale', 'unsupported']
    case 'parameter.edit':
      return ['parameter.edit', 'unsupported']
    default:
      return ['unsupported']
  }
}

export function isLocalModelingCandidate(
  input: string,
  hasSelection: boolean
): boolean {
  const simple = parseSimpleEditCandidate(input)
  if (simple)
    return (
      !simple.requiresSelection ||
      hasSelection ||
      simple.suggestion.command === 'Appearance'
    )
  if (unsafeRequestPattern.test(input)) return false
  const dimension = extractExplicitDimension(input)
  const color = extractExplicitColor(input)
  const matches = matchingCommands(input)
  if (matches.length !== 1) return false
  return (
    (hasSelection && dimension !== undefined && matches[0] !== 'Appearance') ||
    (color !== undefined &&
      matches[0] === 'Appearance' &&
      (hasSelection || /\bmodel\b/i.test(input)))
  )
}

export function interpretLocalModelingResponse(
  input: string,
  responseText: string
): LocalModelingResult {
  const simple = parseSimpleEditCandidate(input)
  const dimension = extractExplicitDimension(input)
  const color = extractExplicitColor(input)
  if (
    !simple &&
    ((!dimension && !color) ||
      unsafeRequestPattern.test(input) ||
      matchingCommands(input).length !== 1)
  )
    return { status: 'unsupported', reason: unsupportedReason }
  let parsed: unknown
  try {
    parsed = JSON.parse(responseText)
  } catch {
    return { status: 'unsupported', reason: unsupportedReason }
  }
  if (simple) {
    const suggestion = validateSimpleEditResponse(simple, parsed)
    return suggestion
      ? { status: 'suggested', suggestion }
      : { status: 'unsupported', reason: unsupportedReason }
  }
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    !('command' in parsed) ||
    typeof parsed.command !== 'string' ||
    !('argument' in parsed) ||
    typeof parsed.argument !== 'string' ||
    !('value' in parsed) ||
    typeof parsed.value !== 'string' ||
    !('scope' in parsed) ||
    (parsed.scope !== 'selected' && parsed.scope !== 'model') ||
    Object.keys(parsed).length !== 4 ||
    !Object.hasOwn(commandArguments, parsed.command)
  ) {
    return { status: 'unsupported', reason: unsupportedReason }
  }
  const command = parsed.command as OriginalLocalModelingCommand
  const expression = command === 'Appearance' ? color : dimension
  const proposedValue =
    command === 'Appearance'
      ? extractExplicitColor(parsed.value)
      : extractExplicitDimension(parsed.value)
  const scope =
    command === 'Appearance' && /\bmodel\b/i.test(input) ? 'model' : 'selected'
  const scopeIsSafe =
    parsed.scope === scope ||
    (command === 'Appearance' &&
      scope === 'selected' &&
      parsed.scope === 'model')
  if (
    !expression ||
    proposedValue !== expression ||
    parsed.argument !== commandArguments[command] ||
    !scopeIsSafe
  )
    return { status: 'unsupported', reason: unsupportedReason }
  if (matchingCommands(input)[0] !== command)
    return { status: 'unsupported', reason: unsupportedReason }
  return {
    status: 'suggested',
    suggestion: {
      command,
      argument: commandArguments[command],
      expression: proposedValue,
      scope,
    },
  }
}

export async function suggestLocalModelingCommand(
  input: string,
  signal?: AbortSignal,
  onProgress?: (percent: number | undefined) => void
): Promise<LocalModelingResult> {
  if (
    !parseSimpleEditCandidate(input) &&
    ((!extractExplicitDimension(input) && !extractExplicitColor(input)) ||
      unsafeRequestPattern.test(input) ||
      matchingCommands(input).length !== 1)
  )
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
