import { describe, expect, it, vi } from 'vitest'

import {
  extractExplicitColor,
  extractExplicitDimension,
  interpretLocalModelingResponse,
  isLocalModelingCandidate,
  suggestLocalModelingCommand,
} from '@src/lib/localModeling/command'

const classify = vi.hoisted(() => vi.fn())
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
    ['Change the colour of this model to green', '#00FF00'],
    ['Paint this solid #1a2b3c', '#1A2B3C'],
  ])('extracts one explicit color from %s', (prompt, expression) => {
    expect(extractExplicitColor(prompt)).toBe(expression)
  })

  it.each([
    'Make this model red and blue',
    'Change the colour of this face to green',
    'Set this model to #12345',
    'Paint this body red with 2mm coating',
    'Make this body green and set roughness to 50',
    'What colour should this model be?',
    'Make this model green and delete it',
  ])('declines ambiguous or out-of-scope color in %s', (prompt) => {
    expect(extractExplicitColor(prompt)).toBeUndefined()
  })

  it.each([
    ['Round these edges by 2 mm', '2mm'],
    ['Hollow this with 1.5 millimetres walls', '1.5mm'],
    ['Extrude this sketch .5 inches', '0.5in'],
  ])('extracts an exact dimension from %s', (prompt, expression) => {
    expect(extractExplicitDimension(prompt)).toBe(expression)
  })

  it.each([
    'Round these edges by -2mm',
    'Round these edges by 0mm',
    'Round these edges by 2mm and 3mm',
    'Round these edges by 2mm more',
    'Round these edges by 2',
    'Draw a 2mm radius arc along this edge',
    'I want the 2mm radius of this edge measured',
    'What is a 2mm fillet?',
    'Round these edges by 2mm and delete the body',
    'Round these edges by 2mm and create a cylinder',
  ])('declines an unsafe or incomplete dimension in %s', (prompt) => {
    expect(extractExplicitDimension(prompt)).toBeUndefined()
  })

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

  it.each([
    "Don't round these edges by 2mm",
    'Round these edges by 2mm and hollow this body',
    'Round these edges by 2mm, then shell the body',
    'Round these edges by 2mm and delete the body',
  ])('keeps multi-step or negated work out of Mini: %s', (prompt) => {
    expect(isLocalModelingCandidate(prompt, true)).toBe(false)
    expect(
      interpretLocalModelingResponse(
        prompt,
        response('Fillet', 'radius', '2mm')
      ).status
    ).toBe('unsupported')
  })

  it('classifies one bounded request with the on-device model', async () => {
    classify.mockResolvedValueOnce(response('Fillet', 'radius', '2 mm'))
    const signal = new AbortController().signal
    const onProgress = vi.fn()
    expect(
      await suggestLocalModelingCommand(
        'Round these edges by 2 mm',
        signal,
        onProgress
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
      'Round these edges by 2 mm',
      signal,
      onProgress,
      []
    )
  })

  it('never calls the model for a clear out-of-scope request', async () => {
    classify.mockClear()
    expect(await suggestLocalModelingCommand('Drill a 2mm hole')).toMatchObject(
      { status: 'unsupported' }
    )
    expect(classify).not.toHaveBeenCalled()
  })

  it('classifies an appearance request with the local model', async () => {
    classify.mockResolvedValueOnce(
      response('Appearance', 'color', 'green', 'model')
    )
    expect(
      await suggestLocalModelingCommand(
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
      ).status
    ).toBe('unsupported')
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

  it('discards inference when the request is cancelled', async () => {
    const request = new AbortController()
    classify.mockImplementationOnce(async () => {
      request.abort()
      return response('Fillet', 'radius', '2mm')
    })
    expect(
      await suggestLocalModelingCommand(
        'Round these edges by 2mm',
        request.signal
      )
    ).toMatchObject({ status: 'unavailable' })
  })
})
