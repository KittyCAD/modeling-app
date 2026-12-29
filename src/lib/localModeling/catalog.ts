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

type ValueKind =
  | 'length'
  | 'signedLength'
  | 'angle'
  | 'factor'
  | 'percent'
  | 'color'
  | 'numeric'

type Argument = {
  name: string
  value: ValueKind
  evidence?: RegExp
  rejectEvidence?: RegExp
}

type CommandDefinition = {
  description: string
  example: string
  parameterGuidance: string
  evidence: RegExp
  target: RegExp
  arguments: readonly Argument[]
  selection?: { name: string; label: string }
  applyingState?: string
  axisRelation?: 'along' | 'around'
  namedTarget?: true
}

const edge = /\b(edges?|corners?|rims?|boundar(?:y|ies))\b/i
const profile = /\b(sketch(?:ed)?|profiles?|regions?|areas?)\b/i

export const localCommandCatalog = {
  Fillet: {
    description: 'Round selected edges or corners to a radius.',
    example: 'Round these edges by 2 mm -> Fillet, radius, 2 mm',
    parameterGuidance:
      'Copy the explicit radius length to value. Use argument "radius" and scope "selected". Example: Round these edges by 2 mm -> {"argument":"radius","value":"2 mm","scope":"selected"}.',
    evidence: /\b(fillets?|round(?:ed)?|smooth|soften|radius|curve)\b/i,
    target: edge,
    arguments: [{ name: 'radius', value: 'length' }],
    selection: { name: 'selection', label: 'edges' },
    applyingState: 'Applying fillet',
  },
  Shell: {
    description:
      'Hollow a selected body or remove a selected face with a wall thickness.',
    example: 'Hollow this body with 3 mm walls -> Shell, thickness, 3 mm',
    parameterGuidance:
      'Copy the explicit wall thickness to value. Use argument "thickness" and scope "selected". Example: Hollow this body with 3mm walls -> {"argument":"thickness","value":"3mm","scope":"selected"}.',
    evidence: /\b(hollow|shell|walls?|wall thickness)\b/i,
    target: /\b(this|selected|body|part|face|solid|enclosure)\b/i,
    arguments: [{ name: 'thickness', value: 'length' }],
    selection: { name: 'faces', label: 'faces' },
    applyingState: 'Applying shell',
  },
  Extrude: {
    description: 'Give a selected sketch, profile, or region 3D depth.',
    example: 'Pull this profile 5 cm -> Extrude, length, 5 cm',
    parameterGuidance:
      'Copy the explicit sketch or profile depth to value. Use argument "length" and scope "selected". Example: Pull this profile 5 cm -> {"argument":"length","value":"5 cm","scope":"selected"}.',
    evidence:
      /\b(extrud(?:e|ed|ing)|extrusion|pull|push|extend|raise|project|depth|solid)\b/i,
    target: profile,
    arguments: [{ name: 'length', value: 'length' }],
    selection: { name: 'sketches', label: 'profiles' },
    applyingState: 'Applying extrude',
  },
  Appearance: {
    description:
      'Set the color of a selected solid or explicitly named whole model.',
    example:
      'Change the colour of this model to green -> Appearance, color, green',
    parameterGuidance:
      'Copy the explicit color to value. Use argument "color" and scope "model" only when the request says model; otherwise use scope "selected". Example: Change the colour of this model to green -> {"argument":"color","value":"green","scope":"model"}.',
    evidence: /\b(colou?r|paint|make|set|change|turn)\b/i,
    target: /\b(this|selected|model|body|part|solid|object|shape|it)\b/i,
    arguments: [
      {
        name: 'color',
        value: 'color',
        evidence: /\b(colou?r|paint|make|turn|set|change)\b/i,
      },
    ],
    selection: { name: 'objects', label: 'solids' },
    applyingState: 'Applying appearance',
  },
} as const satisfies Record<string, CommandDefinition>

export type LocalModelingCommand = keyof typeof localCommandCatalog
export type LocalModelingArgument =
  (typeof localCommandCatalog)[LocalModelingCommand]['arguments'][number]['name']

export function commandDefinition(
  command: LocalModelingCommand
): CommandDefinition {
  return localCommandCatalog[command]
}

export function eligibleArguments(
  command: LocalModelingCommand,
  input: string
) {
  return commandDefinition(command).arguments.filter(
    (argument) =>
      (!argument.evidence || argument.evidence.test(input)) &&
      !argument.rejectEvidence?.test(input)
  )
}

export function findRequestValue(
  input: string,
  kind: ValueKind
): string | undefined {
  switch (kind) {
    case 'length':
      return findOneLength(input)
    case 'signedLength':
      return findOneLength(input, { allowNegative: true })
    case 'angle':
      return findOneAngle(input)
    case 'factor':
      return findOneFactor(input)
    case 'percent':
      return findOnePercent(input)
    case 'color':
      return findOneColor(input)
    case 'numeric':
      return (
        findOneLength(input, { allowNegative: true }) ?? findOneFactor(input)
      )
  }
}

export function normalizeProposedValue(
  input: string,
  kind: ValueKind
): string | undefined {
  switch (kind) {
    case 'length':
      return normalizeLength(input)
    case 'signedLength':
      return normalizeLength(input, { allowNegative: true })
    case 'angle':
      return normalizeAngle(input)
    case 'factor':
      return normalizeFactor(input)
    case 'percent':
      return normalizePercent(input)
    case 'color':
      return normalizeColor(input)
    case 'numeric':
      return (
        normalizeLength(input, { allowNegative: true }) ??
        normalizeFactor(input)
      )
  }
}

export function namedTarget(input: string): string | undefined {
  const match =
    /^\s*(?:set|change|update)\s+(?:(?:the\s+)?(?:parameter|variable)\s+)?([a-z_][a-z0-9_]*)\s+(?:to|=)\s+(.+?)\s*$/i.exec(
      input
    )
  const name = match?.[1]
  if (
    !name ||
    /^(?:this|that|model|body|part|object|solid|sketch|profile|edge|face|plane|color|colour|opacity|roughness|metalness|scale|rotation|position)$/i.test(
      name
    )
  )
    return undefined
  return name
}

export function requestAxis(input: string, relation: 'along' | 'around') {
  const pattern =
    relation === 'along'
      ? /\b(?:along|on)\s+(?:the\s+)?([xyz])(?:-axis|\s+axis)?\b/i
      : /\b(?:around|about)\s+(?:the\s+)?([xyz])(?:-axis|\s+axis)?\b/i
  return pattern.exec(input)?.[1].toUpperCase() as 'X' | 'Y' | 'Z' | undefined
}
