import * as Effect from 'effect/Effect'
import {
  sketchCapabilities,
  nativeEdit,
  drafting,
} from '@src/lib/kcl/sketch/interaction'
import type {
  ApiObject,
  SceneGraphDelta,
} from '@rust/kcl-lib/bindings/FrontendApi'
import { TOOLBAR_COMMAND_IDS } from '@src/registry/extensions/commands/toolbarCommandIds'
import type {
  SketchHost,
  SketchTool,
  SketchEdit,
} from '@src/lib/kcl/sketch/workflow'
import type { Coords2d } from '@src/lang/util'
import { arcCtor } from '@src/lib/kcl/sketch/arcGeometry'
import { jsAppSettings } from '@src/lib/settings/settingsUtils'
import { isArcSegment } from '@src/machines/sketchSolve/constraints/constraintUtils'
import { segmentUtilsMap } from '@src/machines/sketchSolve/segments'
import { calculateArcSwapState } from '@src/machines/sketchSolve/tools/centerArcSwapUtils'
import {
  applyConstraintsForSnapTarget,
  GRID_TARGET,
  getConstraintsForSnapTarget,
  type SnapTarget,
} from '@src/machines/sketchSolve/snapping'
export function getArcPointIdsForSegment(
  objects: ApiObject[],
  arcId: number | undefined
): number[] {
  if (arcId === undefined) {
    return []
  }

  const arcObj = objects[arcId]
  if (!isArcSegment(arcObj)) {
    return []
  }

  return [
    arcObj.kind.segment.center,
    arcObj.kind.segment.start,
    arcObj.kind.segment.end,
  ]
}

/**
 * Given a center, start and arbitrary end point, project the end point onto
 * the circle defined by center->start, preserving radius but using the
 * direction from center to end.
 */
export function projectPointOntoArcRadius({
  center,
  start,
  end,
}: {
  center: [number, number]
  start: [number, number]
  end: [number, number]
}): [number, number] {
  const [cx, cy] = center
  const [sx, sy] = start
  const [ex, ey] = end

  const dxStart = sx - cx
  const dyStart = sy - cy
  const radius = Math.sqrt(dxStart * dxStart + dyStart * dyStart)
  if (!Number.isFinite(radius) || radius < 1e-6) {
    // Degenerate radius, just return the raw end
    return [ex, ey]
  }

  const dx = ex - cx
  const dy = ey - cy
  const len = Math.sqrt(dx * dx + dy * dy)
  if (!Number.isFinite(len) || len < 1e-6) {
    // Mouse at center: keep angle from start
    const angle = Math.atan2(dyStart, dxStart)
    return [cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)]
  }

  const scale = radius / len
  return [cx + dx * scale, cy + dy * scale]
}

type ArcInput = Pick<
  SketchHost,
  'fileSettings' | 'rustContext' | 'sketchId'
> & { centerPoint: Coords2d }
export async function createArc(
  input: ArcInput & { startPoint: Coords2d; centerSnapTarget?: SnapTarget }
): Promise<SketchEdit | { error: string }> {
  const { startPoint, centerSnapTarget, rustContext, sketchId } = input
  try {
    const segmentCtor = arcCtor(input, startPoint, startPoint)
    const settings = jsAppSettings(rustContext.settingsActor)
    await rustContext.prepareForSketchInsertion()
    const result = await rustContext.addSegment(
      0,
      sketchId,
      segmentCtor,
      'arc-segment',
      settings
    )

    const arcObjId = result.sceneGraphDelta.new_objects.find((objId) => {
      const obj = result.sceneGraphDelta.new_graph.objects[objId]
      return isArcSegment(obj)
    })
    if (arcObjId === undefined) {
      return result
    }

    const arcObj = result.sceneGraphDelta.new_graph.objects[arcObjId]
    if (!isArcSegment(arcObj)) {
      return result
    }

    // Only the center is constrained until the user confirms the sweep.
    const snap = await applyConstraintsForSnapTarget({
      segmentId: arcObj.kind.segment.center,
      target: centerSnapTarget,
      rustContext,
      sketchId,
      settings,
    })
    if (!snap.result) return result
    return {
      ...snap.result,
      sceneGraphDelta: {
        ...snap.result.sceneGraphDelta,
        new_objects: [
          ...result.sceneGraphDelta.new_objects,
          ...snap.newObjectIds,
        ],
      },
    }
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) }
  }
}

