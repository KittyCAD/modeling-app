import { describe, expect, it, vi } from 'vitest'

import {
  extractExplicitDimension,
  interpretLocalModelingResponse,
  suggestLocalModelingCommand,
} from '@src/lib/localModelingCommand'

const classify = vi.hoisted(() => vi.fn())
vi.mock('@src/lib/localModelingRuntime', () => ({
  classifyLocalModelingIntent: classify,
}))

describe('local modeling command guard', () => {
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
    'Chamfer this edge by 2mm',
    'Draw a 2mm radius arc along this edge',
    'I want the 2mm radius of this edge measured',
    'What is a 2mm fillet?',
  ])('declines an unsafe or incomplete dimension in %s', (prompt) => {
    expect(extractExplicitDimension(prompt)).toBeUndefined()
  })

  it.each([
    ['Round these edges by 2mm', 'Fillet', 'radius'],
    ['Hollow this with 1.5mm walls', 'Shell', 'thickness'],
    ['Extrude this sketch 20mm', 'Extrude', 'length'],
  ])('maps %s to the native %s argument', (prompt, command, argument) => {
    expect(
      interpretLocalModelingResponse(prompt, JSON.stringify({ command }))
    ).toMatchObject({
      status: 'suggested',
      suggestion: { command, argument },
    })
  })

  it.each([
    '{"command":"unsupported"}',
    '{"command":"Chamfer"}',
    '{"command":"constructor"}',
    '{"command":"Fillet","radius":"100mm"}',
    'Fillet',
  ])('rejects unsupported or malformed model output %s', (output) => {
    expect(
      interpretLocalModelingResponse('Round these edges by 2mm', output).status
    ).toBe('unsupported')
  })

  it('classifies one bounded request with the on-device model', async () => {
    classify.mockResolvedValueOnce('{"command":"Fillet"}')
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
      suggestion: { command: 'Fillet', expression: '2mm' },
    })
    expect(classify).toHaveBeenCalledWith(
      'Round these edges by 2 mm',
      signal,
      onProgress
    )
  })

  it('never calls the model for a clear out-of-scope request', async () => {
    classify.mockClear()
    expect(
      await suggestLocalModelingCommand('Chamfer this edge by 2mm')
    ).toMatchObject({ status: 'unsupported' })
    expect(classify).not.toHaveBeenCalled()
  })

  it('discards inference when the request is cancelled', async () => {
    const request = new AbortController()
    classify.mockImplementationOnce(async () => {
      request.abort()
      return '{"command":"Fillet"}'
    })
    expect(
      await suggestLocalModelingCommand(
        'Round these edges by 2mm',
        request.signal
      )
    ).toMatchObject({ status: 'unavailable' })
  })
})
