import type { ModelingCmd, ModelingCmdReq } from '@kittycad/lib'
import type { SceneConnection } from '@src/lib/kcl/scene/connection'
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
}
interface Inputs {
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

async function inspectBody(
  { wasm, settings, nativeSettings, token }: Inputs,
  snapshot: KclSourceSnapshot,
  signal: AbortSignal
): Promise<GeometrySummary | undefined> {
  const { openKclGeometryExecution } = await import('@src/lib/kcl/scene/open')
  const source = snapshot.files.get(snapshot.src)
  if (!source) return
  const { readKclVersion } = await import('@src/lib/kcl/execution/nativeInputs')
  const kclVersion = await readKclVersion(
    new TextDecoder().decode(source),
    wasm
  )
  if (isErr(kclVersion)) return
  const disconnected = new AbortController()
  const disconnectFailure = (fallback?: Error) => {
    const failure: unknown = disconnected.signal.reason ?? fallback
    if (failure instanceof SceneDisconnected && failure.retryable)
      return 'unavailable' as const
  }
  const run = AbortSignal.any([signal, disconnected.signal])
  run.throwIfAborted()
  // Observe KCL's actual visibility targets. The engine also hides tools used by
  // merged extrusions, and two KCL names can refer to the same finished body.
  const hiddenByModel = new Set<string>()
  const scene = await openKclGeometryExecution({
    onModelingVisibility: (id, hidden) => {
      if (hidden) hiddenByModel.add(id)
      else hiddenByModel.delete(id)
    },
    wasm,
    settings,
    nativeSettings,
    token,
    kclVersion,
    size: { width: 256, height: 256 },
    signal: run,
    onDisconnect: (error) => disconnected.abort(error),
  })
  if (isErr(scene)) return disconnectFailure(scene)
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
  try {
    run.throwIfAborted()
    if (!scene.isConnected()) return
    await scene.runtime.execute(snapshot)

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

      const ids = [...new Set(page)].filter((id) => !seen.has(id))
      if (!ids.length) return partial
      for (const id of ids) seen.add(id)
      const bodies = await describeBodies(scene.send, ids).catch(
        () => undefined
      )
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
  } catch {
    return disconnectFailure()
  } finally {
    await scene.dispose()
  }
}

function sameSource(a: KclSourceSnapshot, b: KclSourceSnapshot) {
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

/** Reuse the last conclusive solid check only for identical inputs within this execution context. */
export function createGeometryInspector(
  inputs: Inputs,
  lifetime: AbortSignal
): KclGeometryService {
  let last: KclSourceSnapshot | undefined
  return {
    async inspect(snapshot, signal) {
      const run = AbortSignal.any([lifetime, signal])
      run.throwIfAborted()
      if (last && sameSource(last, snapshot)) return 'solid'
      const captured = {
        src: snapshot.src,
        files: new Map(
          [...snapshot.files].map(([path, bytes]) => [path, bytes.slice()])
        ),
      }
      const result = await inspectBody(inputs, captured, run)
      run.throwIfAborted()
      if (result === 'solid') last = captured
      return result ?? 'unknown'
    },
  }
}
