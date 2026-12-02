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

// The model has no confidence score. A small vocabulary keeps unrelated requests
// out of the color predictor while allowing descriptive color combinations.
const colorBases = new Set([
  ...Object.keys(colors),
  ...Object.keys(metals),
  'beige',
  'bronze',
  'charcoal',
  'cobalt',
  'coral',
  'cream',
  'crimson',
  'graphite',
  'gunmetal',
  'ivory',
  'lavender',
  'maroon',
  'midnight',
  'mint',
  'olive',
  'pearl',
  'plum',
  'rose',
  'salmon',
  'sand',
  'scarlet',
  'sky',
  'sunflower',
  'taupe',
  'teal',
  'terra',
  'cotta',
  'titanium',
  'turquoise',
  'burgundy',
  'forest',
])
const colorModifiers = new Set([
  'cool',
  'deep',
  'dusty',
  'off',
  'pale',
  'soft',
  'warm',
])
const basicColors = new Set(Object.keys(colors))
const metallicColors = new Set([
  ...Object.keys(metals),
  'bronze',
  'titanium',
  'gunmetal',
])
const materialAliases: Record<string, keyof typeof materials> = {
  ...Object.fromEntries(Object.keys(materials).map((name) => [name, name])),
  painted: 'paint',
  steel: 'metal',
  aluminum: 'metal',
  aluminium: 'metal',
}
const modelFiller = new Set([...filler, 'colored', 'coloured'])

/** Interpret only a bounded appearance request; use the learned model for its color. */
export function suggestAppearanceWithModel(
  input: string,
  predictColor: (phrase: string) => string
): AppearanceSuggestionResult {
  const description = input
    .trim()
    .toLowerCase()
    .replace(/[.!?]+$/, '')
  if (!description || description.length > 160)
    return { status: 'unsupported', reason: unsupportedReason }

  const colorWords: string[] = []
  let finishName: string | undefined
  let materialName: keyof typeof materials | undefined
  let metalMaterialColor: string | undefined

  for (const word of description.split(/\s+/)) {
    if (modelFiller.has(word)) continue
    if (Object.hasOwn(finishes, word)) {
      if (finishName)
        return { status: 'unsupported', reason: conflictingReason }
      finishName = word
      continue
    }
    if (Object.hasOwn(materialAliases, word)) {
      const material = materialAliases[word]
      if (materialName && materialName !== material)
        return { status: 'unsupported', reason: conflictingReason }
      materialName = material
      if (word === 'steel' || word === 'aluminum' || word === 'aluminium') {
        metalMaterialColor = word
      }
      continue
    }
    if (
      colorBases.has(word) ||
      colorModifiers.has(word) ||
      /^#[0-9a-f]{6}$/.test(word)
    ) {
      colorWords.push(word)
      continue
    }
    return { status: 'unsupported', reason: unsupportedReason }
  }

  const colorPhrase = colorWords.join(' ') || metalMaterialColor
  if (
    !colorPhrase ||
    (colorWords.length > 0 &&
      !colorWords.some((word) => colorBases.has(word) || word.startsWith('#')))
  ) {
    return { status: 'unsupported', reason: unsupportedReason }
  }
  if (
    colorWords.filter((word) => basicColors.has(word)).length > 1 ||
    (colorWords.some((word) => word.startsWith('#')) && colorWords.length !== 1)
  ) {
    return { status: 'unsupported', reason: conflictingReason }
  }
  const hasMetalColor = colorWords.some((word) => metallicColors.has(word))
  if (hasMetalColor && materialName && materialName !== 'metal') {
    return { status: 'unsupported', reason: conflictingReason }
  }
  const material =
    materials[materialName ?? (hasMetalColor ? 'metal' : 'paint')]
  const color = /^#[0-9a-f]{6}$/.test(colorPhrase)
    ? colorPhrase.toUpperCase()
    : predictColor(colorPhrase)
  if (!/^#[0-9a-f]{6}$/i.test(color))
    return { status: 'unsupported', reason: unsupportedReason }

  return {
    status: 'suggested',
    suggestion: {
      label: [
        finishName,
        colorPhrase,
        materialName ?? (hasMetalColor ? undefined : 'paint'),
      ]
        .filter(Boolean)
        .join(' '),
      color: color.toUpperCase(),
      metalness: material.metalness,
      roughness: finishName ? finishes[finishName] : material.roughness,
      opacity: 100,
    },
  }
}
