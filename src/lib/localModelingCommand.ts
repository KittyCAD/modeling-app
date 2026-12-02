export type LocalModelingCommand = 'Fillet' | 'Shell' | 'Extrude'

export type LocalModelingSuggestion = {
  command: LocalModelingCommand
  argument: 'radius' | 'thickness' | 'length'
  expression: string
}

export type LocalModelingResult =
  | { status: 'suggested'; suggestion: LocalModelingSuggestion }
  | { status: 'unsupported'; reason: string }
  | { status: 'unavailable'; reason: string }

export const LOCAL_MODEL_NAME = 'qwen2.5:0.5b-instruct'
const LOCAL_MODEL_URL = 'http://127.0.0.1:11434/api/chat'
const unsupportedReason =
  'Describe one Fillet, Shell, or Extrude with one explicit dimension and unit.'

const commandArguments = {
  Fillet: 'radius',
  Shell: 'thickness',
  Extrude: 'length',
} as const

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
    /\b(more|less|larger|smaller|longer|shorter|thicker|thinner|rounder|taller|again|previous|before|bevel|chamfer|drill|hole|move|translate|rotate|scale|color|colour|paint|offset|plane|loft|revolve|sweep|mirror|pattern|array|union|subtract|boolean|render|export|texture|sphere|slot|bolt|roughness|mesh|red|blue|green|black|white|yellow|cut|circle|groove|dialog|inset|thicken)\b/i.test(
      input
    )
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

const outputSchema = {
  type: 'object',
  properties: {
    command: {
      type: 'string',
      enum: ['Fillet', 'Shell', 'Extrude', 'unsupported'],
    },
  },
  required: ['command'],
  additionalProperties: false,
}

const systemPrompt = `Classify a short CAD modeling request into exactly one native command. Fillet rounds edges with a radius. Shell hollows a body with wall thickness. Extrude pulls a sketch or profile into a solid. Return unsupported for every other operation, questions, or text without an action. Do not treat similar operations as interchangeable. Examples:
"Round selected edges by 3 mm" -> Fillet
"Hollow this part with 4 mm walls" -> Shell
"Pull this profile 5 cm" -> Extrude
"Bevel this edge 2 mm" -> unsupported
"Drill a 2 mm hole" -> unsupported
"Move this part 2 mm" -> unsupported
"What is a 2 mm fillet?" -> unsupported
"2 mm" -> unsupported
Classify intent only; never invent a dimension or choose geometry. Reply using the required JSON schema.`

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
  }
}

export function interpretLocalModelingResponse(
  input: string,
  responseText: string
): LocalModelingResult {
  const expression = extractExplicitDimension(input)
  if (!expression) return { status: 'unsupported', reason: unsupportedReason }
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
    Object.keys(parsed).length !== 1 ||
    !Object.hasOwn(commandArguments, parsed.command)
  ) {
    return { status: 'unsupported', reason: unsupportedReason }
  }
  const command = parsed.command as LocalModelingCommand
  if (!hasCommandEvidence(input, command))
    return { status: 'unsupported', reason: unsupportedReason }
  return {
    status: 'suggested',
    suggestion: {
      command,
      argument: commandArguments[command],
      expression,
    },
  }
}

export async function suggestLocalModelingCommand(
  input: string,
  signal?: AbortSignal,
  fetcher: typeof fetch = fetch
): Promise<LocalModelingResult> {
  if (!extractExplicitDimension(input))
    return { status: 'unsupported', reason: unsupportedReason }
  try {
    const requestSignal = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(30_000)])
      : AbortSignal.timeout(30_000)
    const response = await fetcher(LOCAL_MODEL_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: LOCAL_MODEL_NAME,
        stream: false,
        format: outputSchema,
        options: { temperature: 0, num_predict: 24 },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: input },
        ],
      }),
      signal: requestSignal,
    })
    if (!response.ok) {
      return {
        status: 'unavailable',
        reason: `Local model unavailable. Start Ollama and install ${LOCAL_MODEL_NAME}.`,
      }
    }
    const payload: unknown = await response.json()
    if (
      !payload ||
      typeof payload !== 'object' ||
      !('message' in payload) ||
      !payload.message ||
      typeof payload.message !== 'object' ||
      !('content' in payload.message) ||
      typeof payload.message.content !== 'string'
    ) {
      return { status: 'unsupported', reason: unsupportedReason }
    }
    return interpretLocalModelingResponse(input, payload.message.content)
  } catch {
    return {
      status: 'unavailable',
      reason: `Local model unavailable. Start Ollama and install ${LOCAL_MODEL_NAME}.`,
    }
  }
}
