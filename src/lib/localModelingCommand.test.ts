import { describe, expect, it, vi } from 'vitest'

import {
  extractExplicitDimension,
  interpretLocalModelingResponse,
  LOCAL_MODEL_NAME,
  suggestLocalModelingCommand,
} from '@src/lib/localModelingCommand'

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

  it('sends only a bounded classification request to the local model', async () => {
    const fetcher = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(
          JSON.stringify({ message: { content: '{"command":"Fillet"}' } }),
          { status: 200 }
        )
    )
    expect(
      await suggestLocalModelingCommand(
        'Round these edges by 2 mm',
        undefined,
        fetcher
      )
    ).toMatchObject({
      status: 'suggested',
      suggestion: { command: 'Fillet', expression: '2mm' },
    })
    expect(fetcher).toHaveBeenCalledOnce()
    const [url, init] = fetcher.mock.calls[0]
    expect(url).toBe('http://127.0.0.1:11434/api/chat')
    const body = JSON.parse(String(init?.body))
    expect(body.model).toBe(LOCAL_MODEL_NAME)
    expect(body.messages.at(-1).content).toBe('Round these edges by 2 mm')
    expect(body.format.properties.command.enum).toContain('unsupported')
  })

  it('never calls the model for a clear out-of-scope request', async () => {
    const fetcher = vi.fn()
    expect(
      await suggestLocalModelingCommand(
        'Chamfer this edge by 2mm',
        undefined,
        fetcher
      )
    ).toMatchObject({ status: 'unsupported' })
    expect(fetcher).not.toHaveBeenCalled()
  })
})
