/** A bounded, local mapping from complete descriptions to editable KCL appearance values. */
export type AppearanceSuggestion = {
  label: string
  color: string
  metalness: number
  roughness: number
  opacity: 100
}

export type AppearanceSuggestionResult =
  | { status: 'suggested'; suggestion: AppearanceSuggestion }
  | { status: 'unsupported'; reason: string }

const colors: Record<string, string> = {
  black: '#202020',
  white: '#F4F4F4',
  gray: '#808080',
  grey: '#808080',
  red: '#C62828',
  blue: '#1976D2',
  navy: '#1D3557',
  green: '#2E7D32',
  yellow: '#F9A825',
  orange: '#EF6C00',
  purple: '#7B1FA2',
  pink: '#D81B60',
  brown: '#6D4C41',
}

const metals: Record<string, string> = {
  steel: '#8A9BA8',
  aluminum: '#B8C1C8',
  aluminium: '#B8C1C8',
  silver: '#C0C0C0',
  gold: '#D4AF37',
  copper: '#B87333',
  brass: '#B5A642',
  chrome: '#D2D6D8',
}

const finishes: Record<string, number> = {
  matte: 80,
  dull: 80,
  satin: 45,
  glossy: 20,
  shiny: 20,
  polished: 10,
}

const materials: Record<string, { metalness: number; roughness: number }> = {
  plastic: { metalness: 0, roughness: 55 },
  paint: { metalness: 0, roughness: 45 },
  ceramic: { metalness: 0, roughness: 35 },
  enamel: { metalness: 0, roughness: 35 },
  rubber: { metalness: 0, roughness: 80 },
  metal: { metalness: 90, roughness: 35 },
}

const filler = new Set([
  'a',
  'an',
  'the',
  'this',
  'it',
  'make',
  'give',
  'set',
  'to',
  'be',
  'look',
  'like',
  'with',
  'in',
  'as',
  'finish',
  'appearance',
  'surface',
  'color',
  'colour',
])

const unsupportedReason =
  'Only complete descriptions of opaque, uniform colors and finishes are supported. Set other appearances manually.'
const conflictingReason =
  'Choose one color, one material, and one finish for a suggestion.'

export function suggestAppearance(input: string): AppearanceSuggestionResult {
  const description = input
    .trim()
    .toLowerCase()
    .replace(/[.!?]+$/, '')
  if (!description || description.length > 160) {
    return { status: 'unsupported', reason: unsupportedReason }
  }

  const words = description.split(/\s+/)
  let colorName: string | undefined
  let colorValue: string | undefined
  let materialName: string | undefined
  let finishName: string | undefined

  for (const word of words) {
    if (filler.has(word)) continue
    const namedColor = Object.hasOwn(colors, word) ? colors[word] : undefined
    const hexColor = /^#[0-9a-f]{6}$/.test(word)
      ? word.toUpperCase()
      : undefined
    const metalColor = Object.hasOwn(metals, word) ? metals[word] : undefined
    if (namedColor || hexColor || metalColor) {
      if (colorValue)
        return { status: 'unsupported', reason: conflictingReason }
      colorName = hexColor ? hexColor : word
      colorValue = namedColor ?? hexColor ?? metalColor
      if (metalColor) {
        if (materialName && materialName !== 'metal') {
          return { status: 'unsupported', reason: conflictingReason }
        }
        materialName = word
      }
      continue
    }
    if (Object.hasOwn(materials, word)) {
      if (materialName && materialName !== word) {
        if (!(materials[word].metalness > 0 && metals[materialName])) {
          return { status: 'unsupported', reason: conflictingReason }
        }
      } else {
        materialName = word
      }
      continue
    }
    if (Object.hasOwn(finishes, word)) {
      if (finishName)
        return { status: 'unsupported', reason: conflictingReason }
      finishName = word
      continue
    }
    return { status: 'unsupported', reason: unsupportedReason }
  }

  if (!colorValue) return { status: 'unsupported', reason: unsupportedReason }
  const material = metals[materialName ?? '']
    ? materials.metal
    : materials[materialName ?? 'paint']

  return {
    status: 'suggested',
    suggestion: {
      label: [
        finishName,
        colorName,
        metals[materialName ?? ''] ? undefined : (materialName ?? 'paint'),
      ]
        .filter(Boolean)
        .join(' '),
      color: colorValue,
      metalness: material.metalness,
      roughness: finishName ? finishes[finishName] : material.roughness,
      opacity: 100,
    },
  }
}
