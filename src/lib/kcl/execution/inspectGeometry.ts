import type { ExecState } from '@src/lang/wasm'
import type { ModelingCmd, ModelingCmdReq } from '@kittycad/lib'
import type { SceneConnection } from '@src/lib/kcl/scene/connection'
import type { KclGeometryResource } from '@src/lib/kcl/scene/open'
import type { KclSourceSnapshot } from '@src/lib/kcl/execution/sources'
import type { SettingsRegistryService } from '@src/registry/contracts/settings'
import type { SceneExecutionSettings } from '@src/lib/kcl/scene/executionSettings'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import {
  isModelingBatchResponse,
  isModelingResponse,
} from '@src/lib/kcSdkGuards'
import { SceneDisconnected } from '@src/lib/kcl/scene/recovery'
import { isErr } from '@src/lib/trap'
import { isArray, uuidv4 } from '@src/lib/utils'

/** Incomplete inspection can establish a solid exists without proving it is the only one. */
export type GeometrySummary =
  | 'empty'
  | 'surface'
  | 'solid'
  | 'multiple'
  | 'solid-incomplete'
  | 'unavailable'
  | 'unknown'
export interface KclGeometryService {
  inspect(
    snapshot: KclSourceSnapshot,
    signal: AbortSignal
  ): Promise<GeometrySummary>
  /** Execute a saved snapshot independently of any open Modeling view. */
  exportGlb?(
    snapshot: KclSourceSnapshot,
    signal: AbortSignal
  ): Promise<Uint8Array>
}
export interface Inputs {
  wasm: Promise<ModuleType>
  settings: SettingsRegistryService
  nativeSettings: SceneExecutionSettings
  token: string | undefined
}

// A solid3d ID may be an open surface or an intermediate left by a face extrusion.
// Ask for both properties in one round trip, matching replies by command ID.
async function describeBodies(send: SceneConnection['send'], ids: string[]) {
  const visibilityId = uuidv4()
  const types: ModelingCmdReq[] = ids.map((id) => ({
    cmd_id: uuidv4(),
    cmd: { type: 'solid3d_get_body_type', object_id: id },
  }))
  const response = await send({
    type: 'modeling_cmd_batch_req',
    batch_id: uuidv4(),
    requests: [
      ...types,
      {
        cmd_id: visibilityId,
        cmd: { type: 'object_is_hidden', object_ids: ids },
      },
    ],
    responses: true,
  })
  const reply = isArray(response) ? response[0] : response
  if (!reply?.success || !isModelingBatchResponse(reply)) return
  const results = reply.resp.data.responses
  function result(id: string) {
    const item = results[id]
    if (item && 'response' in item) return item.response
  }
  const visibility = result(visibilityId)
  const hidden =
    visibility?.type === 'object_is_hidden' ? visibility.data.hidden : undefined
  return types.map(({ cmd_id }, i) => {
    const body = result(cmd_id)
    return {
      id: ids[i],
      type:
        body?.type === 'solid3d_get_body_type'
          ? body.data.body_type
          : undefined,
      visibility:
        isArray(hidden) && hidden.length === ids.length ? hidden[i] : undefined,
    }
  })
}

export async function withDetachedGeometry<T>(
  inputs: Inputs,
  snapshot: KclSourceSnapshot,
  signal: AbortSignal,
  read: (
    scene: KclGeometryResource & Pick<SceneConnection, 'send'>,
    run: AbortSignal,
    result: ExecState
  ) => Promise<T>,
  onModelingVisibility?: (id: string, hidden: boolean) => void
): Promise<T> {
  signal.throwIfAborted()
  const source = snapshot.files.get(snapshot.src)
  if (!source) {
    return Promise.reject(
      new Error('Missing KCL entrypoint in the source snapshot.')
    )
  }
  const { readKclVersion } = await import('@src/lib/kcl/execution/nativeInputs')
  const kclVersion = await readKclVersion(
    new TextDecoder().decode(source),
    inputs.wasm
  )
  signal.throwIfAborted()
  if (isErr(kclVersion)) {
    return Promise.reject(kclVersion)
  }
  const { openKclGeometryExecution } = await import('@src/lib/kcl/scene/open')
  const disconnected = new AbortController()
  const run = AbortSignal.any([signal, disconnected.signal])
  run.throwIfAborted()
  const scene = await openKclGeometryExecution({
    ...inputs,
    onModelingVisibility,
    kclVersion,
    size: { width: 256, height: 256 },
    signal: run,
    onDisconnect: (error) => disconnected.abort(error),
  })
  if (isErr(scene)) {
    run.throwIfAborted()
    return Promise.reject(scene)
  }
  try {
    run.throwIfAborted()
    if (!scene.isConnected()) {
      return Promise.reject(
        new SceneDisconnected('The geometry connection closed.')
      )
    }
    const result = await scene.runtime.execute(snapshot)
    run.throwIfAborted()
    const value = await read(scene, run, result)
    run.throwIfAborted()
    return value
  } catch (error) {
    run.throwIfAborted()
    return Promise.reject(
      isErr(error)
        ? error
        : new Error('KCL geometry execution failed.', { cause: error })
    )
  } finally {
    await scene.dispose()
  }
}

