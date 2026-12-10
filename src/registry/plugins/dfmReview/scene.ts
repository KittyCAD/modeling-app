import type { ModelingCmd, ModelingCmdReq } from '@kittycad/lib'
import type { KclManager } from '@src/lang/KclManager'
import { engineIdForArtifact } from '@src/lang/std/kclNamedViews'
import type { ArtifactGraph } from '@src/lang/wasm'
import { bytesToBase64 } from '@src/lib/base64'
import type { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import {
  isExportResponse,
  isModelingBatchResponse,
  isModelingResponse,
} from '@src/lib/kcSdkGuards'
import { isArray, isRecord, uuidv4 } from '@src/lib/utils'
import type { Selections } from '@src/machines/modelingSharedTypes'

function sendCommand(
  engine: ConnectionManager,
  cmd: ModelingCmd,
  cmdId = uuidv4()
) {
  return engine.sendSceneCommand({
    type: 'modeling_cmd_req',
    cmd_id: cmdId,
    cmd,
  })
}

async function modelingResponse(engine: ConnectionManager, cmd: ModelingCmd) {
  const response = await sendCommand(engine, cmd)
  const single = isArray(response) ? response[0] : response
  if (!isRecord(single) || !isModelingResponse(single) || !single.success)
    return
  return single.resp.data.modeling_response
}

export async function listBodyIds(
  engine: ConnectionManager,
  isCurrent: () => boolean
) {
  const reply = await modelingResponse(engine, {
    type: 'scene_get_entity_ids',
    filter: ['solid3d'],
    skip: 0,
    take: 1000,
  })
  if (reply?.type !== 'scene_get_entity_ids' || !isCurrent()) return undefined
  const [bodyIds] = reply.data.entity_ids
  if (!bodyIds?.length) return bodyIds

  const requests: ModelingCmdReq[] = bodyIds.map((object_id) => ({
    cmd_id: uuidv4(),
    cmd: { type: 'solid3d_get_body_type', object_id },
  }))
  const response = await engine.sendSceneCommand({
    type: 'modeling_cmd_batch_req',
    batch_id: uuidv4(),
    requests,
    responses: true,
  })
  const single = isArray(response) ? response[0] : response
  if (!isRecord(single) || !isModelingBatchResponse(single) || !single.success)
    return undefined

  const solids: string[] = []
  for (const [index, { cmd_id }] of requests.entries()) {
    const result = single.resp.data.responses[cmd_id]
    if (
      !result ||
      !('response' in result) ||
      result.response.type !== 'solid3d_get_body_type'
    )
      return undefined
    if (result.response.data.body_type === 'solid') solids.push(bodyIds[index])
  }
  return solids
}

export async function selectedBodyId(
  engine: ConnectionManager,
  bodyIds: readonly string[],
  selection: Selections,
  artifactGraph: ArtifactGraph
) {
  const { graphSelections, otherSelections } = selection
  if (bodyIds.length === 1) return bodyIds[0]
  if (graphSelections.length !== 1 || otherSelections.length) return undefined
  const [item] = graphSelections
  const reference = item.entityRef
  const artifact = item.artifact
  const faceId =
    reference?.type === 'face'
      ? reference.face_id
      : artifact?.type === 'wall' || artifact?.type === 'cap'
        ? artifact.id
        : undefined
  if (faceId) {
    const reply = await modelingResponse(engine, {
      type: 'entity_get_parent_id',
      entity_id: faceId,
    })
    if (reply?.type !== 'entity_get_parent_id') return undefined
    return bodyIds.includes(reply.data.entity_id)
      ? reply.data.entity_id
      : undefined
  }

  const directId =
    reference?.type === 'solid3d'
      ? reference.solid3d_id
      : (item.engineEntityId ?? artifact?.id)
  if (directId && bodyIds.includes(directId)) return directId
  const selectedArtifact =
    artifact ?? (directId ? artifactGraph.get(directId) : undefined)
  if (selectedArtifact?.type === 'sweep') {
    const root = engineIdForArtifact({
      id: selectedArtifact.id,
      artifact: selectedArtifact,
      artifactGraph,
    })
    if (bodyIds.includes(root)) return root
  }

  return undefined
}

export async function exportReviewBody(
  engine: ConnectionManager,
  bodyId: string
) {
  const cmdId = uuidv4()
  try {
    const response = await sendCommand(
      engine,
      {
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
      },
      cmdId
    )
    const single = isArray(response) ? response[0] : response
    if (!isRecord(single) || !isExportResponse(single) || !single.success) {
      return new Error('The modeling engine could not export this solid.')
    }
    const [archive] = single.resp.data.files
    if (
      single.resp.data.files.length !== 1 ||
      !archive.name.toLowerCase().endsWith('.3dm') ||
      !archive.contents.length
    ) {
      return new Error('The modeling engine returned an invalid 3DM export.')
    }
    return bytesToBase64(Uint8Array.from(archive.contents))
  } finally {
    // This one-shot export has no consumers after the IPC archive is prepared.
    delete engine.responseMap[cmdId]
  }
}

export async function liveBodyChildren(
  engine: ConnectionManager,
  bodyId: string
) {
  const reply = await modelingResponse(engine, {
    type: 'entity_get_all_child_uuids',
    entity_id: bodyId,
  })
  return reply?.type === 'entity_get_all_child_uuids'
    ? reply.data.entity_ids
    : new Error('The live faces could not be verified.')
}

type SceneEditor = Pick<
  KclManager,
  | 'execStateSignal'
  | 'engineSceneGenerationSignal'
  | 'isExecutingSignal'
  | 'path'
  | 'hasErrors'
  | 'hasEditsSinceLastExecutionSignal'
>
type SceneConnection = Pick<ConnectionManager, 'connection' | 'isReady'>

export function captureReviewScene(
  editor: SceneEditor,
  engine: SceneConnection
) {
  if (
    !engine.connection ||
    !engine.isReady ||
    editor.isExecutingSignal.peek() ||
    editor.hasErrors() ||
    editor.hasEditsSinceLastExecutionSignal.peek()
  )
    return undefined

  return {
    editor,
    path: editor.path,
    engine,
    connection: engine.connection,
    revision: editor.execStateSignal.peek(),
    generation: editor.engineSceneGenerationSignal.peek(),
  }
}

export function isReviewSceneCurrent(
  scene: NonNullable<ReturnType<typeof captureReviewScene>>
) {
  const active = captureReviewScene(scene.editor, scene.engine)
  return (
    active !== undefined &&
    active.connection === scene.connection &&
    active.path === scene.path &&
    active.revision === scene.revision &&
    active.generation === scene.generation
  )
}
