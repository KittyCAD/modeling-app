import path from 'node:path'
import type { ModelingCmd } from '@kittycad/lib'
import { computed } from '@preact/signals-core'
import type { ModelingViewContext } from '@src/lib/kcl/registry/contract'
import { isExportResponse, isModelingResponse } from '@src/lib/kcSdkGuards'
import { isArray, uuidv4 } from '@src/lib/utils'

type Request = Extract<
  ModelingCmd,
  {
    type:
      | 'scene_get_entity_ids'
      | 'object_is_hidden'
      | 'solid3d_get_body_type'
      | 'export3d'
  }
>
export interface SolidSource {
  file: string
  document: string
  names: ReadonlyMap<string, string>
  current(): boolean
  send(cmd: Request): Promise<unknown>
}
export type Point3 = [number, number, number]
export interface SolidMesh {
  key: string
  label: string
  positions: Float32Array
  min: Point3
  max: Point3
}
export interface SolidModel {
  file: string
  parts: SolidMesh[]
}

// Focusing the same Modeling pane updates pane preference. Only a different
// view or a change to its execution should restart mesh reads and reset edits.
export function trackSolidSource(
  lifetime: AbortSignal,
  select: () => ModelingViewContext | undefined
) {
  const selected = computed(select)
  return computed(() => {
    const view = selected.value
    if (view) {
      return solidSource(
        view,
        () => !lifetime.aborted && selected.value === view
      )
    }
  })
}

// Engine IDs expire on every execution. Do not attach an earlier export to
// another file, a pending edit, a disconnected scene or a proposal preview.
function solidSource(
  view: ModelingViewContext,
  bound: () => boolean
): SolidSource | undefined {
  const scene = view.session.resource.value
  const model = scene?.selection.model.value
  if (!scene || !model) {
    return
  }
  const { editor, output } = view.executor
  const revision = scene.runtime.executionRevision.value
  function current() {
    const state = view.viewExecution.state.value
    const result = output.value
    return (
      !!scene &&
      bound() &&
      !editor.signal.aborted &&
      !view.preview?.value &&
      view.session.resource.value === scene &&
      scene.selection.model.value === model &&
      scene.isConnected() &&
      !state.running &&
      !state.stale &&
      !state.error &&
      !result.running &&
      !result.errors['kcl.execution'] &&
      !scene.runtime.executing.value &&
      !scene.runtime.failed.value &&
      scene.runtime.executionRevision.value === revision &&
      editor.contents.value === result.contents &&
      (editor.src.value ?? '') === result.src
    )
  }
  if (!current()) {
    return
  }
  const names = new Map<string, string>()
  for (const [name, v] of Object.entries(scene.runtime.state.value.variables)) {
    if (v?.type === 'Solid') {
      names.set(v.value.id, name)
    }
  }
  return {
    current,
    names,
    document: editor.src.value ?? '',
    file: path.basename(editor.src.value ?? '') || 'Untitled',
    send: (cmd) =>
      scene.commands.sendSceneCommand(
        { type: 'modeling_cmd_req', cmd_id: uuidv4(), cmd },
        true
      ),
  }
}

const changed = 'The design changed. Wait for Modeling to finish and try again.'

async function request(source: SolidSource, signal: AbortSignal, cmd: Request) {
  signal.throwIfAborted()
  if (!source.current()) {
    return Promise.reject(new Error(changed))
  }
  const raw = await source.send(cmd)
  signal.throwIfAborted()
  if (!source.current()) {
    return Promise.reject(new Error(changed))
  }
  const response = isArray(raw) ? raw[0] : raw
  if (
    response &&
    typeof response === 'object' &&
    'success' in response &&
    response.success
  ) {
    if (isModelingResponse(response)) {
      return response.resp.data.modeling_response
    }
    if (isExportResponse(response) && cmd.type === 'export3d') {
      return { type: 'export3d' as const, data: response.resp.data }
    }
  }
  if (cmd.type === 'export3d') {
    const id = cmd.entity_ids?.[0]
    const part = (id && source.names.get(id)) || 'a solid'
    return Promise.reject(
      new Error(
        `The modeling engine could not export ${part} as STL. Check its geometry in Modeling or hide it and retry.`
      )
    )
  }
  return Promise.reject(
    new Error(
      'The modeling engine could not read the solid. Check the connection and retry.'
    )
  )
}

