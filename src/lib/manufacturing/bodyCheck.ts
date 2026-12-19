import type {
  BodyType,
  Client,
  ModelingCmd,
  ModelingCmdReq,
} from '@kittycad/lib'
import type { SceneConnection } from '@src/lib/kcl/scene/connection'
import {
  isModelingBatchResponse,
  isModelingResponse,
} from '@src/lib/kcSdkGuards'
import { PENDING_COMMAND_TIMEOUT } from '@src/lib/constants'
import type { App } from '@src/lib/app'
import type { ProjectArchiveFile } from '@src/lib/cloudProjects/runtime/types'
import { kclExecutionSettingsService } from '@src/lib/kcl/scene/executionSettingsContract'
import type { KclSourceSnapshot } from '@src/lib/kcl/execution/sources'
import { SceneDisconnected } from '@src/lib/kcl/scene/recovery'
import {
  capturePart,
  EngineUnavailableError,
  MultipleSolidsError,
  partExtension,
  readImports,
  selectionError,
  type ModelFile,
  type Part,
} from '@src/lib/manufacturing/part'
import { isErr } from '@src/lib/trap'
import { isArray, uuidv4 } from '@src/lib/utils'
import { settingsService } from '@src/registry/contracts/settings'

type ArchiveFiles = ReadonlyMap<string, Uint8Array>

function kclFiles(files: readonly ProjectArchiveFile[]): ArchiveFiles {
  return new Map(
    files
      .filter((file) => partExtension.test(file.relativePath))
      .map((file) => [file.relativePath, file.data])
  )
}

// Evaluate the bytes that Factory will receive, independently of the visible editor.
async function modelSource(
  part: Part,
  client: Client,
  archives: Map<string, ArchiveFiles>,
  wasm: App['wasmPromise'],
  signal: AbortSignal,
  local?: ArchiveFiles
): Promise<{ snapshot: KclSourceSnapshot; imports: ModelFile[] } | Error> {
  const project = part.project
  let archive = local
  if (project.id && project.version) {
    const key = JSON.stringify([project.id, project.version])
    archive = archives.get(key)
    if (!archive) {
      const { downloadRemoteProjectArchive } = await import(
        '@src/lib/cloudProjects/runtime/api'
      )
      const { parseProjectArchive } = await import(
        '@src/lib/cloudProjects/runtime/archive'
      )
      const zip = await downloadRemoteProjectArchive(
        { enabled: true, token: client.token, baseUrl: client.baseUrl },
        project.id,
        project.version,
        undefined,
        signal
      )
      const saved = await parseProjectArchive(zip)
      archive = kclFiles(saved)
      archives.set(key, archive)
    }
  }

  const selected = await capturePart(
    part.source,
    part.entry,
    async (path) => {
      signal.throwIfAborted()
      if (archive) {
        const bytes = archive.get(path)
        return bytes && new Blob([bytes.slice()])
      }
      return part.files.find((file) => file.path === path)?.data
    },
    readImports(await wasm),
    project
  )
  if (isErr(selected)) return selected
  const files = new Map<string, Uint8Array>()
  const imports: ModelFile[] = []
  for (const { path, data } of selected.files) {
    signal.throwIfAborted()
    const bytes = archive?.get(path) ?? new Uint8Array(await data.arrayBuffer())
    files.set('/factory/' + path, bytes)
    if (path !== selected.entry) imports.push({ path, size: bytes.byteLength })
  }
  return { snapshot: { src: '/factory/' + selected.entry, files }, imports }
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
  app: Pick<App, 'registry' | 'wasmPromise'>,
  client: Client,
  snapshot: KclSourceSnapshot,
  signal: AbortSignal
): Promise<BodyType | 'empty' | 'multiple' | SceneDisconnected | undefined> {
  const { openKclGeometryExecution } = await import('@src/lib/kcl/scene/open')
  const source = snapshot.files.get(snapshot.src)
  if (!source) return
  const { readKclVersion } = await import('@src/lib/kcl/execution/nativeInputs')
  const kclVersion = await readKclVersion(
    new TextDecoder().decode(source),
    app.wasmPromise
  )
  if (isErr(kclVersion)) return
  const disconnected = new AbortController()
  const disconnectFailure = (fallback?: Error) => {
    const failure: unknown = disconnected.signal.reason ?? fallback
    if (failure instanceof SceneDisconnected) return failure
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
    wasm: app.wasmPromise,
    settings: app.registry.required(settingsService),
    nativeSettings: app.registry.required(kclExecutionSettingsService),
    token: client.token,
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

    // Bound each batch and stop as soon as we can confirm a second part.
    const pageSize = 32
    const seen = new Set<string>()
    let confirmed = 0
    let hasSolid = false
    let missingType = false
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
      const partial = hasSolid ? 'solid' : undefined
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
          missingType = true
          continue
        }
        hasSolid = true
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
    if (hasSolid) return 'solid'
    if (!missingType) return 'surface'
  } catch {
    return disconnectFailure()
  } finally {
    await scene.dispose()
  }
}

export async function checkBodies(
  app: Pick<App, 'registry' | 'wasmPromise'>,
  client: Client,
  parts: readonly Part[],
  lifetime: AbortSignal,
  localFiles?: readonly ProjectArchiveFile[]
): Promise<Map<string, ModelFile[]> | Error> {
  const invalid = selectionError(
    parts,
    parts[0]?.project?.id ? 'revision' : 'submission'
  )
  if (invalid) return new Error(invalid)
  const archives = new Map<string, ArchiveFiles>()
  const local = localFiles && kclFiles(localFiles)
  const importsByEntry = new Map<string, ModelFile[]>()
  for (const part of parts) {
    const signal = AbortSignal.any([
      lifetime,
      AbortSignal.timeout(PENDING_COMMAND_TIMEOUT),
    ])
    const problem = () =>
      new Error(
        'Could not verify the 3D body in ' +
          part.entry +
          '. Check the model and engine connection, then try again.'
      )
    try {
      signal.throwIfAborted()
      const model = await modelSource(
        part,
        client,
        archives,
        app.wasmPromise,
        signal,
        local
      )
      signal.throwIfAborted()
      if (isErr(model)) return model
      const body = await inspectBody(app, client, model.snapshot, signal)
      if (signal.aborted) return problem()
      if (body instanceof SceneDisconnected && body.retryable)
        return new EngineUnavailableError(part.entry)
      if (body === 'empty')
        return new Error(
          part.entry + ' has no 3D body. Choose a model with one solid body.'
        )
      if (body === 'multiple') return new MultipleSolidsError(part)
      if (body === 'surface')
        return new Error(
          part.entry +
            ' contains only surfaces. Choose a model with one solid body.'
        )
      if (body !== 'solid') return problem()
      importsByEntry.set(part.entry, model.imports)
    } catch {
      return problem()
    }
  }
  return importsByEntry
}
