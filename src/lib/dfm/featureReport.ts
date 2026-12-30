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
  const model = scene.selection.model.value
  if (
    !model ||
    !execution.result ||
    execution.stale ||
    execution.running ||
    execution.error ||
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
  if (
    isModelingResponse(message) &&
    message.success &&
    message.resp.data?.modeling_response
  ) {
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
  // Engine also lists construction surfaces under solid3d.
  let solidId: string | undefined
  const take = 32
  for (let skip = 0; ; skip += take) {
    const list = response(
      await send({
        type: 'scene_get_entity_ids',
        filter: ['solid3d'],
        skip,
        take,
      })
    )
    if (list instanceof Error) {
      return list
    }
    const ids =
      list.type === 'scene_get_entity_ids' && list.data?.entity_ids?.[0]
    if (!isArray(ids)) {
      return new Error('Engine could not list the model bodies.')
    }
    for (const id of ids) {
      const body = response(
        await send({ type: 'solid3d_get_body_type', object_id: id })
      )
      if (body instanceof Error) {
        return body
      }
      if (body.type !== 'solid3d_get_body_type' || !body.data?.body_type) {
        return new Error('Engine could not identify a model body.')
      }
      if (body.data.body_type === 'surface') {
        continue
      }
      if (body.data.body_type !== 'solid') {
        return new Error('Review requires a solid B-rep.')
      }
      if (solidId) {
        return new Error(
          'DfM Inspector currently supports one solid at a time.'
        )
      }
      solidId = id
    }
    if (ids.length < take) {
      break
    }
  }
  if (!solidId) {
    return new Error('Render a model with one solid to review it.')
  }

  const result: unknown = response(
    // @ts-expect-error Modeling API #1522 is newer than the SDK command union.
    await send({ type: 'feature_report', object_id: solidId })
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
  const blind: Hole[] = []
  const through: Hole[] = []
  for (const [id, hole] of Object.entries(holes)) {
    if (isRecord(hole) && isRecord(hole.blind)) {
      blind.push({ id, profile: hole.blind.profile })
    } else if (isRecord(hole) && isRecord(hole.through)) {
      through.push({ id, profile: hole.through.profile })
    } else {
      return new Error('Engine reported an unknown hole type.')
    }
  }
  return { id: solidId, blind, through, json: JSON.stringify(report, null, 2) }
}

export interface Hole {
  id: string
  profile: unknown
}
