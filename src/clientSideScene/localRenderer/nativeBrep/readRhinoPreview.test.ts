import { zstdCompressSync } from 'node:zlib'
import { MAX_PREVIEW_BYTES } from '@src/clientSideScene/localRenderer/nativeBrep/protocol'
import { readRhinoPreview } from '@src/clientSideScene/localRenderer/nativeBrep/readRhinoPreview'
import { expect, it } from 'vitest'

it('rejects a compressed preview that expands beyond the size limit', async () => {
  const bytes = zstdCompressSync(new Uint8Array(MAX_PREVIEW_BYTES + 1))
  expect(bytes.byteLength).toBeLessThan(MAX_PREVIEW_BYTES)
  await expect(readRhinoPreview(bytes)).rejects.toThrow(
    'Snapshot exceeds preview size limit'
  )
})
