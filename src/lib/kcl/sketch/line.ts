import * as Effect from 'effect/Effect'
import {
  sketchCapabilities,
  nativeEdit,
  drafting,
  type SketchSession,
} from '@src/lib/kcl/sketch/interaction'
import { TOOLBAR_COMMAND_IDS } from '@src/registry/extensions/commands/toolbarCommandIds'
import {
  isPointSegment,
  isLineSegment,
} from '@src/machines/sketchSolve/constraints/constraintUtils'
import {
  beginLine,
  commitLine,
  startNextDraftLine,
  constrainDraftLine,
} from '@src/lib/kcl/sketch/lineEdits'
import type { SketchEdit, SketchTool } from '@src/lib/kcl/sketch/workflow'
import type { DraftEntities } from '@src/machines/sketchSolve/tools/draftLineConstraint'

type Draft = SketchEdit & {
  newLineEndPointId?: number
  newlyAddedEntities?: DraftEntities
}

function showDraft(
  session: Pick<SketchSession, 'draft' | 'publish'>,
  edit: Draft
) {
  const {
    new_objects: ids,
    new_graph: { objects },
  } = edit.sceneGraphDelta
  const points = ids.filter((id) => isPointSegment(objects[id]))
  const line = ids.findLast((id) => isLineSegment(objects[id]))
  const endpoint = edit.newLineEndPointId ?? points.at(-1)
  if (endpoint === undefined)
    return new Error('The sketch has no new line endpoint.')
  session.publish(edit, false)
  session.draft(
    edit.newlyAddedEntities ?? {
      segmentIds: line === undefined ? points : [...points, line],
      constraintIds: [],
    }
  )
  return endpoint
}

/** A committed endpoint can seed the next line. Only a pointer move creates its draft. */
export const line: SketchTool = {
  id: 'lineTool',
  command: {
    id: TOOLBAR_COMMAND_IDS.sketchSolve.line,
    displayName: 'Line',
    description: 'Start drawing straight lines.',
    icon: 'line',
  },
  pickSegment: 'Line',
  run: Effect.gen(function* () {
    const session = yield* sketchCapabilities(...drafting)
    const { rustContext, sketchId, fileSettings } = session
    const shared = {
      rustContext,
      sketchId,
      fileSettings,
      signal: session.signal,
    }
    while (true) {
      const start = yield* session.pick({ kind: 'point' })
      if (start.type === 'escape' || start.type === 'unequip') return
      if (start.type !== 'add point') continue
      const first = yield* nativeEdit(() =>
        beginLine({
          ...shared,
          pointData: start.data,
          snapTarget: start.snapTarget,
        })
      )
      session.signal.throwIfAborted()
      if ('error' in first) {
        session.report(first)
        continue
      }
      let anchor = start.data
      let endpoint = showDraft(session, first)
      while (true) {
        if (endpoint instanceof Error) {
          session.report(endpoint)
          return
        }
        const end = yield* session.pick({ kind: 'endpoint', id: endpoint })
        if (end.type === 'escape' || end.type === 'unequip') {
          yield* session.discardDraft
          if (end.type === 'unequip') return
          break
        }
        if (end.type === 'constrain draft segment') {
          const edit = yield* nativeEdit(() =>
            constrainDraftLine({
              rustContext,
              sketchId,
              signal: session.signal,
              ...end.data,
            })
          )
          if ('error' in edit) session.report(edit)
          else {
            session.publish(edit, false)
            session.draft(edit.draftEntities)
          }
          continue
        }
        if (end.type !== 'add point') continue
        if (anchor[0] === end.data[0] && anchor[1] === end.data[1]) continue
        const id = endpoint
        const result = yield* nativeEdit(() =>
          commitLine({
            ...shared,
            id,
            pointData: end.data,
            snapTarget: end.snapTarget,
            isDoubleClick: end.isDoubleClick,
          })
        )
        session.signal.throwIfAborted()
        if ('error' in result) {
          session.report(result)
          yield* session.discardDraft
          return
        }
        session.publish(result, true)
        session.clearDraft()
        if (result.lastPointId === undefined) break
        const next = yield* session.pick({ kind: 'continue' })
        if (next.type === 'unequip') return
        if (next.type !== 'start next draft line') break
        const draft = yield* nativeEdit(() =>
          startNextDraftLine({
            ...shared,
            lastPointId: result.lastPointId,
            sceneGraphDelta: result.sceneGraphDelta,
            draftPointData: next.data,
          })
        )
        session.signal.throwIfAborted()
        if ('error' in draft) {
          session.report(draft)
          break
        }
        anchor = end.data
        endpoint = showDraft(session, draft)
      }
    }
  }),
}
