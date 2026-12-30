import { boundSceneCommands } from '@src/lib/kcl/modeling/viewCommands'
import type { ModelingViewContext } from '@src/lib/kcl/registry/contract'
import { isModelingResponse } from '@src/lib/kcSdkGuards'
import { isArray, isRecord } from '@src/lib/utils'

export function reviewTarget(view: ModelingViewContext | undefined) {
  const scene = view?.session.resource.value
  if (!view || !scene) {
    return 'Open Modeling for this file to inspect a solid.'
  }
  const execution = view.viewExecution.state.value
  const { editor, output } = view.executor
  const model = scene.selection.model.value
  if (
    !model ||
    !execution.result ||
    execution.stale ||
    execution.running ||
    execution.error ||
    output.value.running ||
    editor.contents.value !== output.value.contents ||
    (editor.src.value ?? '') !== output.value.src ||
    scene.runtime.executing.value ||
    scene.runtime.failed.value
  ) {
    return 'Render the latest model to review it.'
  }
  return boundSceneCommands(view, scene, model)
}

export type ReviewTarget = ReturnType<typeof reviewTarget>

function response(reply: unknown) {
  if (reply instanceof Error) {
    return reply
  }
  const message = isArray(reply) ? reply[0] : reply
  if (isModelingResponse(message) && message.success) {
    return message.resp.data.modeling_response
  }
  const error =
    isRecord(message) && isArray(message.errors) && message.errors[0]
  return new Error(
    isRecord(error) && typeof error.message === 'string'
      ? error.message
      : 'Engine did not return a result. Check the connection and retry.'
  )
}

export async function reviewModel(send: ReturnType<typeof boundSceneCommands>) {
  const list = response(
    await send({
      type: 'scene_get_entity_ids',
      filter: ['solid3d'],
      skip: 0,
      take: 2,
    })
  )
  if (list instanceof Error) {
    return list
  }
  const ids = list.type === 'scene_get_entity_ids' && list.data.entity_ids[0]
  if (!ids || !ids.length) {
    return new Error('Render a model with one solid to review it.')
  }
  if (ids.length > 1) {
    return new Error('DfM Inspector currently supports one solid at a time.')
  }
  const object_id = ids[0]
  const body = response(
    await send({ type: 'solid3d_get_body_type', object_id })
  )
  if (body instanceof Error) {
    return body
  }
  if (
    body.type !== 'solid3d_get_body_type' ||
    body.data.body_type !== 'solid'
  ) {
    return new Error('Review requires a solid B-rep.')
  }

  const result: unknown = response(
    // @ts-expect-error Modeling API #1522 is newer than the SDK command union.
    await send({ type: 'feature_report', object_id })
  )
  if (result instanceof Error) {
    return result
  }
  const report =
    isRecord(result) &&
    result.type === 'feature_report' &&
    isRecord(result.data) &&
    result.data.report_json
  const holes =
    isRecord(report) && isRecord(report.features) && report.features.holes
  if (!isRecord(holes)) {
    return new Error('Engine returned an invalid feature report.')
  }
  let blind = 0
  let through = 0
  for (const hole of Object.values(holes)) {
    if (isRecord(hole) && 'blind' in hole) {
      blind++
    } else if (isRecord(hole) && 'through' in hole) {
      through++
    }
  }
  return {
    id: object_id,
    blind,
    through,
    json: JSON.stringify(report, null, 2),
  }
}
