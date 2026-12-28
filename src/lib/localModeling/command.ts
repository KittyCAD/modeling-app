export type LocalModelingCommand = 'Fillet' | 'Shell' | 'Extrude' | 'Appearance'

export async function preloadLocalModelingCommand(): Promise<void> {
  const { preloadLocalModelingModel } = await import(
    '@src/lib/localModeling/runtime'
  )
  await preloadLocalModelingModel()
}

export type LocalModelingSuggestion = {
  command: LocalModelingCommand
  argument: 'radius' | 'thickness' | 'length' | 'color'
  expression: string
  scope: 'selected' | 'model'
}

export type LocalModelingResult =
  | { status: 'suggested'; suggestion: LocalModelingSuggestion }
  | { status: 'unsupported'; reason: string }
  | { status: 'unavailable'; reason: string }

const unsupportedReason =
  'Describe one Fillet, Shell, Extrude, or Appearance with one explicit dimension or color.'

const commandArguments = {
  Fillet: 'radius',
  Shell: 'thickness',
  Extrude: 'length',
  Appearance: 'color',
} as const

const colors: Record<string, string> = {
  black: '#000000',
  blue: '#0000FF',
  cyan: '#00FFFF',
  gray: '#808080',
  grey: '#808080',
  green: '#00FF00',
  magenta: '#FF00FF',
  orange: '#FFA500',
  pink: '#FFC0CB',
  purple: '#800080',
  red: '#FF0000',
  white: '#FFFFFF',
  yellow: '#FFFF00',
}

const colorPattern =
  /#[0-9a-f]{6}\b|\b(black|blue|cyan|gr[ae]y|green|magenta|orange|pink|purple|red|white|yellow)\b/gi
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
  const matches = [...input.matchAll(colorPattern)]
  if (matches.length !== 1) return undefined
  const withoutColor = input.replace(matches[0][0], '')
  if (/\d/.test(withoutColor)) return undefined
  const color = matches[0][0]
  return color.startsWith('#')
    ? color.toUpperCase()
    : colors[color.toLowerCase()]
}

const units: Record<string, string> = {
  mm: 'mm',
  millimeter: 'mm',
  millimeters: 'mm',
  millimetre: 'mm',
  millimetres: 'mm',
  cm: 'cm',
  centimeter: 'cm',
  centimeters: 'cm',
  centimetre: 'cm',
  centimetres: 'cm',
  m: 'm',
  meter: 'm',
  meters: 'm',
  metre: 'm',
  metres: 'm',
  in: 'in',
  inch: 'in',
  inches: 'in',
  ft: 'ft',
  foot: 'ft',
  feet: 'ft',
}

const dimensionPattern =
  /(?<![a-z0-9])((?:\d+(?:\.\d+)?|\.\d+))\s*(millimeters?|millimetres?|centimeters?|centimetres?|meters?|metres?|inches|inch|feet|foot|mm|cm|ft|in|m)\b/gi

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
  const numbers = input.match(/[-+]?(?:\d+(?:\.\d+)?|\.\d+)/g)
  const dimensions = [...input.matchAll(dimensionPattern)]
  if (numbers?.length !== 1 || dimensions.length !== 1) return undefined
  const [, rawValue, rawUnit] = dimensions[0]
  if (numbers[0] !== rawValue) return undefined
  const value = Number(rawValue)
  if (!Number.isFinite(value) || value <= 0 || value > 100_000) return undefined
  const unit = units[rawUnit.toLowerCase()]
  return unit ? `${value}${unit}` : undefined
}

function hasCommandEvidence(
  input: string,
  command: LocalModelingCommand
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

function matchingCommands(input: string): LocalModelingCommand[] {
  if (extractExplicitColor(input))
    return hasCommandEvidence(input, 'Appearance') ? ['Appearance'] : []
  if (extractExplicitDimension(input))
    return (['Fillet', 'Shell', 'Extrude'] as const).filter((command) =>
      hasCommandEvidence(input, command)
    )
  return []
}

export function isLocalModelingCandidate(
  input: string,
  hasSelection: boolean
): boolean {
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
  const dimension = extractExplicitDimension(input)
  const color = extractExplicitColor(input)
  if (
    (!dimension && !color) ||
    unsafeRequestPattern.test(input) ||
    matchingCommands(input).length !== 1
  )
    return { status: 'unsupported', reason: unsupportedReason }
  let parsed: unknown
  try {
    parsed = JSON.parse(responseText)
  } catch {
    return { status: 'unsupported', reason: unsupportedReason }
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
  const command = parsed.command as LocalModelingCommand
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
    (!extractExplicitDimension(input) && !extractExplicitColor(input)) ||
    unsafeRequestPattern.test(input) ||
    matchingCommands(input).length !== 1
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
