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
  evidence: RegExp
  target: RegExp
  rejectEvidence?: RegExp
  arguments: readonly Argument[]
  selection?: { name: string; label: string }
  applyingState?: string
  axisRelation?: 'along' | 'around'
  namedTarget?: true
  unselectedEvidence?: RegExp
}

const body = /\b(this|selected|body|part|solid|object|it)\b/i
const edge = /\b(edges?|corners?|rims?|boundar(?:y|ies))\b/i
const profile = /\b(sketch(?:ed)?|profiles?|regions?|areas?)\b/i

export const localCommandCatalog = {
  Fillet: {
    evidence: /\b(fillets?|round(?:ed)?|smooth|soften|radius|curve)\b/i,
    target: edge,
    arguments: [{ name: 'radius', value: 'length' }],
    selection: { name: 'selection', label: 'edges' },
    applyingState: 'Applying fillet',
  },
  Shell: {
    evidence: /\b(hollow|shell|walls?|wall thickness)\b/i,
    target: /\b(this|selected|body|part|face|solid|enclosure)\b/i,
    arguments: [{ name: 'thickness', value: 'length' }],
    selection: { name: 'faces', label: 'faces' },
    applyingState: 'Applying shell',
  },
  Extrude: {
    evidence:
      /\b(extrud(?:e|ed|ing)|extrusion|pull|push|extend|raise|project|depth|solid)\b/i,
    target: profile,
    arguments: [{ name: 'length', value: 'length' }],
    selection: { name: 'sketches', label: 'profiles' },
    applyingState: 'Applying extrude',
  },
  Appearance: {
    evidence:
      /\b(colou?r|paint|make|set|change|turn|backface|metalness|roughness|opacity|opasity)\b/i,
    target: /\b(this|selected|model|body|part|solid|object|shape|it)\b/i,
    arguments: [
      {
        name: 'color',
        value: 'color',
        evidence: /\b(colou?r|paint|make|turn|set|change)\b/i,
        rejectEvidence: /\b(backface|metalness|roughness|opacity|opasity)\b/i,
      },
      {
        name: 'backfaceColor',
        value: 'color',
        evidence: /\bbackface\s+colou?r\b/i,
      },
      { name: 'metalness', value: 'percent', evidence: /\bmetalness\b/i },
      { name: 'roughness', value: 'percent', evidence: /\broughness\b/i },
      {
        name: 'opacity',
        value: 'percent',
        evidence: /\b(?:opacity|opasity)\b/i,
      },
    ],
    selection: { name: 'objects', label: 'solids' },
    applyingState: 'Applying appearance',
    unselectedEvidence:
      /\b(model|opacity|opasity|roughness|metalness|backface)\b/i,
  },
  Chamfer: {
    evidence: /\b(chamfer|bevel)\b/i,
    target: edge,
    rejectEvidence: /\b(angle|asymmetric|second)\b/i,
    arguments: [{ name: 'length', value: 'length' }],
    selection: { name: 'selection', label: 'edges' },
    applyingState: 'Applying chamfer',
  },
  'Offset plane': {
    evidence: /\boffset\b/i,
    target: /\b(plane|face)\b/i,
    arguments: [{ name: 'offset', value: 'signedLength' }],
    selection: { name: 'plane', label: 'planes or faces' },
    applyingState: 'Applying offset plane',
  },
  Translate: {
    evidence: /\b(move|translate|shift)\b/i,
    target: body,
    arguments: [
      { name: 'x', value: 'signedLength' },
      { name: 'y', value: 'signedLength' },
      { name: 'z', value: 'signedLength' },
    ],
    selection: { name: 'objects', label: 'solids' },
    applyingState: 'Applying translate',
    axisRelation: 'along',
    unselectedEvidence: body,
  },
  Rotate: {
    evidence: /\brotate\b/i,
    target: body,
    arguments: [{ name: 'angle', value: 'angle' }],
    selection: { name: 'objects', label: 'solids' },
    applyingState: 'Applying rotate',
    axisRelation: 'around',
    unselectedEvidence: body,
  },
  Scale: {
    evidence: /\bscale\b/i,
    target: body,
    arguments: [{ name: 'factor', value: 'factor' }],
    selection: { name: 'objects', label: 'solids' },
    applyingState: 'Applying scale',
    unselectedEvidence: body,
  },
  'parameter.edit': {
    evidence: /^\s*(?:set|change|update)\b/i,
    target: /\b(?:to|=)\b|=/i,
    arguments: [{ name: 'value', value: 'numeric' }],
    namedTarget: true,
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
