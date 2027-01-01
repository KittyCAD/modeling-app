import { bounds } from '@src/lib/printing/geometry'
import { exportPart, listParts, type Source } from '@src/lib/printing/part'
import { describe, expect, it, vi } from 'vitest'

function part() {
  const bytes = new Uint8Array(134)
  const data = new DataView(bytes.buffer)
  data.setUint32(80, 1, true)
  data.setFloat32(96, 10, true)
  data.setFloat32(112, 20, true)
  data.setFloat32(128, 30, true)
  return bytes
}
const reply = (type: string, data: unknown) => [
  {
    success: true,
    resp: { type: 'modeling', data: { modeling_response: { type, data } } },
  },
]
function scene() {
  const send = vi.fn<Source['send']>(async (cmd) => {
    switch (cmd.type) {
      case 'scene_get_entity_ids':
        return reply(cmd.type, {
          entity_ids: [['plate', 'tool', 'sheet', 'bolt']],
        })
      case 'object_is_hidden':
        return reply(cmd.type, {
          hidden: ['visible', 'hidden', 'visible', 'visible'],
        })
      case 'entity_get_parent_id':
        return reply(cmd.type, { entity_id: 'bolt' })
      case 'solid3d_get_body_type':
        return reply(cmd.type, {
          body_type: cmd.object_id === 'sheet' ? 'surface' : 'solid',
        })
      case 'export3d':
        return [
          {
            success: true,
            resp: { type: 'export', data: { files: [{ contents: part() }] } },
          },
        ]
    }
  })
  const source: Source = {
    name: 'part.kcl',
    current: () => true,
    send,
    selected: [{ type: 'face', face_id: 'pick' }],
  }
  return { send, source }
}

describe('single-body export', () => {
  it('maps a picked face to its visible solid and requests just that ID in millimeters', async () => {
    const { source, send } = scene()
    const parts = await listParts(source)
    expect(parts.map((p) => [p.id, p.selected])).toEqual([
      ['plate', false],
      ['bolt', true],
    ])
    const mesh = await exportPart(source, parts[1].id)
    expect(send).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: 'export3d',
        entity_ids: ['bolt'],
        format: expect.objectContaining({
          units: 'mm',
          storage: 'binary',
          type: 'stl',
        }),
      })
    )
    expect(mesh.size).toEqual([10, 20, 30])
  })
  it('does not fall back to all geometry on a missing target or unknown visibility', async () => {
    const { source, send } = scene()
    await expect(exportPart(source, '')).rejects.toThrow(/Select/)
    expect(send).not.toHaveBeenCalled()
    send
      .mockResolvedValueOnce(
        reply('scene_get_entity_ids', { entity_ids: [['a']] })
      )
      .mockResolvedValueOnce(reply('object_is_hidden', { hidden: [] }))
    await expect(listParts(source)).rejects.toThrow(/visible/)
    expect(send).toHaveBeenCalledTimes(2)
  })
  it('rejects stale replies, invalid counts and nonfinite coordinates', async () => {
    const { source, send } = scene()
    send.mockImplementationOnce(async () => {
      source.current = () => false
      return reply('scene_get_entity_ids', { entity_ids: [['d']] })
    })
    await expect(listParts(source)).rejects.toThrow(/changed/)
    const bytes = part()
    expect(bounds(bytes.slice(1))).toBeInstanceOf(Error)
    new DataView(bytes.buffer).setFloat32(96, NaN, true)
    expect(bounds(bytes)).toBeInstanceOf(Error)
  })
})
