import type { EntityReference, ModelingCmd } from '@kittycad/lib'
import { isExportResponse, isModelingResponse } from '@src/lib/kcSdkGuards'
import { bounds } from '@src/lib/printing/geometry'
import { maxStlBytes } from '@src/lib/printing/print'
import { isArray } from '@src/lib/utils'

type PartCommand = Extract<
  ModelingCmd,
  {
    type:
      | 'scene_get_entity_ids'
      | 'object_is_hidden'
      | 'entity_get_parent_id'
      | 'solid3d_get_body_type'
      | 'export3d'
  }
>

export interface Source {
  name: string
  current(): boolean
  names?: ReadonlyMap<string, string>
  selected: readonly EntityReference[]
  send(command: PartCommand): Promise<unknown>
}
export type Part = { id: string; label: string; selected: boolean }

async function query(source: Source, cmd: PartCommand) {
  if (!source.current())
    return Promise.reject(new Error('The model has changed. Reopen Print.'))
  const response = await source.send(cmd)
  const reply = isArray(response) ? response[0] : response
  if (!source.current())
    return Promise.reject(new Error('The model has changed. Reopen Print.'))
  if (
    !reply ||
    typeof reply !== 'object' ||
    !('success' in reply) ||
    !reply.success
  )
    return Promise.reject(
      new Error(
        'The modeling engine did not return the part. Check the connection and retry.'
      )
    )
  if (isModelingResponse(reply)) return reply.resp.data.modeling_response
  if (isExportResponse(reply) && cmd.type === 'export3d')
    return { type: 'export3d' as const, data: reply.resp.data }
  return Promise.reject(new Error('Unexpected reply from the modeling engine.'))
}

/** Never fall back to an empty entity list (the engine interprets it as the entire scene). */
export async function listParts(source: Source): Promise<Part[]> {
  const list = await query(source, {
    type: 'scene_get_entity_ids',
    filter: ['solid3d'],
    skip: 0,
    take: 129,
  })
  const ids =
    list.type === 'scene_get_entity_ids' ? list.data.entity_ids[0] : undefined
  if (!ids?.length)
    return Promise.reject(new Error('No solid to print. Render a part first.'))
  if (ids.length > 128)
    return Promise.reject(new Error('Open a model with at most 128 bodies.'))
  const visibility = await query(source, {
    type: 'object_is_hidden',
    object_ids: ids,
  })
  if (
    visibility.type !== 'object_is_hidden' ||
    visibility.data.hidden.length !== ids.length
  )
    return Promise.reject(
      new Error('Could not determine which parts are visible.')
    )
  const visible = ids.filter((_, i) => visibility.data.hidden[i] === 'visible')
  const selected = new Set<string>()
  for (const ref of source.selected) {
    if (ref.type === 'solid3d') selected.add(ref.solid3d_id)
    else {
      const face =
        ref.type === 'face'
          ? ref.face_id
          : ref.type === 'edge' || ref.type === 'vertex'
            ? ref.side_faces[0]
            : undefined
      if (!face) continue
      const parent = await query(source, {
        type: 'entity_get_parent_id',
        entity_id: face,
      })
      if (parent.type === 'entity_get_parent_id' && parent.data.entity_id)
        selected.add(parent.data.entity_id)
    }
  }
  const parts: Part[] = []
  for (let start = 0; start < visible.length; start += 8) {
    const ids = visible.slice(start, start + 8)
    const bodies = await Promise.all(
      ids.map((id) =>
        query(source, { type: 'solid3d_get_body_type', object_id: id })
      )
    )
    bodies.forEach((body, i) => {
      if (
        body.type === 'solid3d_get_body_type' &&
        body.data.body_type === 'solid'
      ) {
        const id = ids[i]
        parts.push({
          id,
          label: source.names?.get(id) ?? `Body ${start + i + 1}`,
          selected: selected.has(id),
        })
      }
    })
  }
  if (!parts.length)
    return Promise.reject(
      new Error('No visible solid bodies. Show a solid part and try again.')
    )
  return parts
}

export async function exportPart(source: Source, id: string) {
  if (!id) return Promise.reject(new Error('Select a body to print.'))
  const result = await query(source, {
    type: 'export3d',
    entity_ids: [id],
    format: {
      type: 'stl',
      coords: {
        forward: { axis: 'y', direction: 'negative' },
        up: { axis: 'z', direction: 'positive' },
      },
      units: 'mm',
      storage: 'binary',
      selection: { type: 'default_scene' },
    },
  })
  const files = result.type === 'export3d' ? result.data.files : undefined
  if (files?.length !== 1)
    return Promise.reject(new Error('Expected a single STL for this body.'))
  // JSON encodes bytes as base64. MessagePack and native transports may supply bytes directly.
  const raw: unknown = files[0].contents
  let stl: Uint8Array
  if (raw instanceof Uint8Array) stl = raw
  else if (
    typeof raw === 'string' &&
    raw.length <= Math.ceil(maxStlBytes / 3) * 4
  ) {
    stl = Uint8Array.from(atob(raw), (c) => c.charCodeAt(0))
  } else if (
    isArray(raw) &&
    raw.length <= maxStlBytes &&
    raw.every(
      (v): v is number =>
        typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 256
    )
  )
    stl = new Uint8Array(raw)
  else
    return Promise.reject(
      new Error('Invalid or oversized STL. Try a smaller part.')
    )
  const size = bounds(stl)
  if (size instanceof Error) return Promise.reject(size)
  return { stl, size }
}
