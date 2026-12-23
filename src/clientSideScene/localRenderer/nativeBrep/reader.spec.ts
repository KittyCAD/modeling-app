import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { zstdCompressSync } from 'node:zlib'
import { decodeRhinoPreview } from '@src/clientSideScene/localRenderer/nativeBrep/readRhinoPreview'
import type { NativeBrepSceneSnapshot } from '@src/clientSideScene/localRenderer/nativeBrep/snapshot'
import {
  initSync,
  PreviewTessellator,
} from '@rust/display-tessellation/pkg/display_tessellation.js'
import { expect, it } from 'vitest'

it('tessellates both caps and the wall of a compressed 10 mm high 3DM cylinder in metres', async () => {
  const url = pathToFileURL(resolve('public/preview-rhino/reader.mjs')).href
  const { default: initialize } = await import(/* @vite-ignore */ url)
  const reader = await initialize({
    wasmBinary: readFileSync('public/preview-rhino/reader.wasm'),
  })
  const bytes = readFileSync(
    'rust/display-tessellation/fixtures/preview-cylinder.3dm'
  )
  const decoded = decodeRhinoPreview(zstdCompressSync(bytes))
  expect(decoded).toEqual(new Uint8Array(bytes))
  const scene: NativeBrepSceneSnapshot = JSON.parse(reader.readPreview(decoded))
  expect(scene.errors).toEqual([])
  expect(scene.bodies).toHaveLength(1)
  initSync({
    module: readFileSync(
      'rust/display-tessellation/pkg/display_tessellation_bg.wasm'
    ),
  })
  const tessellator = new PreviewTessellator(0, scene.bodies.length, 200_000)
  const mesh = tessellator.tessellate(
    JSON.stringify({ version: scene.version, brep: scene.bodies[0].brep }),
    200_000
  )
  try {
    expect(mesh.face_count()).toBe(3)
    const z = mesh.positions().filter((_, i) => i % 3 === 2)
    expect(Math.max(...z) - Math.min(...z)).toBeCloseTo(0.01, 6)
  } finally {
    mesh.free()
    tessellator.free()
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
