import type {
  GdtAnnotationDefinition,
  GdtFeatureControl,
} from '@rust/kcl-lib/bindings/Artifact'
import {
  MBD_GLYPHS,
  layoutControlText,
  layoutDatum,
} from '@src/clientSideScene/localRenderer/mbd/layout'
import { expect, it } from 'vitest'

const axis = (x: number, y: number, z: number) => ({ x, y, z, units: null })

it('lays out a datum like the engine', () => {
  // KCL's defaults: a 10 mm font, offset (100, 100) and a dot leader.
  const control: GdtFeatureControl = {
    target: { type: 'entity', id: 'face' },
    leaderPosition: { type: 'normalizedPos', x: 0.5, y: 0.5 },
    leaderType: 'dot',
    leaderScale: 5,
    definedDatum: 'A',
    precision: 0,
  }
  const definition = featureControlDefinition(control)
  // The engine's triangle text box at 36 pt: 104 px line height plus 4 px.
  const layout = layoutDatum(definition, control, () => ({
    width: 70,
    height: 108,
  }))

  // At font scale 1.25: shoulder 18.75, padding 2.5, text size 6.25 and
  // 0.1875 mm per font pixel.
  // Triangle: padding 0.1875 * 0.83 * 36 = 5.6025, so its top is at y 105.6025.
  // It is 0.1875 * 108 - 5.6025 = 14.6475 tall, then a 12.5 setback line.
  expect(rounded(layout?.lines)).toEqual([
    {
      points: [
        [0, 0],
        [100, 100],
        [118.75, 100],
      ],
      widthPx: 3,
      depthBias: 0,
    },
    {
      points: [
        [120.875, 90.955],
        [120.875, 78.455],
      ],
      widthPx: 1,
      depthBias: 2,
    },
  ])
  expect(layout?.dots).toEqual([
    { position: [0, 0], sizePx: 15.625, depthBias: 1 },
  ])
  expect(
    rounded(
      layout?.labels.map(({ text, position, depthBias }) => [
        text,
        position,
        depthBias,
      ])
    )
  ).toEqual([
    [MBD_GLYPHS.datumTriangle, [121.25, 105.6025], 1],
    [expect.stringContaining('A'), [121.25, 78.455], 0],
  ])
})

it('rounds a tolerance tie to even, like the engine', () => {
  const control: GdtFeatureControl = {
    target: { type: 'entity', id: 'face' },
    leaderPosition: { type: 'normalizedPos', x: 0.5, y: 0.5 },
    leaderType: 'dot',
    leaderScale: 5,
    controlFrame: {
      characteristic: 'flatness',
      diameter: false,
      tolerance: 0.125,
      datums: [],
    },
    precision: 2,
  }
  const layout = layoutControlText(featureControlDefinition(control), control)
  // Without the backward underlines that follow each character.
  const text = layout?.labels[0]?.text.replace(/[_`\\]/g, '')
  expect(text).toContain('|.12}')
})

// KCL's defaults: a 10 mm font and offset (100, 100).
function featureControlDefinition(
  control: GdtFeatureControl
): GdtAnnotationDefinition {
  return {
    plane: {
      origin: { ...axis(0, 0, 0), units: 'mm' },
      xAxis: axis(1, 0, 0),
      yAxis: axis(0, 1, 0),
      zAxis: axis(0, 0, 1),
    },
    offset: [100, 100],
    fontScale: 1.25,
    fontPointSize: 36,
    units: 'mm',
    kind: { type: 'featureControl', ...control },
  }
}

function rounded(value: unknown) {
  return JSON.parse(
    JSON.stringify(value, (_, v) =>
      typeof v === 'number' ? Math.round(v * 1e6) / 1e6 : v
    )
  )
}
