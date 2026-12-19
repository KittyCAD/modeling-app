import {
  fieldMesh,
  packField,
} from '@src/clientSideScene/localRenderer/implicit/field'
import { describe, expect, it, vi } from 'vitest'

function fixture() {
  return {
    version: 1,
    revision: 0,
    body: 'test',
    bounds: [
      [-2, -3, -4],
      [2, 3, 0],
    ],
    nodes: [
      {
        op: 'base',
        origin: [0, 0, 0],
        x: [1, 0, 0],
        y: [0, 1, 0],
        normal: [0, 0, 1],
        length: -4,
        curves: [['circle', [0, 0], 2]],
      },
    ],
  }
}
describe('ZDS field snapshot', () => {
  it('retains the signed extent and maps Engine bounds into glTF metres', () => {
    const { data } = packField(fixture())
    expect(data[3]).toBe(-4)
    expect(data.slice(104, 107)).toEqual(new Float32Array([-2, -3, -4]))
    const mesh = fieldMesh(fixture())
    mesh.geometry.computeBoundingBox()
    const box = mesh.geometry.boundingBox
    if (!box) {
      throw Error('Missing proxy bounds')
    }
    expect(box.min.y).toBeCloseTo(-0.0041, 7)
    expect(box.max.z).toBeCloseTo(0.0031, 7)
    const cleanup = vi.fn()
    mesh.material.addEventListener('dispose', cleanup)
    mesh.material.dispose()
    mesh.geometry.dispose()
    expect(cleanup).toHaveBeenCalledOnce()
  })
  it('rejects malformed or unsupported operations before allocation', () => {
    const f = fixture()
    for (const change of [
      { op: 'union' },
      { op: 'intersection' },
      { curves: [['spline']] },
      { x: [1, 1, 0] },
      { origin: [NaN, 0, 0] },
      { length: 0 },
      { curves: [['arc', [0, 0], 1, 0, Math.PI]] },
    ]) {
      expect(() =>
        packField({ ...f, nodes: [{ ...f.nodes[0], ...change }] })
      ).toThrow()
    }
    expect(() =>
      packField({ ...f, nodes: Array(129).fill(f.nodes[0]) })
    ).toThrow()
    expect(() => packField({ ...f, version: 2 })).toThrow()
  })
})

it('groups only consecutive circle cuts with identical frames and signed lengths', () => {
  const s = fixture()
  const cut = { ...s.nodes[0], op: 'subtract' }
  const { data } = packField({
    ...s,
    nodes: [...s.nodes, ...Array(23).fill(cut), { ...cut, length: -5 }, cut],
  })
  expect(data.length).toBe(5 * 112)
  expect(data[112 + 7]).toBe(22)
  expect(data[224 + 7]).toBe(1)
  expect(data[336 + 3]).toBe(-5)
})

it('keeps the full meridian separate from bounds and rejects mixed turns', () => {
  const base = fixture()
  const turn = {
    op: 'revolve',
    axis: [0, 0, 1],
    origin: [0, 0, 0],
    curves: Array.from({ length: 22 }, (_, i) => ['line', [i, 0], [i + 1, 1]]),
  }
  const { data, width } = packField({ ...base, nodes: [turn] })
  expect(width).toBe(50)
  expect(data[15]).toBe(2)
  expect(data.slice(184, 188)).toEqual(new Float32Array([21, 0, 22, 1]))
  expect(data.slice(192, 195)).toEqual(new Float32Array(base.bounds[0]))
  for (const nodes of [
    [turn, turn],
    [{ ...turn, axis: [0, 0, 0] }],
    [{ ...turn, curves: Array(65).fill(turn.curves[0]) }],
  ]) {
    expect(() => packField({ ...base, nodes })).toThrow()
  }
})
