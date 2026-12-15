import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { NativeBrepSceneSnapshot } from '@src/clientSideScene/localRenderer/nativeBrep/snapshot'
import {
  initSync,
  tessellate_snapshot,
} from '@rust/display-tessellation/pkg/display_tessellation.js'
import { expect, it } from 'vitest'

it('tessellates both caps and the wall of a 10 mm high 3DM cylinder in metres', async () => {
  const url = pathToFileURL(resolve('public/preview-rhino/reader.mjs')).href
  const { default: initialize } = await import(/* @vite-ignore */ url)
  const reader = await initialize({
    wasmBinary: readFileSync('public/preview-rhino/reader.wasm'),
  })
  const bytes = readFileSync(
    'rust/display-tessellation/fixtures/preview-cylinder.3dm'
  )
  const scene: NativeBrepSceneSnapshot = JSON.parse(reader.readPreview(bytes))
  expect(scene.errors).toEqual([])
  expect(scene.bodies).toHaveLength(1)
  initSync({
    module: readFileSync(
      'rust/display-tessellation/pkg/display_tessellation_bg.wasm'
    ),
  })
  const mesh = tessellate_snapshot(
    JSON.stringify({ version: scene.version, brep: scene.bodies[0].brep }),
    0
  )
  try {
    const faces: { vertexCount: number }[] = JSON.parse(mesh.faces())
    expect(faces).toHaveLength(3)
    expect(faces.every((face) => face.vertexCount > 0)).toBe(true)
    const z = mesh.positions().filter((_, i) => i % 3 === 2)
    expect(Math.max(...z) - Math.min(...z)).toBeCloseTo(0.01, 6)
  } finally {
    mesh.free()
  }
})

it('reports a readable error for a malformed 3DM archive', async () => {
  const url = pathToFileURL(resolve('public/preview-rhino/reader.mjs')).href
  const { default: initialize } = await import(/* @vite-ignore */ url)
  const reader = await initialize({
    wasmBinary: readFileSync('public/preview-rhino/reader.wasm'),
  })
  const result = reader.readPreview(new Uint8Array(100))
  expect(result).toBeInstanceOf(Error)
  expect(result.message).toBe('Invalid 3DM archive')
})
