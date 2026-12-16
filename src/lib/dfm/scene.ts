import type { EntityReference, ModelingCmd } from '@kittycad/lib'
import type { ModelingSceneAccess } from '@src/lib/kcl/registry/contract'
import { isExportResponse, isModelingResponse } from '@src/lib/kcSdkGuards'
import { isArray, isRecord, uuidv4 } from '@src/lib/utils'

type Commands = ModelingSceneAccess['commands']

async function command(commands: Commands, cmd: ModelingCmd) {
  const cmd_id = uuidv4()
  try {
    const result = await commands.sendSceneCommand({
      type: 'modeling_cmd_req',
      cmd_id,
      cmd,
    })
    return isArray(result) ? result[0] : result
  } finally {
    commands.discardResponse?.(cmd_id)
  }
}

export async function modelingResponse(commands: Commands, cmd: ModelingCmd) {
  const result = await command(commands, cmd)
  return isRecord(result) && isModelingResponse(result) && result.success
    ? result.resp.data.modeling_response
    : undefined
}

export async function getBodyIds(commands: Commands, signal: AbortSignal) {
  const take = 100
  const ids = new Set<string>()
  for (let skip = 0; ; skip += take) {
    signal.throwIfAborted()
    const reply = await modelingResponse(commands, {
      type: 'scene_get_entity_ids',
      filter: ['solid3d'],
      skip,
      take,
    })
    if (reply?.type !== 'scene_get_entity_ids')
      return new Error('The modeling engine could not list the bodies.')
    const [page] = reply.data.entity_ids
    if (!page)
      return new Error('The modeling engine could not list the bodies.')
    const count = ids.size
    for (const id of page) ids.add(id)
    if (page.length && ids.size === count)
      return new Error('The modeling engine returned a duplicate body page.')
    if (page.length < take) return [...ids]
  }
}

export async function captureBody(
  commands: Commands,
  bodyId: string,
  signal: AbortSignal
) {
  const response = await modelingResponse(commands, {
    type: 'entity_get_all_child_uuids',
    entity_id: bodyId,
  })
  if (response?.type !== 'entity_get_all_child_uuids')
    return new Error('The live faces could not be verified.')

  signal.throwIfAborted()
  const exported = await command(commands, {
    type: 'export3d',
    entity_ids: [bodyId],
    format: {
      type: 'rhino',
      coords: {
        forward: { axis: 'y', direction: 'negative' },
        up: { axis: 'z', direction: 'positive' },
      },
      units: 'mm',
    },
  })
  if (!isRecord(exported) || !isExportResponse(exported) || !exported.success)
    return new Error('The modeling engine could not export this solid.')

  const files = exported.resp.data.files
  const [archive] = files
  if (
    files.length !== 1 ||
    !archive.name.toLowerCase().endsWith('.3dm') ||
    !archive.contents.length
  )
    return new Error('The modeling engine returned an invalid 3DM export.')
  return {
    liveFaces: response.data.entity_ids,
    bytes: Uint8Array.from(archive.contents).buffer,
  }
}

type FocusState = {
  pending: Promise<void>
  selected?: { owner: symbol; faces: readonly string[] }
}
const focusByScene = new WeakMap<ModelingSceneAccess, FocusState>()

export function sceneFocus(
  scene: ModelingSceneAccess,
  isCurrent: () => boolean
) {
  const owner = Symbol()
  const model = scene.selection.model.peek()
  const canSelect = () =>
    model !== null &&
    scene.selection.model.peek() === model &&
    !scene.selection.dialogOpen.peek() &&
    scene.isConnected()
  let shared = focusByScene.get(scene)
  if (!shared) {
    shared = { pending: Promise.resolve() }
    focusByScene.set(scene, shared)
  }
  const state = shared
  function schedule(run: () => Promise<void>) {
    const pending = state.pending.then(run)
    state.pending = pending.catch(() => {})
    return pending
  }
  function select(entities: EntityReference[]) {
    return modelingResponse(
      scene.commands,
      entities.length
        ? { type: 'select_entity', entities }
        : { type: 'select_clear' }
    )
  }
  return {
    focus: (faces: readonly string[]) =>
      schedule(async () => {
        if (!isCurrent() || !canSelect())
          return Promise.reject(
            new Error('The modeling view cannot accept a face selection.')
          )
        const reply = await select(
          faces.map((face_id) => ({ type: 'face', face_id }))
        )
        if (reply?.type !== 'select_entity')
          return Promise.reject(new Error('Could not select report faces.'))
        state.selected = { owner, faces }
      }),
    clearFocus: () => {
      const clearing = schedule(async () => {
        const selected = state.selected
        if (selected?.owner !== owner) return
        state.selected = undefined
        if (!canSelect()) return
        const reply = await modelingResponse(scene.commands, {
          type: 'select_get',
        })
        if (!canSelect() || reply?.type !== 'select_get') return
        const ids = reply.data.entity_ids.map((id) => id.toLowerCase())
        if (
          ids.length !== selected.faces.length ||
          !selected.faces.every((face) => ids.includes(face.toLowerCase()))
        )
          return
        await select(
          scene.selection.displayed.peek().map(({ reference }) => reference)
        )
      })
      return clearing
    },
  }
}
