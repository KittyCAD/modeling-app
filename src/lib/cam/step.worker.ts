import init from 'occt-import-js'
import wasm from 'occt-import-js/dist/occt-import-js.wasm?url'

// A worker owns one import. Termination also releases OpenCascade's WASM heap.
self.onmessage = async ({ data }: MessageEvent<Uint8Array>) => {
  try {
    const reader = await init({ locateFile: () => wasm })
    const result = reader.ReadStepFile(data, null)
    if (!result.success)
      return self.postMessage('Unable to read this STEP file.')
    if (!result.meshes.length)
      return self.postMessage('No surfaces found in the STEP file.')
    self.postMessage(result.meshes)
  } catch (error) {
    self.postMessage(
      error instanceof Error ? error.message : 'STEP import failed.'
    )
  }
}
