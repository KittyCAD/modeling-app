import { describe, expect, it } from 'vitest'

import { suggestAppearance } from '@src/lib/appearanceSuggestions'

describe('suggestAppearance', () => {
  it.each([
    ['matte black plastic', '#202020', 0, 80],
    ['make this glossy blue paint', '#1976D2', 0, 20],
    ['polished copper', '#B87333', 90, 10],
    ['gold metal', '#D4AF37', 90, 35],
    ['satin gray ceramic', '#808080', 0, 45],
    ['shiny red metal', '#C62828', 90, 20],
    ['#a1b2c3 enamel', '#A1B2C3', 0, 35],
    ['dull black rubber', '#202020', 0, 80],
  ])(
    'maps %s to explicit appearance values',
    (text, color, metalness, roughness) => {
      expect(suggestAppearance(text)).toMatchObject({
        status: 'suggested',
        suggestion: { color, metalness, roughness, opacity: 100 },
      })
    }
  )

  it.each([
    '',
    'matte plastic',
    'make it darker',
    'more blue than before',
    'brushed aluminum',
    'transparent red glass',
    'wood grain brown',
    'round this edge',
    'matte glossy black',
    'black white plastic',
    'gold plastic',
    'red metal ceramic',
    '#12abzz paint',
    'red / blue',
    'constructor',
    'red constructor',
    '__proto__',
  ])('declines unsupported or ambiguous request %s', (text) => {
    expect(suggestAppearance(text).status).toBe('unsupported')
  })
})