function readStart(
  delta: SceneGraphDelta,
  arcId: number
): Coords2d | undefined {
  const arc = delta.new_graph.objects[arcId]
  if (!isArcSegment(arc)) return
  const ctor = arc.kind.segment.ctor
  if (
    ctor?.type === 'Arc' &&
    'value' in ctor.start.x &&
    'value' in ctor.start.y
  )
    return [ctor.start.x.value, ctor.start.y.value]
}

export async function finalizeArc(
  input: ArcInput & {
    arcId: number
    endPoint: Coords2d
    sceneGraphDelta: SceneGraphDelta
    startSnapTarget?: SnapTarget
    endSnapTarget?: SnapTarget
    clockwise: boolean
  }
): Promise<SketchEdit | { error: string }> {
  const {
    arcId,
    sceneGraphDelta,
    rustContext,
    sketchId,
    startSnapTarget,
    endSnapTarget,
  } = input
  const arcObj = sceneGraphDelta.new_graph.objects[arcId]
  const start = readStart(sceneGraphDelta, arcId)
  if (!start) return { error: 'Missing arc start point' }
  try {
    const segmentCtor = arcCtor(input, start, input.endPoint, input.clockwise)
    const finalDragAnchorSegmentIds = isArcSegment(arcObj)
      ? Array.from(
          new Set([arcObj.kind.segment.center, arcObj.kind.segment.start])
        )
      : undefined

    const settings = jsAppSettings(rustContext.settingsActor)
    const hasSnapConstraints = [startSnapTarget, endSnapTarget].some(
      (snapTarget) => getConstraintsForSnapTarget(0, snapTarget).length > 0
    )
    const result = await rustContext.editSegments(
      0,
      sketchId,
      [
        {
          id: arcId,
          ctor: segmentCtor,
        },
      ],
      settings,
      !hasSnapConstraints,
      finalDragAnchorSegmentIds
    )

    const editedArc = result.sceneGraphDelta.new_graph.objects[arcId]
    if (!isArcSegment(editedArc)) {
      return { error: 'Failed to find arc after final edit' }
    }

    const fixedArcPointId = editedArc.kind.segment.start
    const clickedArcPointId = editedArc.kind.segment.end
    const snapConstraints = [
      {
        segmentId: fixedArcPointId,
        snapTarget: startSnapTarget,
      },
      {
        segmentId: clickedArcPointId,
        snapTarget: endSnapTarget,
      },
    ].filter(
      (
        target
      ): target is { segmentId: number; snapTarget: NonNullable<SnapTarget> } =>
        target.snapTarget != null &&
        getConstraintsForSnapTarget(target.segmentId, target.snapTarget)
          .length > 0
    )

    if (snapConstraints.length === 0) {
      return result
    }

    const newObjects = [...result.sceneGraphDelta.new_objects]
    let latestKclSource = result.kclSource
    let latestSceneGraphDelta = result.sceneGraphDelta
    let latestCheckpointId = result.checkpointId ?? null

    for (const [
      index,
      { segmentId, snapTarget },
    ] of snapConstraints.entries()) {
      const snapResult = await applyConstraintsForSnapTarget({
        segmentId,
        target: snapTarget,
        rustContext,
        sketchId,
        settings,
        createCheckpoint: index === snapConstraints.length - 1,
      })
      if (snapResult.result === null) {
        continue
      }

      latestKclSource = snapResult.result.kclSource
      latestSceneGraphDelta = snapResult.result.sceneGraphDelta
      latestCheckpointId = snapResult.result.checkpointId ?? null
      newObjects.push(...snapResult.newObjectIds)
    }

    return {
      kclSource: latestKclSource,
      sceneGraphDelta: {
        ...latestSceneGraphDelta,
        new_objects: newObjects,
      },
      checkpointId: latestCheckpointId,
    }
  } catch (error) {
    console.error('Failed to finalize arc:', error)
    return {
      error: error instanceof Error ? error.message : 'Unknown error',
    }
  }
}

