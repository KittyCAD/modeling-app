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

  test('accepts a selected-face Appearance assignment for the requested color', async () => {
    const input = {
      code: 'block = extrude(region001, length = 12mm)',
      selection:
        'Selected Body: block; Selected Face: faceId(block, index = 4)',
      prompt: 'change the colour of this to white',
    }
    generateLocalKclEdit.mockResolvedValue(
      '{"append":"appearance001 = appearance(block, color = \\"#FFFFFF\\")"}'
    )
    expect(await suggestLocalKclEdit(input)).toEqual({
      status: 'generated',
      append: 'appearance001 = appearance(block, color = "#FFFFFF")',
    })
    expect(generateLocalKclEdit).toHaveBeenCalledWith(
      input,
      undefined,
      undefined
    )
  })

  test.each([
    'appearance(color = "#FFFFFF")',
    'appearance001 = appearance(otherBody, color = "#FFFFFF")',
    'appearance001 = appearance(block, color = "#00FF00")',
  ])(
    'rejects an incomplete or mismatched Appearance edit: %s',
    async (append) => {
      generateLocalKclEdit.mockResolvedValue(JSON.stringify({ append }))
      expect(
        await suggestLocalKclEdit({
          code: 'block = extrude(region001, length = 12mm)',
          selection:
            'Selected Body: block; Selected Face: faceId(block, index = 4)',
          prompt: 'change the colour of this to white',
        })
      ).toMatchObject({ status: 'unsupported' })
    }
  )

  test('requires one selected solid or its face for a color edit', async () => {
    expect(
      await suggestLocalKclEdit({
        code: 'block = extrude(region001, length = 12mm)',
        selection: 'Selected Body: block; Selected Edge: { sideFaces = [] }',
        prompt: 'change the colour of this to white',
      })
    ).toMatchObject({ status: 'unsupported' })
    expect(
      await suggestLocalKclEdit({
        code: 'block = extrude(region001, length = 12mm)',
        selection: 'Selected Body: block[0]',
        prompt: 'change the colour of this to white',
      })
    ).toMatchObject({ status: 'unsupported' })
    expect(generateLocalKclEdit).not.toHaveBeenCalled()
  })

  test('rejects a generated dimension that drops the requested unit', async () => {
    generateLocalKclEdit.mockResolvedValue(
      '{"append":"shell001 = shell(block, faces = [faceId(block, index = 4)], thickness = 0.125)"}'
    )
    expect(
      await suggestLocalKclEdit({
        code: 'block = extrude(region001, length = 12in)',
        selection:
          'Selected Body: block; Selected Face: faceId(block, index = 4)',
        prompt: 'Shell this with 0.125 in walls',
      })
    ).toMatchObject({ status: 'unsupported' })
  })

  test('rejects a mixed dimension and color edit', async () => {
    generateLocalKclEdit.mockResolvedValue(
      '{"append":"fillet001 = fillet(block, edges = [], radius = 2mm)"}'
    )
    expect(
      await suggestLocalKclEdit({
        code: 'block = extrude(region001, length = 12mm)',
        selection: 'Selected Body: block; Selected Edge: { sideFaces = [] }',
        prompt: 'Round this edge by 2 mm and make it red',
      })
    ).toMatchObject({ status: 'unsupported' })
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
