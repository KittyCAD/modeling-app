import {
  interpretLocalKclEditResponse,
  suggestLocalKclEdit,
} from '@src/lib/localKclEdit'
import { beforeEach, describe, expect, test, vi } from 'vitest'

const generateLocalKclEdit = vi.hoisted(() => vi.fn())
vi.mock('@src/lib/localModelingRuntime', () => ({ generateLocalKclEdit }))

beforeEach(() => generateLocalKclEdit.mockReset())

describe('local KCL edit response', () => {
  test('accepts one model-written KCL statement', () => {
    expect(
      interpretLocalKclEditResponse(
        '{"append":"extrude001 = extrude(region001, length = 20mm)"}'
      )
    ).toEqual({
      status: 'generated',
      append: 'extrude001 = extrude(region001, length = 20mm)',
    })
  })

  test.each([
    'not JSON',
    '{"append":42}',
    '{"append":"feature = extrude(region001, length = 2mm)","other":"x"}',
  ])('rejects malformed generation %s', (response) => {
    expect(interpretLocalKclEditResponse(response).status).toBe('unavailable')
  })

  test('treats an empty edit as unsupported', () => {
    expect(interpretLocalKclEditResponse('{"append":""}').status).toBe(
      'unsupported'
    )
  })

  test('sends current source, selection, and request to the model', async () => {
    generateLocalKclEdit.mockResolvedValue(
      '{"append":"extrude001 = extrude(region001, length = 20mm)"}'
    )
    const input = {
      code: 'region001 = region(segments = [sketch001.circle1])',
      selection: 'Selected Profile: region001',
      prompt: 'Extrude this sketch 20mm',
    }
    const signal = new AbortController().signal
    const onProgress = vi.fn()
    expect(await suggestLocalKclEdit(input, signal, onProgress)).toMatchObject({
      status: 'generated',
    })
    expect(generateLocalKclEdit).toHaveBeenCalledWith(input, signal, onProgress)
  })

  test('does not invoke the model for an oversized KCL file', async () => {
    expect(
      await suggestLocalKclEdit({
        code: 'x'.repeat(5_001),
        selection: 'None',
        prompt: 'Extrude this sketch 20mm',
      })
    ).toMatchObject({ status: 'unavailable' })
    expect(generateLocalKclEdit).not.toHaveBeenCalled()
  })
})