/** Only the center and radius are fixed. The pointer traces a directed sweep. */
export const centerArc: SketchTool = {
  id: 'centerArcTool',
  pickSegment: 'Arc',
  command: {
    id: TOOLBAR_COMMAND_IDS.sketchSolve.centerArc,
    displayName: 'Center Arc',
    description: 'Draw an arc by center and two endpoints.',
    icon: 'arcCenter',
  },
  run: Effect.gen(function* () {
    const session = yield* sketchCapabilities(...drafting, 'sceneInfra')
    const { sceneInfra, rustContext, fileSettings, sketchId } = session
    while (true) {
      const center = yield* session.pick({ kind: 'point' })
      if (center.type !== 'add point') return
      const shared = {
        rustContext,
        fileSettings,
        sketchId,
        centerPoint: center.data,
      }
      while (true) {
        const radius = yield* session.pick({
          kind: 'preview',
          exclude: [],
          async move([x, y]) {
            segmentUtilsMap.ArcSegment.updatePreviewCircle({
              sceneInfra,
              center: center.data,
              radius: Math.hypot(x - center.data[0], y - center.data[1]),
            })
            return undefined
          },
          remove: () =>
            segmentUtilsMap.ArcSegment.removePreviewCircle(sceneInfra),
        })
        if (radius.type !== 'add point') return
        if (
          radius.data[0] === center.data[0] &&
          radius.data[1] === center.data[1]
        )
          continue
        const draft = yield* nativeEdit(() =>
          createArc({
            ...shared,
            startPoint: radius.data,
            centerSnapTarget: center.snapTarget,
          })
        )
        session.signal.throwIfAborted()
        if ('error' in draft) {
          session.report(draft)
          continue
        }
        const { sceneGraphDelta } = draft
        const {
          new_objects: ids,
          new_graph: { objects },
        } = sceneGraphDelta
        const arcId = ids.find((id) => isArcSegment(objects[id]))
        session.draft({
          segmentIds: ids.filter((id) => objects[id]?.kind.type === 'Segment'),
          constraintIds: ids.filter(
            (id) => objects[id]?.kind.type === 'Constraint'
          ),
        })
        session.publish(draft, false)
        const start =
          arcId === undefined ? undefined : readStart(sceneGraphDelta, arcId)
        if (arcId === undefined || !start) {
          session.report(new Error('Missing draft arc'))
          yield* session.discardDraft
          return
        }
        let previousEnd: Coords2d | undefined
        let clockwise = false
        const sweep = (point: Coords2d) => {
          const end = projectPointOntoArcRadius({
            center: center.data,
            start,
            end: point,
          })
          clockwise = calculateArcSwapState({
            center: center.data,
            startPoint: start,
            newEndPoint: end,
            previousEnd,
            currentIsSwapped: clockwise,
          }).isSwapped
          previousEnd = end
          return end
        }
        const settings = jsAppSettings(rustContext.settingsActor)
        while (true) {
          const end = yield* session.pick({
            kind: 'preview',
            exclude: getArcPointIdsForSegment(objects, arcId),
            // The projected endpoint usually cannot reach a grid marker.
            acceptsSnap: (target) => target.type !== GRID_TARGET,
            move(point) {
              const projected = sweep(point)
              return rustContext.editSegments(
                0,
                sketchId,
                [
                  {
                    id: arcId,
                    ctor: arcCtor(shared, start, projected, clockwise),
                  },
                ],
                settings,
                false,
                [],
                false
              )
            },
          })
          if (end.type !== 'add point') {
            yield* session.discardDraft
            return
          }
          const endPoint = sweep(end.data)
          const edit = yield* nativeEdit(() =>
            finalizeArc({
              ...shared,
              arcId,
              sceneGraphDelta,
              endPoint,
              clockwise,
              startSnapTarget: radius.snapTarget,
              endSnapTarget: end.snapTarget,
            })
          )
          session.signal.throwIfAborted()
          if ('error' in edit) {
            session.report(edit)
            continue
          }
          session.publish(edit, true)
          session.clearDraft()
          break
        }
        break
      }
    }
  }),
}