export async function inspectBody(
  inputs: Inputs,
  snapshot: KclSourceSnapshot,
  signal: AbortSignal,
  publish: (result: ExecState) => void
): Promise<GeometrySummary | undefined> {
  // Observe KCL's actual visibility targets. The engine also hides tools used by
  // merged extrusions, and two KCL names can refer to the same finished body.
  const hiddenByModel = new Set<string>()
  try {
    return await withDetachedGeometry(
      inputs,
      snapshot,
      signal,
      async (scene, run, result) => {
        const summary = await inspectScene(scene, run, hiddenByModel)
        if (summary === 'solid') {
          publish(result)
        }
        return summary
      },
      (id, hidden) => {
        if (hidden) {
          hiddenByModel.add(id)
        } else {
          hiddenByModel.delete(id)
        }
      }
    )
  } catch (error) {
    if (error instanceof SceneDisconnected && error.retryable) {
      return 'unavailable'
    }
  }
}

export function sameSource(a: KclSourceSnapshot, b: KclSourceSnapshot) {
  if (a.src !== b.src || a.files.size !== b.files.size) return false
  for (const [path, bytes] of a.files) {
    const other = b.files.get(path)
    if (
      !other ||
      other.length !== bytes.length ||
      !bytes.every((byte, i) => byte === other[i])
    )
      return false
  }
  return true
}

/** Geometry queries must stay on the connection that produced the entities. */
export async function inspectScene(
  scene: Pick<SceneConnection, 'send'> & { isConnected(): boolean },
  run: AbortSignal,
  hiddenByModel?: ReadonlySet<string>
): Promise<GeometrySummary | undefined> {
  const send = async (cmd: ModelingCmd) => {
    run.throwIfAborted()
    const response = await scene.send({
      type: 'modeling_cmd_req',
      cmd_id: uuidv4(),
      cmd,
    })
    run.throwIfAborted()
    const reply = isArray(response) ? response[0] : response
    if (reply?.success && isModelingResponse(reply))
      return reply.resp.data.modeling_response
  }
  // Bound each batch and stop as soon as we can confirm a second solid.
  const pageSize = 32
  const seen = new Set<string>()
  let confirmed = 0
  let hasSolid = false
  let incomplete = false
  for (let skip = 0; ; skip += pageSize) {
    const result = await send({
      type: 'scene_get_entity_ids',
      filter: ['solid3d'],
      skip,
      take: pageSize,
    }).catch(() => undefined)
    run.throwIfAborted()
    if (!scene.isConnected()) return
    // A partial scan can pass only after a solid has been identified.
    const partial = hasSolid ? 'solid-incomplete' : undefined
    const page =
      result?.type === 'scene_get_entity_ids'
        ? result.data?.entity_ids?.[0]
        : undefined
    if (
      !isArray(page) ||
      !page.every((id) => typeof id === 'string' && id.length > 0)
    )
      return partial
    if (page.length === 0) {
      if (skip === 0) return 'empty'
      break
    }
    if (skip === 0 && page.length === 1) {
      const body = await send({
        type: 'solid3d_get_body_type',
        object_id: page[0],
      })
      if (body?.type === 'solid3d_get_body_type') return body.data.body_type
      return
    }

    // Interactive hide/show commands can mask a second solid. An isolated
    // execution is authoritative when several objects need disambiguation.
    if (!hiddenByModel) return
    const ids = [...new Set(page)].filter((id) => !seen.has(id))
    if (!ids.length) return partial
    for (const id of ids) seen.add(id)
    const bodies = await describeBodies(scene.send, ids).catch(() => undefined)
    run.throwIfAborted()
    if (!scene.isConnected()) return
    if (!bodies) return partial
    for (const body of bodies) {
      if (body.type === 'surface') continue
      if (body.type !== 'solid') {
        incomplete = true
        continue
      }
      hasSolid = true
      if (body.visibility !== 'visible' && body.visibility !== 'hidden')
        incomplete = true
      if (
        body.visibility === 'visible' ||
        (body.visibility === 'hidden' && hiddenByModel.has(body.id))
      ) {
        confirmed++
        if (confirmed === 2) return 'multiple'
      }
    }
    if (page.length < pageSize) break
  }
  if (hasSolid)
    return incomplete || confirmed !== 1 ? 'solid-incomplete' : 'solid'
  if (!incomplete) return 'surface'
}
