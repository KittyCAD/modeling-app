import * as Effect from 'effect/Effect'
import {
  sketchCapabilities,
  nativeEdit,
  type SketchSession,
} from '@src/lib/kcl/sketch/interaction'
import type { SceneGraphDelta } from '@rust/kcl-lib/bindings/FrontendApi'
import { TOOLBAR_COMMAND_IDS } from '@src/registry/extensions/commands/toolbarCommandIds'
import type { SketchTool, SketchEdit } from '@src/lib/kcl/sketch/workflow'
import {
  getConstraintForSnapTarget,
  type SnapTarget,
} from '@src/machines/sketchSolve/snapping'
import type { SceneInfra } from '@src/clientSideScene/sceneInfra'
import { SKETCH_SOLVE_GROUP } from '@src/clientSideScene/sceneUtils'

import type { Coords2d } from '@src/lang/util'
import { baseUnitToNumericSuffix } from '@src/lang/wasm'

import { jsAppSettings } from '@src/lib/settings/settingsUtils'
import { distance2d } from '@src/lib/utils2d'
import {
  getControlPointSplinePoints,
  isControlPointSplineSegment,
  isLineSegment,
  isPointSegment,
} from '@src/machines/sketchSolve/constraints/constraintUtils'
import { getSketchHoverDistance } from '@src/machines/sketchSolve/interaction/interactionHelpers'
import { getCurrentSketchObjectsById } from '@src/machines/sketchSolve/sceneGraphUtils'
import { Group } from 'three'
import { Line2 } from 'three/examples/jsm/lines/Line2.js'
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js'
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js'

const SPLINE_TOOL_PREVIEW = 'spline-tool-preview'

function getSketchSolveGroup(sceneInfra: SceneInfra): Group | null {
  const group = sceneInfra.scene.getObjectByName(SKETCH_SOLVE_GROUP)
  return group instanceof Group ? group : null
}

function removePreviewLine(line: Line2 | null, sceneInfra: SceneInfra) {
  const previewLine = line ?? getPreviewLine(sceneInfra)
  if (!previewLine) return
  const group = getSketchSolveGroup(sceneInfra)
  if (group && group.children.includes(previewLine)) {
    group.remove(previewLine)
  } else if (previewLine.parent) {
    previewLine.parent.remove(previewLine)
  }
  previewLine.geometry.dispose()
  previewLine.material.dispose()
}

function getPreviewLine(sceneInfra: SceneInfra): Line2 | null {
  const group = getSketchSolveGroup(sceneInfra)
  const previewObject = group?.getObjectByName(SPLINE_TOOL_PREVIEW)
  return previewObject instanceof Line2 ? previewObject : null
}

function upsertPreviewLine({
  sceneInfra,
  from,
  to,
  existingLine,
}: {
  sceneInfra: SceneInfra
  from: Coords2d
  to: Coords2d
  existingLine: Line2 | null
}): Line2 {
  const positions = [from[0], from[1], 0, to[0], to[1], 0]
  if (existingLine) {
    const nextGeometry = new LineGeometry()
    nextGeometry.setPositions(positions)
    const oldGeometry = existingLine.geometry
    existingLine.geometry = nextGeometry
    oldGeometry.dispose()
    return existingLine
  }

  const geometry = new LineGeometry()
  geometry.setPositions(positions)
  const line = new Line2(
    geometry,
    new LineMaterial({
      color: 0xa0a0a0,
      linewidth: 2 * (window.devicePixelRatio || 1),
    })
  )
  line.name = SPLINE_TOOL_PREVIEW

  const group = getSketchSolveGroup(sceneInfra)
  if (group) {
    group.add(line)
  } else {
    sceneInfra.scene.add(line)
  }

  return line
}

function toPointExpr(
  point: Coords2d,
  units: ReturnType<typeof baseUnitToNumericSuffix>
) {
  return {
    x: {
      type: 'Var' as const,
      value: point[0],
      units,
    },
    y: {
      type: 'Var' as const,
      value: point[1],
      units,
    },
  }
}

function getSplineSnapHoverDistance(sceneInfra: SceneInfra) {
  const sketchSolveGroup = getSketchSolveGroup(sceneInfra)
  return getSketchHoverDistance(
    sceneInfra.getClientSceneScaleFactor(sketchSolveGroup)
  )
}

function getControlPointSplineMatchScore(
  candidatePoints: Coords2d[],
  expectedPoints: Coords2d[]
): number {
  if (candidatePoints.length !== expectedPoints.length) {
    return Number.POSITIVE_INFINITY
  }

  let totalDistance = 0
  for (let index = 0; index < candidatePoints.length; index++) {
    totalDistance += distance2d(candidatePoints[index], expectedPoints[index])
  }
  return totalDistance
}

