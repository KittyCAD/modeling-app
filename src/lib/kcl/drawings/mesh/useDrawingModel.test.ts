import { act, renderHook, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { emptyExecState } from '@src/lang/wasm'
import {
  useDrawingModel,
  readImport,
  sameMesh,
} from '@src/lib/kcl/drawings/mesh/useDrawingModel'

function execution() {
  const result = emptyExecState()
  result.artifactGraph.set('import', {
    type: 'importedGeometry',
    id: 'import',
    consumed: false,
    codeRef: { range: [1, 3, 0], nodePath: { steps: [] }, pathToNode: [] },
  })
  return { result, running: false, stale: false }
}

it('ignores a late export after a second render or a blank sheet', async () => {
  const first = Promise.withResolvers<Error>()
  const exporter = vi
    .fn()
    .mockReturnValueOnce(first.promise)
    .mockResolvedValue(new Error('Current export'))
  const { result, rerender } = renderHook(
    (output) => useDrawingModel(output, exporter),
    { initialProps: execution() }
  )
  rerender(execution())
  await waitFor(() => expect(result.current.error).toBe('Current export'))
  await act(async () => {
    first.resolve(new Error('Retired export'))
    await first.promise
  })
  expect(result.current.error).toBe('Current export')
  rerender({ ...execution(), result: emptyExecState() })
  expect(result.current.error).toBe('')
  expect(result.current.model).toBeUndefined()
  expect(exporter).toHaveBeenCalledTimes(2)
})

it('rejects ambiguous selections and missing companion files', async () => {
  const files = [new File(['{}'], 'a.glb'), new File(['{}'], 'b.gltf')]
  expect(await readImport(files)).toBeInstanceOf(Error)
  const resource = new File(
    [
      JSON.stringify({
        asset: { version: '2.0' },
        scene: 0,
        scenes: [{ nodes: [0] }],
        nodes: [{ mesh: 0 }],
        meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
        accessors: [
          {
            componentType: 5126,
            type: 'VEC3',
            bufferView: 0,
            count: 3,
            min: [0, 0, 0],
            max: [1, 1, 1],
          },
        ],
        bufferViews: [{ buffer: 0, byteLength: 36 }],
        buffers: [{ uri: 'body.bin', byteLength: 36 }],
      }),
    ],
    'body.gltf'
  )
  expect(await readImport([resource])).toEqual(
    expect.objectContaining({ message: expect.stringContaining('body.bin') })
  )
})

it('reuses projected views only when exported mesh data is unchanged', () => {
  const mesh = (x: number, last: number) => ({
    name: 'hub',
    span: 2,
    triangles: 1,
    parts: [
      {
        points: new Float64Array([0, 0, 0, x, 0, 0, 0, 1, 0]),
        indices: new Uint32Array([0, 1, last]),
      },
    ],
  })
  expect(sameMesh(mesh(1, 2), mesh(1, 2))).toBe(true)
  expect(sameMesh(mesh(1, 2), mesh(2, 2))).toBe(false)
  expect(sameMesh(mesh(1, 2), mesh(1, 0))).toBe(false)
})
