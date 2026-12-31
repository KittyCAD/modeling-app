import { describe, expect, it } from 'vitest'
import {
  supported as developmentSupported,
  adversarialSupported,
} from '@src/lib/localModeling/corpus'

import {
  interpretLocalModelingResponse,
  isLocalModelingCandidate,
} from '@src/lib/localModeling/command'

const supported = [
  ['Bevel these edges by 2 mm', 'Chamfer', 'length', '2mm'],
  ['Offset this plane by -10 mm', 'Offset plane', 'offset', '-10mm'],
  ['Move this body 5 mm along X', 'Translate', 'x', '5mm'],
  ['Rotate this body 30 degrees around Z', 'Rotate', 'angle', '30deg'],
  ['Scale this body by 1.2', 'Scale', 'factor', '1.2'],
  ['Set opacity of this body to 40%', 'Appearance', 'opacity', '40'],
  ['change the opasity of this model to 40%', 'Appearance', 'opacity', '40'],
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

describe('catalog proposal validation', () => {
  it.each([...developmentSupported, ...adversarialSupported])(
    'keeps a supported prompt eligible for Mini: %s',
    (prompt) => {
      expect(isLocalModelingCandidate(prompt)).toBe(true)
    }
  )

  it.each(supported)(
    'lets Mini supply the parameter for %s',
    (prompt, command, argument, expression) => {
      expect(isLocalModelingCandidate(prompt)).toBe(true)
      const proposal = {
        command,
        parameters: {
          argument,
          value:
            argument === 'opacity' ||
            argument === 'roughness' ||
            argument === 'metalness'
              ? `${expression}%`
              : expression,
          ...(command === 'Rotate' ? { axis: 'Z' } : {}),
        },
        target: {
          scope:
            command === 'parameter.edit'
              ? 'named'
              : prompt.includes('this model')
                ? 'model'
                : 'selected',
          ...(command === 'parameter.edit' ? { name: 'blockHeight' } : {}),
        },
      }
      expect(
        interpretLocalModelingResponse(
          prompt,
          JSON.stringify(proposal),
          command === 'parameter.edit' ? ['blockHeight'] : []
        )
      ).toEqual({
        status: 'suggested',
        suggestion: {
          command,
          argument,
          expression,
          scope: proposal.target.scope,
          ...(command === 'Rotate' ? { axis: 'Z' } : {}),
          ...(command === 'parameter.edit'
            ? { targetName: 'blockHeight' }
            : {}),
        },
      })
    }
  )

  it.each([
    'Move this body 5 mm',
    'Rotate this body 30 degrees',
    'Scale this body by 120%',
    'Scale this body by 2mm',
    'Set opacity of this body to 140%',
    'Bevel these edges by 2 mm and delete the body',
    'Offset this plane by 10 mm then extrude it',
    'Change this extrusion to 25 mm',
    'Set this to 25 mm',
    'Drill a 2 mm hole in this body',
    'Fillet this edge 2 mm and make it red',
  ])('rejects unsafe or incomplete proposals for %s', (prompt) => {
    const proposal = JSON.stringify({
      command: 'Fillet',
      parameters: { argument: 'radius', value: '2mm' },
      target: { scope: 'selected' },
    })
    expect(interpretLocalModelingResponse(prompt, proposal).status).toBe(
      'unsupported'
    )
  })

  it('rejects a hole request that Qwen misclassified as Extrude', () => {
    expect(
      interpretLocalModelingResponse(
        'Drill a 3mm hole',
        JSON.stringify({
          command: 'Extrude',
          parameters: { argument: 'length', value: '3 mm' },
          target: { scope: 'selected' },
        })
      ).status
    ).toBe('unsupported')
  })

  it('rejects a model change to the axis, property, target, or value', () => {
    const cases = [
      [
        'Rotate this body 30 degrees around Z',
        {
          command: 'Rotate',
          parameters: { argument: 'angle', value: '30deg', axis: 'X' },
          target: { scope: 'selected' },
        },
      ],
      [
        'Set opacity of this body to 40%',
        {
          command: 'Appearance',
          parameters: { argument: 'roughness', value: '40%' },
          target: { scope: 'selected' },
        },
      ],
      [
        'Change blockHeight to 25 mm',
        {
          command: 'parameter.edit',
          parameters: { argument: 'value', value: '25mm' },
          target: { scope: 'named', name: 'blockWidth' },
        },
      ],
      [
        'Bevel these edges by 2mm',
        {
          command: 'Chamfer',
          parameters: { argument: 'length', value: '3mm' },
          target: { scope: 'selected' },
        },
      ],
    ] as const
    for (const [prompt, proposal] of cases)
      expect(
        interpretLocalModelingResponse(prompt, JSON.stringify(proposal)).status
      ).toBe('unsupported')
  })
})
