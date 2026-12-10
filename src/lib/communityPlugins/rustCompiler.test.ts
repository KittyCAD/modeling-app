import { expect, it } from 'vitest'
import { readRustBuild } from '@src/lib/communityPlugins/rustCompiler'
import { requireSuccess } from '@src/lib/editors/testViews'

function artifactWithApiVersion(version: number) {
  const encoder = new TextEncoder()
  const section = encoder.encode('zds.plugin.metadata')
  const fields = encoder.encode('lines\0Line count\0\0')
  return new Uint8Array([
    0x00,
    0x61,
    0x73,
    0x6d,
    1,
    0,
    0,
    0,
    0,
    1 + section.length + 2 + fields.length,
    section.length,
    ...section,
    version,
    2,
    ...fields,
  ])
}

it('reads the declared Rust API version and permissions from the artifact', async () => {
  const build = requireSuccess(
    await readRustBuild('', artifactWithApiVersion(1))
  )
  expect(build.manifest).toEqual({
    id: 'lines',
    name: 'Line count',
    apiVersion: 1,
    permissions: ['document.read'],
  })
})

it('rejects an artifact that declares a newer Rust API before activation', async () => {
  const result = await readRustBuild('', artifactWithApiVersion(2))
  expect(result).toEqual(
    new Error('This version of ZDS does not support Rust plugin API 2.')
  )
})
