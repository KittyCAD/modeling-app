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

export function normalizeColor(input: string): string | undefined {
  const match =
    /^(?:#[0-9a-f]{6}|black|blue|cyan|gr[ae]y|green|magenta|orange|pink|purple|red|white|yellow)$/i.exec(
      input.trim()
    )
  if (!match) return undefined
  return match[0].startsWith('#')
    ? match[0].toUpperCase()
    : colors[match[0].toLowerCase()]
}

export function findOneColor(input: string): string | undefined {
  const matches = [...input.matchAll(colorPattern)]
  if (matches.length !== 1) return undefined
  const withoutColor = input.replace(matches[0][0], '')
  if (/\d/.test(withoutColor)) return undefined
  return normalizeColor(matches[0][0])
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
  /(?<![a-z0-9])([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*(millimeters?|millimetres?|centimeters?|centimetres?|meters?|metres?|inches|inch|feet|foot|mm|cm|ft|in|m)\b/gi

export function findOneLength(
  input: string,
  options: { allowNegative?: boolean } = {}
): string | undefined {
  const numbers = input.match(/[+-]?(?:\d+(?:\.\d+)?|\.\d+)/g)
  const dimensions = [...input.matchAll(dimensionPattern)]
  if (numbers?.length !== 1 || dimensions.length !== 1) return undefined
  const [, rawValue, rawUnit] = dimensions[0]
  if (numbers[0] !== rawValue) return undefined
  const value = Number(rawValue)
  if (
    !Number.isFinite(value) ||
    value === 0 ||
    (!options.allowNegative && value < 0) ||
    Math.abs(value) > 100_000
  )
    return undefined
  const unit = units[rawUnit.toLowerCase()]
  return unit ? `${value}${unit}` : undefined
}

export function normalizeLength(
  input: string,
  options: { allowNegative?: boolean } = {}
): string | undefined {
  if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)\s*[a-z]+$/i.test(input.trim()))
    return undefined
  return findOneLength(input, options)
}

export function findOneAngle(input: string): string | undefined {
  const numbers = input.match(/[+-]?(?:\d+(?:\.\d+)?|\.\d+)/g)
  const match =
    /(?<![a-z0-9])([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*(?:degrees?|deg|°)(?![a-z])/i.exec(
      input
    )
  if (numbers?.length !== 1 || !match || numbers[0] !== match[1])
    return undefined
  const value = Number(match[1])
  return Number.isFinite(value) && value !== 0 && Math.abs(value) <= 360
    ? `${value}deg`
    : undefined
}

export function normalizeAngle(input: string): string | undefined {
  if (
    !/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)\s*(?:degrees?|deg|°)$/i.test(input.trim())
  )
    return undefined
  return findOneAngle(input)
}

export function findOnePercent(input: string): string | undefined {
  const numbers = input.match(/[+-]?(?:\d+(?:\.\d+)?|\.\d+)/g)
  const match =
    /(?<![a-z0-9])([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*(?:%|percent(?:age)?\b)/i.exec(
      input
    )
  if (numbers?.length !== 1 || !match || numbers[0] !== match[1])
    return undefined
  const value = Number(match[1])
  return Number.isFinite(value) && value >= 0 && value <= 100
    ? String(value)
    : undefined
}

export function normalizePercent(input: string): string | undefined {
  if (
    !/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)\s*(?:%|percent(?:age)?)$/i.test(
      input.trim()
    )
  )
    return undefined
  return findOnePercent(input)
}

export function findOneFactor(input: string): string | undefined {
  const numbers = input.match(/[+-]?(?:\d+(?:\.\d+)?|\.\d+)/g)
  const numberEnd =
    numbers?.length === 1 ? input.indexOf(numbers[0]) + numbers[0].length : 0
  if (numbers?.length !== 1 || /^\s*[a-z%°]/i.test(input.slice(numberEnd)))
    return undefined
  const value = Number(numbers[0])
  return Number.isFinite(value) && value > 0 && value <= 100
    ? String(value)
    : undefined
}

export function normalizeFactor(input: string): string | undefined {
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(input.trim())) return undefined
  return findOneFactor(input)
}