function findControlPointSplineByPoints({
  sceneGraphDelta,
  sketchId,
  expectedPoints,
  previousSplineId,
}: {
  sceneGraphDelta: SceneGraphDelta
  sketchId: number
  expectedPoints: Coords2d[]
  previousSplineId?: number
}) {
  const objects = getCurrentSketchObjectsById(
    sceneGraphDelta.new_graph.objects,
    sketchId
  )
  const preferredIds = new Set(sceneGraphDelta.new_objects.map(Number))
  if (previousSplineId !== undefined) {
    preferredIds.add(previousSplineId)
  }

  const candidates = objects
    .filter(isControlPointSplineSegment)
    .map((candidate) => {
      const candidatePoints = getControlPointSplinePoints(candidate, objects)
      if (!candidatePoints) {
        return null
      }
      return {
        candidate,
        candidatePoints,
        score: getControlPointSplineMatchScore(candidatePoints, expectedPoints),
        preferred:
          preferredIds.has(candidate.id) ||
          candidate.kind.segment.controls.some((id) => preferredIds.has(id)),
      }
    })
    .filter((candidate): candidate is NonNullable<typeof candidate> => {
      return candidate !== null && Number.isFinite(candidate.score)
    })

  candidates.sort((a, b) => {
    if (a.preferred !== b.preferred) {
      return a.preferred ? -1 : 1
    }
    return a.score - b.score
  })

  const bestCandidate = candidates[0]
  if (!bestCandidate) {
    return null
  }

  return bestCandidate.candidate
}

function collectSplineDraftEntities({
  sceneGraphDelta,
  splineId,
}: {
  sceneGraphDelta: SceneGraphDelta
  splineId: number
}) {
  const segmentIds: number[] = []
  for (const obj of sceneGraphDelta.new_graph.objects) {
    if (!obj || obj.kind.type !== 'Segment') continue
    if (obj.id === splineId) {
      segmentIds.push(obj.id)
      continue
    }
    if (isPointSegment(obj) && obj.kind.segment.owner === splineId) {
      segmentIds.push(obj.id)
      continue
    }
    if (isLineSegment(obj) && obj.kind.segment.owner === splineId) {
      segmentIds.push(obj.id)
    }
  }
  return {
    segmentIds,
    constraintIds: [] as number[],
  }
}

function readSpline(
  edit: SketchEdit,
  sketchId: number,
  expectedPoints: Coords2d[],
  previousSplineId?: number
) {
  const segment = findControlPointSplineByPoints({
    sceneGraphDelta: edit.sceneGraphDelta,
    sketchId,
    expectedPoints,
    previousSplineId,
  })
  if (!segment) return
  const points = getControlPointSplinePoints(
    segment,
    edit.sceneGraphDelta.new_graph.objects
  )
  const controls = segment.kind.segment.controls
  const draftPointId = controls.at(-1)
  if (!points || draftPointId === undefined) return
  return {
    points,
    controls,
    draftPointId,
    splineId: segment.id,
    construction: segment.kind.segment.construction,
  }
}

/** A control can be constrained independently. The curve has no solver constraint of its own. */
async function constrain(
  session: Pick<SketchSession, 'rustContext' | 'sketchId'>,
  edit: SketchEdit,
  point: number,
  target?: SnapTarget,
  checkpoint = false
): Promise<SketchEdit> {
  const constraint = target && getConstraintForSnapTarget(point, target)
  if (!constraint) return edit
  const { rustContext, sketchId } = session
  const next = await rustContext.addConstraint(
    0,
    sketchId,
    constraint,
    jsAppSettings(rustContext.settingsActor),
    checkpoint
  )
  return {
    ...next,
    sceneGraphDelta: {
      ...next.sceneGraphDelta,
      new_objects: [
        ...edit.sceneGraphDelta.new_objects,
        ...next.sceneGraphDelta.new_objects,
      ],
    },
  }
}

