import type { KITTYCAD_GLTF } from '@src/clientSideScene/localRenderer/KITTYCAD_GLTF'
import type ModelingAppFile from '@src/lib/modelingAppFile'
import { isArray, uuidv4 } from '@src/lib/utils'
import type { ConnectionManager } from '@src/lib/engineConnection/connectionManager'

type Topology = NonNullable<KITTYCAD_GLTF['userData']['KITTYCAD']>
export type ViewportDetails = {
  topology: Topology
  hidden?: Promise<Uint8Array<ArrayBuffer>>
}
export type ViewportFile = ModelingAppFile & {
  details?: Promise<ViewportDetails>
}

export const viewportFormat = () => ({
  type: 'gltf' as const,
  storage: 'binary' as const,
  presentation: 'compact' as const,
  extras: ['geometry_uuids' as const, 'sketches' as const, 'regions' as const],
  tessellation: { mode: 'visual' as const },
  studio_viewport: true,
})

// Only the first file gates display. Keep the command pending until all files
// arrive so disconnection, errors and a superseded execution settle it normally.
export function exportViewport(
  manager: Pick<ConnectionManager, 'sendCommand'>
) {
  const id = uuidv4()
  const first = Promise.withResolvers<ViewportFile[]>()
  const details = Promise.withResolvers<ViewportDetails>()
  const hidden = Promise.withResolvers<Uint8Array<ArrayBuffer>>()
  void hidden.promise.catch(() => {})
  // A stale renderer can drop the first file without ever awaiting its details.
  void details.promise.catch(() => {})
  let visible = false
  let topology: Topology | undefined
  const cmd = {
    type: 'export3d' as const,
    entity_ids: [],
    format: viewportFormat(),
    compression: 'zstd' as const,
    stream_viewport: true,
  }
  manager
    .sendCommand(id, {
      command: { type: 'modeling_cmd_req', cmd_id: id, cmd },
      range: [0, 0, 0],
      idToRangeMap: {},
      onViewportFile(file) {
        if (
          !visible &&
          (file.name === 'viewport.glb' || file.name === 'output.glb')
        ) {
          visible = true
          // Older engines return a complete output.glb.
          if (file.name !== 'viewport.glb') {
            first.resolve([file])
            return true
          }
          first.resolve([{ ...file, details: details.promise }])
          return false
        }
        if (visible && !topology && file.name === 'topology.json') {
          topology = JSON.parse(new TextDecoder().decode(file.contents))
          if (
            !isArray(topology?.selectionTopology) ||
            (topology.hiddenBodyIds !== undefined &&
              !isArray(topology.hiddenBodyIds))
          ) {
            return new Error('Missing viewport topology')
          }
          const pending = !!topology.hiddenBodyIds?.length
          details.resolve({
            topology,
            hidden: pending ? hidden.promise : undefined,
          })
          return !pending
        }
        if (topology && file.name === 'hidden.glb') {
          hidden.resolve(file.contents)
          return true
        }
        return new Error(`Unexpected viewport file: ${file.name}`)
      },
    })
    .catch((error) => {
      first.reject(error)
      details.reject(error)
      hidden.reject(error)
    })
  return first.promise
}
