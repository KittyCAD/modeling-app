import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import { suggestAppearanceWithModel } from '@src/lib/appearanceSuggestions'
import metadataJson from '@src/lib/thirdParty/gpuColor/model.json'
import {
  ColorModel,
  labToRgb,
  parseMetadata,
  toHex,
} from '@src/lib/thirdParty/gpuColor/runtime'

const bytes = readFileSync('src/lib/thirdParty/gpuColor/model.bin')
const model = new ColorModel(
  parseMetadata(metadataJson),
  bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
)
const predictColor = (phrase: string) => toHex(labToRgb(model.predict(phrase)))

describe('bundled local color model', () => {
  it.each([
    ['dusty rose', '#c37273'],
    ['charcoal black', '#2b2425'],
    ['midnight blue', '#3b4c8c'],
  ])('predicts %s from the bundled weights', (phrase, color) => {
    expect(predictColor(phrase)).toBe(color)
  })

  it('turns a descriptive color into reviewable appearance values', () => {
    expect(
      suggestAppearanceWithModel('satin dusty rose plastic', predictColor)
    ).toMatchObject({
      status: 'suggested',
      suggestion: {
        color: '#C37273',
        metalness: 0,
        roughness: 45,
        opacity: 100,
      },
    })
    expect(
      suggestAppearanceWithModel('rose gold metal', predictColor)
    ).toMatchObject({
      status: 'suggested',
      suggestion: { metalness: 90, opacity: 100 },
    })
  })

  it.each([
    'round this edge',
    'make it darker',
    'transparent red glass',
    'brushed aluminum',
    'black white plastic',
    'red blue metal',
    'gold plastic',
    'matte plastic',
    'constructor',
  ])('declines out-of-scope request %s', (prompt) => {
    expect(suggestAppearanceWithModel(prompt, predictColor).status).toBe(
      'unsupported'
    )
  })

  it('keeps exact hex colors and declines invalid model output', () => {
    expect(
      suggestAppearanceWithModel('#a1b2c3 enamel', () => {
        throw new Error('Hex colors must bypass model inference')
      })
    ).toMatchObject({
      status: 'suggested',
      suggestion: { color: '#A1B2C3' },
    })
    expect(
      suggestAppearanceWithModel('dusty rose', () => 'not a color').status
    ).toBe('unsupported')
  })
})
