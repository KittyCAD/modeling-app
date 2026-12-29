import { describe, expect, it } from 'vitest'

import {
  interpretLocalModelingResponse,
  isLocalModelingCandidate,
} from '@src/lib/localModeling/command'
import { parseSimpleEditCandidate } from '@src/lib/localModeling/simpleEdits'

const cases = [
  ['Bevel these edges by 2 mm', 'Chamfer', 'length', '2mm'],
  ['Offset this plane by -10 mm', 'Offset plane', 'offset', '-10mm'],
  ['Move this body 5 mm along X', 'Translate', 'x', '5mm'],
  ['Rotate this body 30 degrees around Z', 'Rotate', 'angle', '30deg'],
  ['Scale this body by 1.2', 'Scale', 'factor', '1.2'],
  ['Set opacity of this body to 40%', 'Appearance', 'opacity', '40'],
  ['Set roughness of this body to 60%', 'Appearance', 'roughness', '60'],
  ['Set metalness of this body to 75%', 'Appearance', 'metalness', '75'],
  [
    'Set backface color of this body to blue',
    'Appearance',
    'backfaceColor',
    '#0000FF',
  ],
  ['Change blockHeight to 25 mm', 'parameter.edit', 'value', '25mm'],
] as const

describe('bounded simple edits', () => {
  it.each(cases)(
    'accepts %s only when the model agrees with the exact command and value',
    (prompt, command, argument, expression) => {
      const candidate = parseSimpleEditCandidate(prompt)
      expect(candidate?.suggestion).toMatchObject({
        command,
        argument,
        expression,
      })
      const suggestion = candidate!.suggestion
      expect(
        isLocalModelingCandidate(prompt, candidate!.requiresSelection)
      ).toBe(true)
      expect(
        interpretLocalModelingResponse(
          prompt,
          JSON.stringify({
            command,
            argument,
            value:
              argument === 'opacity' ||
              argument === 'roughness' ||
              argument === 'metalness'
                ? `${expression}%`
                : expression,
            scope: suggestion.scope,
            ...(suggestion.axis ? { axis: suggestion.axis } : {}),
            ...(suggestion.targetName
              ? { targetName: suggestion.targetName }
              : {}),
          })
        )
      ).toEqual({ status: 'suggested', suggestion })
    }
  )

  it.each([
    'Move this body 5 mm',
    'Rotate this body 30 degrees',
    'Scale this body by 120%',
    'Scale this body by 2mm',
    'Scale this body by 2 inches',
    'Set opacity of this body to 140%',
    'Bevel these edges by 2 mm and delete the body',
    'Offset this plane by 10 mm then extrude it',
    'Change this extrusion to 25 mm',
    'Set this to 25 mm',
    'Drill a 2 mm hole in this body',
  ])(
    'leaves an incomplete or multi-action prompt to Zookeeper: %s',
    (prompt) => {
      expect(parseSimpleEditCandidate(prompt)).toBeUndefined()
      expect(isLocalModelingCandidate(prompt, true)).toBe(false)
    }
  )

  it('rejects a model change to the axis, parameter, or target', () => {
    expect(
      interpretLocalModelingResponse(
        'Rotate this body 30 degrees around Z',
        JSON.stringify({
          command: 'Rotate',
          argument: 'angle',
          value: '30deg',
          scope: 'selected',
          axis: 'X',
        })
      ).status
    ).toBe('unsupported')
    expect(
      interpretLocalModelingResponse(
        'Set opacity of this body to 40%',
        JSON.stringify({
          command: 'Appearance',
          argument: 'roughness',
          value: '40%',
          scope: 'selected',
        })
      ).status
    ).toBe('unsupported')
    expect(
      interpretLocalModelingResponse(
        'Change blockHeight to 25 mm',
        JSON.stringify({
          command: 'parameter.edit',
          argument: 'value',
          value: '25mm',
          scope: 'named',
          targetName: 'blockWidth',
        })
      ).status
    ).toBe('unsupported')
  })
})
