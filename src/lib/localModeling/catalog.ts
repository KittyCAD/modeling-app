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
      'Set the color or one material property of a solid. Use model scope only for an explicit whole-model request.',
    example:
      'Change the colour of this model to green -> Appearance, color, green',
    parameterGuidance:
      'Choose argument color, backfaceColor, metalness, roughness, or opacity, matching the property named in the request. Use color for a plain color request; backfaceColor only when backface appears. Copy the explicit color or percentage to value, including the % sign. Scope is "model" for an explicit whole-model request; otherwise "selected". Examples: Change the colour of this model to green -> {"argument":"color","value":"green","scope":"model"}; Set opacity of this body to 40% -> {"argument":"opacity","value":"40%","scope":"selected"}; Change the opasity of this model to 40% -> {"argument":"opacity","value":"40%","scope":"model"}; Set backface color of this body to blue -> {"argument":"backfaceColor","value":"blue","scope":"selected"}.',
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
    description: 'Bevel selected edges by a symmetric length.',
    example: 'Bevel these edges by 2 mm -> Chamfer, length, 2 mm',
    parameterGuidance:
      'Copy the explicit bevel length to value. Use argument "length" and scope "selected". Example: Bevel these edges by 2 mm -> {"argument":"length","value":"2 mm","scope":"selected"}.',
    evidence: /\b(chamfer|bevel)\b/i,
    target: edge,
    rejectEvidence: /\b(angle|asymmetric|second)\b/i,
    arguments: [{ name: 'length', value: 'length' }],
    selection: { name: 'selection', label: 'edges' },
    applyingState: 'Applying chamfer',
  },
  'Offset plane': {
    description:
      'Create a parallel construction plane at a signed distance from a selected plane or face.',
    example: 'Offset this plane by -10 mm -> Offset plane, offset, -10 mm',
    parameterGuidance:
      'Copy the signed offset length to value exactly, preserving its unit; never convert inches to millimeters. Use argument "offset" and scope "selected". Examples: Offset this plane by -10 mm -> {"argument":"offset","value":"-10 mm","scope":"selected"}; Offset the selected plane 0.25 in -> {"argument":"offset","value":"0.25 in","scope":"selected"}.',
    evidence: /\boffset\b/i,
    target: /\b(plane|face)\b/i,
    arguments: [{ name: 'offset', value: 'signedLength' }],
    selection: { name: 'plane', label: 'planes or faces' },
    applyingState: 'Applying offset plane',
  },
  Translate: {
    description:
      'Move a selected body by a signed distance along an explicit X, Y, or Z axis.',
    example: 'Move this body 5 mm along X -> Translate, x, 5 mm',
    parameterGuidance:
      'Use argument x, y, or z matching the axis explicitly named after along or on. Copy the signed distance to value and use scope "selected". Example: Move this body 5 mm along X -> {"argument":"x","value":"5 mm","scope":"selected"}.',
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
    description:
      'Rotate a selected body by a signed angle around an explicit X, Y, or Z axis.',
    example: 'Rotate this body 30 degrees around Z -> Rotate, angle, 30deg, Z',
    parameterGuidance:
      'Use argument "angle", copy the signed degree angle to value, and copy the axis after around or about into axis as X, Y, or Z. Use scope "selected". Example: Rotate this body 30 degrees around Z -> {"argument":"angle","value":"30deg","scope":"selected","axis":"Z"}.',
    evidence: /\brotate\b/i,
    target: body,
    arguments: [{ name: 'angle', value: 'angle' }],
    selection: { name: 'objects', label: 'solids' },
    applyingState: 'Applying rotate',
    axisRelation: 'around',
    unselectedEvidence: body,
  },
  Scale: {
    description:
      'Uniformly resize a selected body by a positive unitless factor.',
    example: 'Scale this body by 1.2 -> Scale, factor, 1.2',
    parameterGuidance:
      'Use argument "factor", copy the positive unitless multiplier to value, and use scope "selected". Example: Scale this body by 1.2 -> {"argument":"factor","value":"1.2","scope":"selected"}.',
    evidence: /\bscale\b/i,
    target: body,
    arguments: [{ name: 'factor', value: 'factor' }],
    selection: { name: 'objects', label: 'solids' },
    applyingState: 'Applying scale',
    unselectedEvidence: body,
  },
  'parameter.edit': {
    description: 'Set one numeric KCL variable to an explicit value.',
    example:
      'Change blockHeight to 25 mm -> parameter.edit, value, 25 mm, blockHeight',
    parameterGuidance:
      'Use argument "value", copy the explicit number and unit to value, and use scope "named". When available numeric parameters are listed, choose the exact case-sensitive name of the one the user means. Choose "unsupported" if the request does not clearly identify one. Example: Change height to 25 mm with blockHeight available -> {"argument":"value","value":"25 mm","scope":"named","targetName":"blockHeight"}.',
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
