import { computed } from '@preact/signals-core'
import type { ModelingSceneAccess } from '@src/lib/kcl/registry/contract'
import { parseLiveReview, requestReview } from '@src/lib/dfm/api'
import type { BodyReview, DfmSource } from '@src/lib/dfm/DfmArea'
import {
  captureBody,
  getBodyIds,
  modelingResponse,
  sceneFocus,
} from '@src/lib/dfm/scene'

export function bindDfmSource(
  scene: ModelingSceneAccess,
  token: string,
  baseUrl: string | undefined,
  isCurrent: () => boolean,
  cutter?: number
) {
  const { commands } = scene
  const pickedFaces = computed(() =>
    scene.selection.dialogOpen.value
      ? []
      : scene.selection.displayed.value.flatMap(({ reference }) =>
          reference.type === 'face' ? [reference.face_id.toLowerCase()] : []
        )
  )
  let cached: readonly BodyReview[] | undefined
  const review: Pick<DfmSource, 'cachedReview' | 'subscribeFaces' | 'review'> =
    {
      cachedReview: () => (isCurrent() ? cached : undefined),
      subscribeFaces: (listener) => pickedFaces.subscribe(listener),
      async review(signal, publish) {
        const valid = () => isCurrent() && !signal.aborted
        if (!valid())
          return new Error('Render the model before running a review.')
        cached = undefined
        const ids = await getBodyIds(commands, signal)
        if (ids instanceof Error) return ids
        if (!valid()) return

        const statuses: (BodyReview | undefined)[] = ids.map((id, index) => ({
          id,
          name: `Solid ${index + 1}`,
          state: 'pending',
        }))
        const update = () => {
          if (valid()) publish(statuses.filter((item) => item !== undefined))
        }
        update()

        async function analyzeBody(id: string) {
          const type = await modelingResponse(commands, {
            type: 'solid3d_get_body_type',
            object_id: id,
          })
          if (type?.type !== 'solid3d_get_body_type')
            return new Error('The body type could not be determined.')
          if (type.data.body_type !== 'solid' || !valid()) return
          const archive = await captureBody(commands, id, signal)
          if (archive instanceof Error) return archive
          if (!valid()) return
          const response = await requestReview(
            token,
            baseUrl,
            { bytes: archive.bytes, format: '3dm' },
            signal,
            cutter,
            valid
          )
          if (response instanceof Error) return response
          return parseLiveReview(response, archive.liveFaces)
        }

        // Each worker processes one request at a time.
        for (const [index, body] of statuses.entries()) {
          if (!body || !valid()) return
          const result = await analyzeBody(body.id).catch(
            () => new Error('This solid could not be reviewed.')
          )
          if (!valid()) return
          statuses[index] =
            result instanceof Error
              ? { ...body, state: 'failed', message: result.message }
              : result
                ? { ...body, state: 'complete', report: result }
                : undefined
          update()
        }
        if (valid()) cached = statuses.filter((item) => item !== undefined)
      },
    }
  return (): DfmSource => {
    const focus = sceneFocus(scene, isCurrent)
    return {
      ...review,
      focus: focus.focus,
      clearFocus: () => {
        void focus.clearFocus().catch(() => {})
      },
    }
  }
}
