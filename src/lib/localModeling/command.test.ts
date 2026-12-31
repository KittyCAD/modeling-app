import {
  interpretLocalModelingResponse,
  isLocalModelingCandidate,
  possibleLocalModelingCommands,
  suggestLocalModelingCommand,
} from '@src/lib/localModeling/command'
import type { LocalModelingModel } from '@src/lib/localModeling/model'
import { describe, expect, it, vi } from 'vitest'

const classify = vi.hoisted(() => vi.fn())
const localModel = {} as LocalModelingModel
vi.mock('@src/lib/localModeling/runtime', () => ({
  prepareLocalModelingIntent: classify,
}))

const response = (
  command: string,
  argument: string,
  value: string,
  scope: 'selected' | 'model' = 'selected'
) =>
  JSON.stringify({
    command,
    parameters: { argument, value },
    target: { scope },
  })

describe('local modeling command guard', () => {
  it.each([
    ['Round these edges by 2mm', 'Fillet', 'radius', '2mm', 'selected'],
    [
      'Create a 1.5mm radius on selected edges',
      'Fillet',
      'radius',
      '1.5mm',
      'selected',
    ],
    ['Hollow this with 1.5mm walls', 'Shell', 'thickness', '1.5mm', 'selected'],
    [
      'Make the selected part hollow with 3mm walls',
      'Shell',
      'thickness',
      '3mm',
      'selected',
    ],
    [
      'Remove the selected face and leave 3mm walls',
      'Shell',
      'thickness',
      '3mm',
      'selected',
    ],
    ['Extrude this sketch 20mm', 'Extrude', 'length', '20mm', 'selected'],
    ['Extrude it 14mm', 'Extrude', 'length', '14mm', 'selected'],
    [
      'Make a 3mm solid from this profile',
      'Extrude',
      'length',
      '3mm',
      'selected',
    ],
    [
      'Change the colour of this model to green',
      'Appearance',
      'color',
      'green',
      'model',
    ],
    ['Could you make this model blue?', 'Appearance', 'color', 'blue', 'model'],
    ['Set its color to red', 'Appearance', 'color', 'red', 'selected'],
    ['Set color to blue', 'Appearance', 'color', 'blue', 'selected'],
    [
      'Make the outer shell material transparent with 35% opacity',
      'Appearance',
      'opacity',
      '35%',
      'selected',
    ],
    ['Decrease opacity to 35%', 'Appearance', 'opacity', '35%', 'selected'],
    ['Set all bodies to 70% opacity', 'Appearance', 'opacity', '70%', 'model'],
    [
      'Change the color of this model to #000080',
      'Appearance',
      'color',
      '#000080',
      'model',
    ],
    [
      'Change the color of this model to blue without changing its geometry',
      'Appearance',
      'color',
      'blue',
      'model',
    ],
  ] as const)(
    'accepts the native command, argument and value in %s',
    (prompt, command, argument, value, scope) => {
      expect(
        interpretLocalModelingResponse(
          prompt,
          response(command, argument, value, scope)
        )
      ).toMatchObject({
        status: 'suggested',
        suggestion: { command, argument, scope },
      })
    }
  )

  it.each([
    '{"command":"unsupported"}',
    '{"command":"Chamfer"}',
    '{"command":"constructor"}',
    '{"command":"Fillet","radius":"100mm"}',
    'Fillet',
    response('Fillet', 'radius', '100mm'),
    response('Fillet', 'length', '2mm'),
    response('Appearance', 'color', 'blue', 'model'),
    response('Fillet', 'radius', '2mm', 'model'),
  ])('rejects unsupported or malformed model output %s', (output) => {
    expect(
      interpretLocalModelingResponse('Round these edges by 2mm', output).status
    ).toBe('unsupported')
  })

  it('keeps round and bevel requests on their distinct edge operations', () => {
    expect(possibleLocalModelingCommands('Round this edge by 2 mm')).toEqual([
      'Fillet',
      'unsupported',
    ])
    expect(
      possibleLocalModelingCommands('Put a 2 mm radius on this edge')
    ).toEqual(['Fillet', 'unsupported'])
    expect(possibleLocalModelingCommands('Bevel this edge by 2 mm')).toEqual([
      'Chamfer',
      'unsupported',
    ])
    expect(
      possibleLocalModelingCommands('Chamfer this edge with a 2 mm radius')
    ).toEqual(['unsupported'])
    expect(
      interpretLocalModelingResponse(
        'Put a 2 mm radius on this edge',
        response('Chamfer', 'length', '2 mm')
      ).status
    ).toBe('unsupported')
  })

  it('only offers commands whose target matches a named dimension edit', () => {
    expect(
      possibleLocalModelingCommands('increase column height to 3mm', [
        'columnHeight',
        'columnWidth',
      ])
    ).toEqual(['parameter.edit', 'unsupported'])
  })

  it('only offers transforms with their required axis and Shell with wall intent', () => {
    expect(possibleLocalModelingCommands('Pull this profile up 5cm')).toEqual([
      'Extrude',
      'unsupported',
    ])
    expect(
      possibleLocalModelingCommands(
        'Give the selected sketch 3 inches of depth'
      )
    ).toEqual(['Extrude', 'unsupported'])
    expect(
      possibleLocalModelingCommands('Move this body 5mm along X')
    ).toContain('Translate')
    expect(
      possibleLocalModelingCommands('Can you shell this with 2mm walls')
    ).toContain('Shell')
  })

  it.each([
    "Don't round these edges by 2mm",
    'Round these edges by 2mm and hollow this body',
    'Round these edges by 2mm, then shell the body',
    'Round these edges by 2mm and delete the body',
  ])('rejects multi-step or negated model proposals: %s', (prompt) => {
    expect(isLocalModelingCandidate(prompt)).toBe(true)
    expect(
      interpretLocalModelingResponse(
        prompt,
        response('Fillet', 'radius', '2mm')
      ).status
    ).toBe('unsupported')
  })

  it('rejects a material edit that also asks to shell the body', () => {
    expect(
      interpretLocalModelingResponse(
        'Shell this body with 3mm walls and set opacity to 40%',
        response('Appearance', 'opacity', '40%')
      ).status
    ).toBe('unsupported')
  })

  it.each([
    ['The panel needs to be 16 inches high', 'Extrude', 'length', '16in'],
    ['Make it 3mm', 'Extrude', 'length', '3mm'],
    ['This is a 33mm wall', 'Shell', 'thickness', '33mm'],
    ['The corner is 45mm tall', 'Chamfer', 'length', '45mm'],
    ['This edge has a 2mm radius', 'Fillet', 'radius', '2mm'],
    ['Solid color white', 'Appearance', 'color', 'white'],
    ['Make a blue print from this model', 'Appearance', 'color', 'blue'],
    ['Make this clip opening 30% open', 'Appearance', 'opacity', '30%'],
    ['Make this edge round beside a 6mm edge', 'Fillet', 'radius', '6mm'],
    [
      'Make another version of this 175mm tall sign with round corners',
      'Fillet',
      'radius',
      '175mm',
    ],
    [
      'Even if this face shell is 1cm thick, how would you locate the eye sockets?',
      'Shell',
      'thickness',
      '1cm',
    ],
    [
      'Add a 1mm chamfer only to the upper edges, avoiding the side edges',
      'Chamfer',
      'length',
      '1mm',
    ],
    ['Print this part. Change it to purple.', 'Appearance', 'color', 'purple'],
    [
      'The clearance beside this wall is 8mm. Does the clip fit? Make it as wide as possible.',
      'Shell',
      'thickness',
      '8mm',
    ],
    [
      'Metalness is 100%? Adjust roughness to your recommendation.',
      'Appearance',
      'roughness',
      '100%',
    ],
    [
      'Change this bar into an oval. Color the frame gray.',
      'Appearance',
      'color',
      'gray',
    ],
    [
      'Keep the depth 1mm, and add the maximum possible fillet to this edge.',
      'Fillet',
      'radius',
      '1mm',
    ],
    [
      'Remove the selected face and extend the drawers to 300mm.',
      'Shell',
      'thickness',
      '300mm',
    ],
    ['The thumbnail is number 2', 'Scale', 'factor', '2'],
    ['Make it 1.25', 'Scale', 'factor', '1.25'],
  ])(
    'requires explicit edit intent before auto-applying %s',
    (prompt, command, argument, value) => {
      expect(
        interpretLocalModelingResponse(
          prompt,
          response(command, argument, value)
        ).status
      ).toBe('unsupported')
    }
  )

  it.each([
    ['Recolor the top layer white', 'Appearance', 'color', 'white'],
    ['Make it a full CAD model in green', 'Appearance', 'color', 'green'],
    ['Make a cube with 50% opacity', 'Appearance', 'opacity', '50%'],
    [
      'Round these edges by 1mm and skip any that fail',
      'Fillet',
      'radius',
      '1mm',
    ],
    [
      'Change this shape to be like a toy and color it blue',
      'Appearance',
      'color',
      'blue',
    ],
    ['This white cabinet is a reference model', 'Appearance', 'color', 'white'],
    [
      'Redesign this white cabinet to be larger',
      'Appearance',
      'color',
      'white',
    ],
  ])(
    'rejects an edit that drops a requested constraint: %s',
    (prompt, command, argument, value) => {
      expect(
        interpretLocalModelingResponse(
          prompt,
          response(command, argument, value)
        ).status
      ).toBe('unsupported')
    }
  )

  it.each([
    ['Make this red with 2mm thickness', 'Shell', 'thickness'],
    ['Make edges 2mm rounder', 'Fillet', 'radius'],
    ['Change this extrusion to 2mm', 'Extrude', 'length'],
    ['Make the selected sketch 2mm wider', 'Extrude', 'length'],
    ['Create a 2mm rounded rectangle', 'Fillet', 'radius'],
    ['Trim the selected profile by 2mm', 'Extrude', 'length'],
    ['Add 2mm thickness to the selected face', 'Shell', 'thickness'],
    ['Create a 2mm plane', 'Offset plane', 'offset'],
    ['I have a 2mm fillet', 'Fillet', 'radius'],
    ['Set wall thickness to 2mm', 'Shell', 'thickness'],
    ['Give this profile a 2mm radius', 'Fillet', 'radius'],
  ])('rejects a wrong command proposal for %s', (prompt, command, argument) => {
    expect(
      interpretLocalModelingResponse(prompt, response(command, argument, '2mm'))
        .status
    ).toBe('unsupported')
  })

  it('classifies one bounded request with the on-device model', async () => {
    classify.mockResolvedValueOnce(response('Fillet', 'radius', '2 mm'))
    const signal = new AbortController().signal
    expect(
      await suggestLocalModelingCommand(
        localModel,
        'Round these edges by 2 mm',
        signal
      )
    ).toMatchObject({
      status: 'suggested',
      suggestion: {
        command: 'Fillet',
        argument: 'radius',
        expression: '2mm',
        scope: 'selected',
      },
    })
    expect(classify).toHaveBeenCalledWith(
      localModel,
      'Round these edges by 2 mm',
      signal,
      []
    )
  })

  it('lets Mini classify a request without a value and rejects unsupported work', async () => {
    classify.mockClear()
    classify.mockResolvedValueOnce('{"command":"unsupported"}')
    expect(
      await suggestLocalModelingCommand(localModel, 'Drill a hole')
    ).toMatchObject({
      status: 'unsupported',
    })
    expect(classify).toHaveBeenCalledWith(
      localModel,
      'Drill a hole',
      undefined,
      []
    )
  })

  it('lets Qwen classify a novel phrasing and rejects an unsupported action', async () => {
    classify.mockResolvedValueOnce(response('Fillet', 'radius', '2mm'))
    expect(
      await suggestLocalModelingCommand(localModel, 'Rouund these edges by 2mm')
    ).toMatchObject({ status: 'suggested', suggestion: { command: 'Fillet' } })
    classify.mockResolvedValueOnce('{"command":"unsupported"}')
    expect(
      await suggestLocalModelingCommand(localModel, 'Drill a 2mm hole')
    ).toMatchObject({ status: 'unsupported' })
    expect(classify).toHaveBeenLastCalledWith(
      localModel,
      'Drill a 2mm hole',
      undefined,
      []
    )
    expect(
      interpretLocalModelingResponse(
        'Drill a 2mm hole',
        response('Fillet', 'radius', '2mm')
      ).status
    ).toBe('unsupported')
  })

  it('classifies an appearance request with the local model', async () => {
    classify.mockResolvedValueOnce(
      response('Appearance', 'color', 'green', 'model')
    )
    expect(
      await suggestLocalModelingCommand(
        localModel,
        'Change the colour of this model to green'
      )
    ).toMatchObject({
      status: 'suggested',
      suggestion: {
        command: 'Appearance',
        argument: 'color',
        expression: '#00FF00',
        scope: 'model',
      },
    })
  })

  it('uses explicit whole-model scope when Qwen proposes a selected color edit', () => {
    expect(
      interpretLocalModelingResponse(
        'Could you make this model blue?',
        response('Appearance', 'color', 'blue', 'selected')
      )
    ).toMatchObject({
      status: 'suggested',
      suggestion: { command: 'Appearance', scope: 'model' },
    })
  })

  it('accepts a percentage property inferred from a synonym or typo', () => {
    for (const prompt of [
      'Make this body 40% opaque',
      'Set opasitty of this body to 40%',
    ]) {
      expect(
        interpretLocalModelingResponse(
          prompt,
          response('Appearance', 'opacity', '40%')
        )
      ).toMatchObject({
        status: 'suggested',
        suggestion: { command: 'Appearance', argument: 'opacity' },
      })
    }
  })

  it('does not treat percent transparency as percent opacity', () => {
    const prompt = 'Make this body 40% transparent'
    expect(possibleLocalModelingCommands(prompt)).toEqual(['unsupported'])
    expect(
      interpretLocalModelingResponse(
        prompt,
        response('Appearance', 'opacity', '40%')
      ).status
    ).toBe('unsupported')
  })

  it.each([
    'Move this body −5 mm along X',
    'Move this body - 5 mm along X',
    'Move this body minus 5 mm along X',
    'Move this body 5 mm left along X',
    'Move this body 5 mm down along Z',
    'Rotate this body clockwise 30 degrees around Z',
  ])('rejects ambiguous signed or directional values: %s', (prompt) => {
    expect(possibleLocalModelingCommands(prompt)).toEqual(['unsupported'])
  })

  it('does not turn a Unicode minus into a positive move', () => {
    expect(
      interpretLocalModelingResponse(
        'Move this body −5 mm along X',
        response('Translate', 'x', '5mm')
      ).status
    ).toBe('unsupported')
  })

  it('keeps an ambiguous appearance request on the selected target', () => {
    expect(
      interpretLocalModelingResponse(
        'change the colour of this to green',
        response('Appearance', 'color', 'green', 'model')
      )
    ).toEqual({
      status: 'suggested',
      suggestion: {
        command: 'Appearance',
        argument: 'color',
        expression: '#00FF00',
        scope: 'selected',
      },
    })
    expect(
      interpretLocalModelingResponse(
        'change the colour of this model to green',
        response('Appearance', 'color', 'green', 'selected')
      )
    ).toMatchObject({
      status: 'suggested',
      suggestion: { scope: 'model' },
    })
  })

  it('accepts Qwen choosing an existing parameter for a shorter name', () => {
    const prompt = 'Change Height to 10 mm'
    const proposal = JSON.stringify({
      command: 'parameter.edit',
      parameters: { argument: 'value', value: '10 mm' },
      target: { scope: 'named', name: 'blockHeight' },
    })
    expect(
      interpretLocalModelingResponse(prompt, proposal, [
        'blockWidth',
        'blockDepth',
        'blockHeight',
      ])
    ).toEqual({
      status: 'suggested',
      suggestion: {
        command: 'parameter.edit',
        argument: 'value',
        expression: '10mm',
        scope: 'named',
        targetName: 'blockHeight',
      },
    })
    expect(interpretLocalModelingResponse(prompt, proposal).status).toBe(
      'unsupported'
    )
    expect(
      interpretLocalModelingResponse('Change the height to 10 mm', proposal, [
        'blockWidth',
        'blockHeight',
      ]).status
    ).toBe('suggested')
    expect(
      interpretLocalModelingResponse(
        'Set height of this box to 10 mm',
        proposal,
        ['blockWidth', 'blockHeight']
      ).status
    ).toBe('suggested')
    expect(
      interpretLocalModelingResponse(
        'Increase block height to 10 mm',
        proposal,
        ['blockWidth', 'blockHeight']
      ).status
    ).toBe('suggested')
    expect(
      interpretLocalModelingResponse(
        'Increase block height by 10 mm',
        proposal,
        ['blockWidth', 'blockHeight']
      ).status
    ).toBe('unsupported')
    expect(
      interpretLocalModelingResponse(
        'Change the block height to 10 mm',
        proposal,
        ['blockWidth', 'blockHeight']
      ).status
    ).toBe('suggested')
    expect(
      interpretLocalModelingResponse(
        'Change the hig\u0068t of the block to 10 mm',
        proposal,
        ['blockWidth', 'blockHeight']
      ).status
    ).toBe('suggested')
    expect(
      interpretLocalModelingResponse(prompt, proposal, [
        'frontHeight',
        'backHeight',
        'blockHeight',
      ]).status
    ).toBe('unsupported')
    expect(
      interpretLocalModelingResponse(prompt, proposal, [
        'blockWidth',
        'blockDepth',
      ]).status
    ).toBe('unsupported')
    expect(
      interpretLocalModelingResponse(
        ['Change Hei', 'gth to 10 mm'].join(''),
        proposal,
        ['blockWidth', 'blockDepth', 'blockHeight']
      ).status
    ).toBe('suggested')
    expect(
      interpretLocalModelingResponse('Change flying to 10 mm', proposal, [
        'blockWidth',
        'blockDepth',
        'blockHeight',
      ]).status
    ).toBe('unsupported')
  })

  it('rejects a Qwen target that conflicts with an exact parameter name', () => {
    expect(
      interpretLocalModelingResponse(
        'Change blockHeight to 10 mm',
        JSON.stringify({
          command: 'parameter.edit',
          parameters: { argument: 'value', value: '10 mm' },
          target: { scope: 'named', name: 'blockWidth' },
        }),
        ['blockHeight', 'blockWidth']
      ).status
    ).toBe('unsupported')
  })

  it('accepts an explicit axis described as a direction', () => {
    expect(
      interpretLocalModelingResponse(
        'Translate the selected body 4mm in the X direction',
        response('Translate', 'x', '4 mm')
      )
    ).toMatchObject({
      status: 'suggested',
      suggestion: { command: 'Translate', argument: 'x', expression: '4mm' },
    })
  })

  it('discards inference when the request is cancelled', async () => {
    const request = new AbortController()
    classify.mockImplementationOnce(async () => {
      request.abort()
      return response('Fillet', 'radius', '2mm')
    })
    expect(
      await suggestLocalModelingCommand(
        localModel,
        'Round these edges by 2mm',
        request.signal
      )
    ).toMatchObject({ status: 'unavailable' })
  })
})
