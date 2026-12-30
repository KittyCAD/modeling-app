import type { LocalRendererHost } from '@src/clientSideScene/localRenderer/host'
import { isModelingResponse } from '@src/lib/kcSdkGuards'
import { isArray } from '@src/lib/utils'

export function createSolidGeometry(
  commands: Pick<LocalRendererHost['commands'], 'sendSceneCommand'>,
  exportModel: LocalRendererHost['exportModel']
) {
  const children = new Map<string, Promise<string[]>>()
  function resolveChildren(id: string) {
    let found = children.get(id)
    if (!found) {
      found = commands
        .sendSceneCommand({
          type: 'modeling_cmd_req',
          cmd_id: crypto.randomUUID(),
          cmd: { type: 'entity_get_all_child_uuids', entity_id: id },
        })
        .then((reply) => {
          const message = isArray(reply) ? reply[0] : reply
          if (message && isModelingResponse(message)) {
            const result = message.resp.data.modeling_response
            if (result.type === 'entity_get_all_child_uuids') {
              return result.data.entity_ids
            }
          }
          return Promise.reject(
            new Error(
              'Could not resolve solid ' +
                id +
                ': ' +
                (message && 'errors' in message
                  ? JSON.stringify(message.errors)
                  : (JSON.stringify(message)?.slice(0, 180) ??
                    'no engine reply'))
            )
          )
        })
        .catch((cause) => {
          children.delete(id)
          return Promise.reject(cause)
        })
      children.set(id, found)
    }
    return found
  }
  async function highlightLocal(ids: string[], current: () => boolean) {
    // Local mesh primitives carry face and edge UUIDs. Resolve them from this execution's solid.
    const members = await Promise.all(ids.map((id) => resolveChildren(id)))
    if (!current()) {
      return
    }
    await commands.sendSceneCommand({
      type: 'modeling_cmd_req',
      cmd_id: crypto.randomUUID(),
      cmd: { type: 'select_clear' },
    })
    if (!current() || !members.length) {
      return
    }
    await commands.sendSceneCommand({
      type: 'modeling_cmd_req',
      cmd_id: crypto.randomUUID(),
      cmd: { type: 'select_add', entities: [...new Set(members.flat())] },
    })
  }
  return {
    highlightLocal,
    exportGeometry: (ids: string[], current: () => boolean) =>
      exportSolidGeometry(exportModel, ids, current),
  }
}

export async function exportSolidGeometry(
  exportModel: LocalRendererHost['exportModel'],
  ids: string[],
  current: () => boolean
) {
  const files = await exportModel({
    type: 'gltf',
    storage: 'binary',
    presentation: 'compact',
    tessellation: { mode: 'visual' },
    extras: ['geometry_uuids'],
  })
  const glb = files?.find((file) => file.name.endsWith('.glb'))
  if (!glb || !current()) {
    return Promise.reject(new Error('The current scene could not be exported.'))
  }
  const { readGeometry } = await import('@src/lib/modelTree/geometry')
  const geometry = await readGeometry(glb.contents, new Set(ids))
  if (!current()) {
    return Promise.reject(new Error('KCL changed during export.'))
  }
  return geometry
}
