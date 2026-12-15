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

export function mentionsColor(prompt: string): boolean {
  return /#[0-9a-f]{3,8}\b|\b(black|blue|cyan|gr[ae]y|green|magenta|orange|pink|purple|red|white|yellow)\b/i.test(
    prompt
  )
}

export function requestedColor(prompt: string): string | undefined {
  if (!prompt.trim() || prompt.length > 160) return undefined
  if (
    /\?|^\s*(what|how|why|when|where|can|could|should)\b/i.test(prompt) ||
    /\b(do not|don't|dont|not|never|without|except|fillet|shell|extrude|hollow|round|bevel|chamfer|drill|hole|move|translate|rotate|scale|offset|loft|revolve|sweep|mirror|pattern|union|subtract|boolean|texture|roughness|metalness|opacity|coating|thickness|radius|walls?|edges?|faces?)\b/i.test(
      prompt
    )
  )
    return undefined
  const matches = [...prompt.matchAll(colorPattern)]
  if (matches.length !== 1 || /\d/.test(prompt.replace(matches[0][0], '')))
    return undefined
  const color = matches[0][0]
  return color.startsWith('#')
    ? color.toUpperCase()
    : colors[color.toLowerCase()]
}

export function isLocalKclColorCandidate(prompt: string): boolean {
  return (
    requestedColor(prompt) !== undefined &&
    /\b(color|colour|paint|make|set|change|turn)\b/i.test(prompt) &&
    /\b(this|selected|model|body|part|solid|object|shape|it)\b/i.test(prompt)
  )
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

export function requestedDimension(prompt: string): string | undefined {
  if (!prompt.trim() || prompt.length > 160) return undefined
  const numbers = prompt.match(/[-+]?(?:\d+(?:\.\d+)?|\.\d+)/g)
  const dimensions = [...prompt.matchAll(dimensionPattern)]
  if (numbers?.length !== 1 || dimensions.length !== 1) return undefined
  const [, rawValue, rawUnit] = dimensions[0]
  const value = Number(rawValue)
  if (
    numbers[0] !== rawValue ||
    !Number.isFinite(value) ||
    value <= 0 ||
    value > 100_000
  )
    return undefined
  const unit = units[rawUnit.toLowerCase()]
  return unit ? `${value}${unit}` : undefined
}

export function writtenDimensions(append: string): string[] {
  return [...append.matchAll(dimensionPattern)].map(
    ([, rawValue, rawUnit]) =>
      `${Number(rawValue)}${units[rawUnit.toLowerCase()]}`
  )
}