function decode(raw: unknown, limit: number) {
  if (raw instanceof Uint8Array && raw.length <= limit) {
    return raw
  }
  if (typeof raw === 'string' && raw.length <= Math.ceil(limit / 3) * 4) {
    return Uint8Array.from(atob(raw), (c) => c.charCodeAt(0))
  }
  if (
    isArray(raw) &&
    raw.length <= limit &&
    raw.every(
      (v): v is number =>
        typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 255
    )
  ) {
    return Uint8Array.from(raw)
  }
  return new Error(
    'The exported solids exceed the mesh budget or could not be decoded. Hide some parts and retry.'
  )
}
export function readSolid(
  bytes: Uint8Array,
  key: string,
  label: string
): SolidMesh | Error {
  const reader = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (
    bytes.length < 134 ||
    bytes.length !== 84 + 50 * reader.getUint32(80, true)
  ) {
    return new Error(`Incomplete mesh for ${label}.`)
  }
  const positions = new Float32Array(reader.getUint32(80, true) * 9)
  const min: Point3 = [Infinity, Infinity, Infinity],
    max: Point3 = [-Infinity, -Infinity, -Infinity]
  let j = 0
  for (let i = 84; i < bytes.length; i += 50) {
    for (let k = 0; k < 9; k++) {
      const value = reader.getFloat32(i + 12 + 4 * k, true)
      if (!Number.isFinite(value)) {
        return new Error(`Invalid vertex in ${label}.`)
      }
      positions[j++] = value
      const axis = k % 3
      min[axis] = Math.min(min[axis], value)
      max[axis] = Math.max(max[axis], value)
    }
  }
  if (max.some((v, k) => v <= min[k])) {
    return new Error(`${label} has no volume.`)
  }
  return { key, label, positions, min, max }
}

// Preserve world coordinates. Normalizing each export to its own center
// would destroy the assembly and the orientation of oblique sheet parts.
export async function readVisibleSolids(
  source: SolidSource,
  signal: AbortSignal,
  report: (value: string) => void
): Promise<SolidModel> {
  const list = await request(source, signal, {
    type: 'scene_get_entity_ids',
    filter: ['solid3d'],
    skip: 0,
    take: 129,
  })
  const ids =
    list.type === 'scene_get_entity_ids' ? list.data.entity_ids[0] : undefined
  if (!ids?.length) {
    return Promise.reject(
      new Error(
        'No solids in the active design. Extrude a closed region first.'
      )
    )
  }
  if (ids.length > 128) {
    return Promise.reject(new Error('Open a design with at most 128 bodies.'))
  }
  const visibility = await request(source, signal, {
    type: 'object_is_hidden',
    object_ids: ids,
  })
  if (
    visibility.type !== 'object_is_hidden' ||
    visibility.data.hidden.length !== ids.length
  ) {
    return Promise.reject(new Error('Could not identify the visible solids.'))
  }
  const shown = ids.filter((_, i) => visibility.data.hidden[i] === 'visible')
  const order = Array.from(source.names.keys())
  const visible: string[] = []
  for (let i = 0; i < shown.length; i += 8) {
    const batch = shown.slice(i, i + 8)
    const types = await Promise.all(
      batch.map((id) =>
        request(source, signal, {
          type: 'solid3d_get_body_type',
          object_id: id,
        })
      )
    )
    for (const [k, result] of types.entries()) {
      if (result.type !== 'solid3d_get_body_type') {
        return Promise.reject(new Error('Could not determine a body type.'))
      }
      if (result.data.body_type === 'solid') {
        visible.push(batch[k])
      }
    }
  }
  if (!visible.length) {
    return Promise.reject(
      new Error('No visible solids. Show a solid in Modeling first.')
    )
  }
  visible.sort(
    (a, b) =>
      (order.includes(a) ? order.indexOf(a) : Infinity) -
      (order.includes(b) ? order.indexOf(b) : Infinity)
  )
  const parts: SolidMesh[] = []
  let budget = 48 * 1024 * 1024
  for (const [i, id] of visible.entries()) {
    const label = source.names.get(id) ?? `Body ${i + 1}`
    report(`Reading ${label} · ${i + 1} / ${visible.length}`)
    const result = await request(source, signal, {
      type: 'export3d',
      entity_ids: [id],
      format: {
        type: 'stl',
        coords: {
          forward: { axis: 'y', direction: 'negative' },
          up: { axis: 'z', direction: 'positive' },
        },
        storage: 'binary',
        units: 'mm',
        selection: { type: 'default_scene' },
      },
    })
    if (result.type !== 'export3d' || result.data.files.length !== 1) {
      return Promise.reject(
        new Error(`Could not export ${label} as a single solid.`)
      )
    }
    const bytes = decode(result.data.files[0].contents, budget)
    if (bytes instanceof Error) {
      return Promise.reject(bytes)
    }
    budget -= bytes.length
    if (budget < 0) {
      return Promise.reject(
        new Error('Reduce model detail or hide some parts.')
      )
    }
    const part = readSolid(
      bytes,
      source.names.has(id) ? `solid:${label}` : `unnamed:${i}`,
      label
    )
    if (part instanceof Error) {
      return Promise.reject(part)
    }
    parts.push(part)
  }
  return { file: source.file, parts }
}
