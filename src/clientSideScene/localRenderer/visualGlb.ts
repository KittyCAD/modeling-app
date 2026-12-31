import type { LocalRendererHost } from '@src/clientSideScene/localRenderer/host'

export async function exportVisualGlb(
  model: Pick<LocalRendererHost, 'exportModel'>,
  options: { includeNamedViewGeometry: boolean }
) {
  const files = await model.exportModel(
    {
      type: 'gltf',
      storage: 'binary',
      presentation: 'compact',
      tessellation: { mode: 'visual' },
      // UUIDs link the exported geometry to the artifact graph.
      extras: ['geometry_uuids', 'sketches', 'regions'],
    },
    options
  )
  const bytes = files?.find((file) => file.name.endsWith('.glb'))?.contents
  if (!bytes?.byteLength) {
    return Promise.reject(new Error('Engine export returned no GLB file.'))
  }
  return bytes
}
