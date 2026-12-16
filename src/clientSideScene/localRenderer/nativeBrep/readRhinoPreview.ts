type RhinoReader = { readPreview(bytes: Uint8Array): string | Error }
let rhinoReader: Promise<RhinoReader> | undefined

export async function readRhinoPreview(
  bytes: Uint8Array
): Promise<string | Error> {
  const readerUrl = new URL('/preview-rhino/reader.mjs', import.meta.url).href
  rhinoReader ??= import(/* @vite-ignore */ readerUrl).then(
    ({ default: initialize }) => initialize()
  )
  const reader = await rhinoReader
  return reader.readPreview(bytes)
}