export const spline: SketchTool = {
  id: 'splineTool',
  command: {
    id: TOOLBAR_COMMAND_IDS.sketchSolve.spline,
    displayName: 'Spline',
    description: 'Draw a control-point spline.',
    icon: 'spline',
    experimental: true,
  },
  run: Effect.gen(function* () {
    const session = yield* sketchCapabilities(
      'pick',
      'publish',
      'report',
      'rustContext',
      'sketchId',
      'fileSettings',
      'signal',
      'draft',
      'clearDraft',
      'sceneInfra'
    )
    const { rustContext, sketchId, sceneInfra, fileSettings, signal } = session
    const units = baseUnitToNumericSuffix(fileSettings.defaultLengthUnit)
    const settings = jsAppSettings(rustContext.settingsActor)
    function curve(points: Coords2d[], construction = false) {
      return {
        type: 'ControlPointSpline' as const,
        points: points.map((point) => toPointExpr(point, units)),
        construction,
      }
    }
    function moveControl(id: number, point: Coords2d, checkpoint = false) {
      return rustContext.editSegments(
        0,
        sketchId,
        [{ id, ctor: { type: 'Point', position: toPointExpr(point, units) } }],
        settings,
        checkpoint
      )
    }
    function show(edit: SketchEdit, splineId: number, commit: boolean) {
      session.draft(
        collectSplineDraftEntities({
          sceneGraphDelta: edit.sceneGraphDelta,
          splineId,
        })
      )
      session.publish(edit, commit)
    }
    while (true) {
      const first = yield* session.pick({ kind: 'point' })
      if (first.type !== 'add point') return
      let line: Line2 | null = null
      const repeat = yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
              removePreviewLine(line, sceneInfra)
            })
          )

          const second = yield* session.pick({
            kind: 'preview',
            exclude: [],
            async move(to) {
              line = upsertPreviewLine({
                sceneInfra,
                from: first.data,
                to,
                existingLine: line,
              })
              return undefined
            },
          })
          if (second.type === 'escape') return true
          if (second.type !== 'add point') return
          const third = yield* session.pick({ kind: 'move' })
          if (third.type === 'escape') return true
          if (third.type !== 'pointer moved') return
          removePreviewLine(line, sceneInfra)
          line = null
          const initial = [first.data, second.data, third.data]
          yield* nativeEdit(() => rustContext.prepareForSketchInsertion())
          signal.throwIfAborted()
          let edit: SketchEdit = yield* nativeEdit(() =>
            rustContext.addSegment(
              0,
              sketchId,
              curve(initial),
              'control-point-spline',
              settings,
              false
            )
          )
          signal.throwIfAborted()
          let state = readSpline(edit, sketchId, initial)
          if (!state) {
            session.report(new Error('Missing draft spline'))
            return
          }
          for (const [index, pick] of [first, second].entries()) {
            const control = state.controls[index]
            edit = yield* nativeEdit(() =>
              constrain(session, edit, control, pick.snapTarget)
            )
            signal.throwIfAborted()
          }
          state = readSpline(edit, sketchId, initial, state.splineId) ?? state
          show(edit, state.splineId, false)
          while (true) {
            const { splineId, draftPointId, controls, construction, points } =
              state
            // Permit a snap back to the first control to close the curve.
            const end = yield* session.pick({
              kind: 'preview',
              exclude: controls.slice(1),
              retainSnapWithin: getSplineSnapHoverDistance(sceneInfra),
              move: (point) => moveControl(draftPointId, point),
            })
            if (end.type !== 'add point') {
              const remaining = points.slice(0, -1)
              const restored =
                remaining.length < 3
                  ? yield* nativeEdit(() =>
                      rustContext.deleteObjects(
                        0,
                        sketchId,
                        [],
                        [splineId],
                        settings,
                        false
                      )
                    )
                  : yield* nativeEdit(() =>
                      rustContext.editSegments(
                        0,
                        sketchId,
                        [
                          {
                            id: splineId,
                            ctor: curve(remaining, construction),
                          },
                        ],
                        settings,
                        false
                      )
                    )
              session.publish(restored, false)
              session.clearDraft()
              if (end.type === 'escape') break
              return
            }
            const target = end.snapTarget
            const snapped =
              target && getConstraintForSnapTarget(draftPointId, target)
            const moved = yield* nativeEdit(() =>
              moveControl(draftPointId, end.data, !snapped)
            )
            signal.throwIfAborted()
            const committed = yield* nativeEdit(() =>
              constrain(session, moved, draftPointId, target, true)
            )
            signal.throwIfAborted()
            show(committed, splineId, true)
            if (target?.type === 'point' && target.id === controls[0]) {
              session.clearDraft()
              break
            }
            const current = readSpline(
              committed,
              sketchId,
              [...points.slice(0, -1), end.data],
              splineId
            )
            if (!current) {
              session.clearDraft()
              session.report(new Error('Missing committed spline'))
              return
            }
            const next = yield* session.pick({
              kind: 'move',
              exclude: current.controls.slice(1),
            })
            if (next.type !== 'pointer moved') {
              session.clearDraft()
              if (next.type === 'escape') break
              return
            }
            const appended = [...current.points, next.data]
            const result = yield* nativeEdit(() =>
              rustContext.editSegments(
                0,
                sketchId,
                [
                  {
                    id: current.splineId,
                    ctor: curve(appended, current.construction),
                  },
                ],
                settings,
                false
              )
            )
            signal.throwIfAborted()
            const updated = readSpline(
              result,
              sketchId,
              appended,
              current.splineId
            )
            if (!updated) {
              session.report(new Error('Missing appended control point'))
              session.clearDraft()
              return
            }
            state = updated
            show(result, state.splineId, false)
          }
          return true
        })
      )
      if (!repeat) return
    }
  }),
}
