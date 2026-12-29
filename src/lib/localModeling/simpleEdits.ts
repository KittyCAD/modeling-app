import {
  findOneAngle,
  findOneColor,
  findOneFactor,
  findOneLength,
  findOnePercent,
  normalizeAngle,
  normalizeColor,
  normalizeFactor,
  normalizeLength,
  normalizePercent,
} from '@src/lib/localModeling/values'

export type SimpleEditCommand =
  | 'Chamfer'
  | 'Offset plane'
  | 'Translate'
  | 'Rotate'
  | 'Scale'
  | 'Appearance'
  | 'parameter.edit'

export type SimpleEditSuggestion = {
  command: SimpleEditCommand
  argument:
    | 'length'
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
  scope: 'selected' | 'named'
  axis?: 'X' | 'Y' | 'Z'
  targetName?: string
}

export type SimpleEditCandidate = {
  suggestion: SimpleEditSuggestion
  requiresSelection: boolean
}

const targetPattern = /\b(this|selected|body|part|solid|object|it)\b/i
const unsupportedActionPattern =
  /\b(fillet|round|shell|hollow|extrude|loft|sweep|revolve|mirror|hole|drill|pattern|delete|copy|duplicate|hide|show|save|render|export|union|subtract|boolean)\b/i
const unsafeRequestPattern =
  /\?|\b(?:do not|don't|dont|not|never|without|except|then|also|plus|and|more|less|again|previous)\b/i

function selected(
  command: SimpleEditCommand,
  argument: SimpleEditSuggestion['argument'],
  expression: string,
  axis?: 'X' | 'Y' | 'Z'
): SimpleEditCandidate {
  return {
    suggestion: {
      command,
      argument,
      expression,
      scope: 'selected',
      ...(axis ? { axis } : {}),
    },
    requiresSelection: true,
  }
}

function axisFrom(input: string, relation: 'along' | 'around') {
  const relationPattern =
    relation === 'along'
      ? /\b(?:along|on)\s+(?:the\s+)?([xyz])(?:-axis|\s+axis)?\b/i
      : /\b(?:around|about)\s+(?:the\s+)?([xyz])(?:-axis|\s+axis)?\b/i
  return relationPattern.exec(input)?.[1].toUpperCase() as
    | 'X'
    | 'Y'
    | 'Z'
    | undefined
}

function isNamedTarget(name: string) {
  return !/^(?:this|that|model|body|part|object|solid|sketch|profile|edge|face|plane|color|colour|opacity|roughness|metalness|scale|rotation|position)$/i.test(
    name
  )
}

export function parseSimpleEditCandidate(
  input: string
): SimpleEditCandidate | undefined {
  if (
    !input.trim() ||
    input.length > 160 ||
    /^(?:what|how|why|when|where|can|could|should)\b/i.test(input.trim()) ||
    unsafeRequestPattern.test(input) ||
    unsupportedActionPattern.test(input)
  )
    return undefined

  const parameter =
    /^\s*(?:set|change|update)\s+(?:(?:the\s+)?(?:parameter|variable)\s+)?([a-z_][a-z0-9_]*)\s+(?:to|=)\s+(.+?)\s*$/i.exec(
      input
    )
  if (parameter && isNamedTarget(parameter[1])) {
    const expression =
      normalizeLength(parameter[2], { allowNegative: true }) ??
      normalizeFactor(parameter[2])
    if (expression)
      return {
        suggestion: {
          command: 'parameter.edit',
          argument: 'value',
          expression,
          scope: 'named',
          targetName: parameter[1],
        },
        requiresSelection: false,
      }
  }

  if (/\b(chamfer|bevel)\b/i.test(input) && /\bedges?\b/i.test(input)) {
    if (/\b(angle|asymmetric|second)\b/i.test(input)) return undefined
    const length = findOneLength(input)
    return length ? selected('Chamfer', 'length', length) : undefined
  }

  if (/\boffset\b/i.test(input) && /\b(plane|face)\b/i.test(input)) {
    const length = findOneLength(input, { allowNegative: true })
    return length ? selected('Offset plane', 'offset', length) : undefined
  }

  if (/\b(move|translate|shift)\b/i.test(input) && targetPattern.test(input)) {
    const length = findOneLength(input, { allowNegative: true })
    const axis = axisFrom(input, 'along')
    return length && axis
      ? selected('Translate', axis.toLowerCase() as 'x' | 'y' | 'z', length)
      : undefined
  }

  if (/\brotate\b/i.test(input) && targetPattern.test(input)) {
    const angle = findOneAngle(input)
    const axis = axisFrom(input, 'around')
    return angle && axis ? selected('Rotate', 'angle', angle, axis) : undefined
  }

  if (/\bscale\b/i.test(input) && targetPattern.test(input)) {
    const factor = findOneFactor(input)
    return factor ? selected('Scale', 'factor', factor) : undefined
  }

  if (targetPattern.test(input) && !/\bmodel\b/i.test(input)) {
    if (/\bbackface\s+colou?r\b/i.test(input)) {
      const color = findOneColor(input)
      return color ? selected('Appearance', 'backfaceColor', color) : undefined
    }
    const properties = (['metalness', 'roughness', 'opacity'] as const).filter(
      (property) => new RegExp(`\\b${property}\\b`, 'i').test(input)
    )
    if (properties.length === 1) {
      const percent = findOnePercent(input)
      return percent
        ? selected('Appearance', properties[0], percent)
        : undefined
    }
  }

  return undefined
}

export function validateSimpleEditResponse(
  candidate: SimpleEditCandidate,
  response: unknown
): SimpleEditSuggestion | undefined {
  if (!response || typeof response !== 'object') return undefined
  const parsed = response as Record<string, unknown>
  const expected = candidate.suggestion
  if (
    parsed.command !== expected.command ||
    parsed.argument !== expected.argument ||
    parsed.scope !== expected.scope ||
    typeof parsed.value !== 'string'
  )
    return undefined
  const keys = expected.axis
    ? ['command', 'argument', 'value', 'scope', 'axis']
    : expected.targetName
      ? ['command', 'argument', 'value', 'scope', 'targetName']
      : ['command', 'argument', 'value', 'scope']
  if (
    Object.keys(parsed).length !== keys.length ||
    !keys.every((key) => Object.hasOwn(parsed, key)) ||
    parsed.axis !== expected.axis ||
    parsed.targetName !== expected.targetName
  )
    return undefined
  const value =
    expected.argument === 'angle'
      ? normalizeAngle(parsed.value)
      : expected.argument === 'factor'
        ? normalizeFactor(parsed.value)
        : expected.argument === 'metalness' ||
            expected.argument === 'roughness' ||
            expected.argument === 'opacity'
          ? normalizePercent(parsed.value)
          : expected.argument === 'backfaceColor'
            ? normalizeColor(parsed.value)
            : expected.argument === 'value'
              ? (normalizeLength(parsed.value, { allowNegative: true }) ??
                normalizeFactor(parsed.value))
              : normalizeLength(parsed.value, {
                  allowNegative:
                    expected.command === 'Offset plane' ||
                    expected.command === 'Translate',
                })
  return value === expected.expression ? expected : undefined
}
