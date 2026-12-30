import { listenForStroke } from '@src/lib/kcl/sketch/stroke'
import { distance2d } from '@src/lib/utils2d'
import { findClosestApiObjects } from '@src/machines/sketchSolve/interaction/interactionHelpers'
import { getCurrentSketchObjectsById } from '@src/machines/sketchSolve/sceneGraphUtils'
import type { ApiObject } from '@rust/kcl-lib/bindings/FrontendApi'
import { baseUnitToNumericSuffix } from '@src/lang/wasm'
import type { Listen, SketchHost } from '@src/lib/kcl/sketch/workflow'
import { jsAppSettings } from '@src/lib/settings/settingsUtils'
import {
  getCoincidentCluster,
  isLineSegment,
  isPointSegment,
  pointToCoords2d,
} from '@src/machines/sketchSolve/constraints/constraintUtils'
import {
  clearToolSnappingState,
  getBestSnappingCandidate,
  sendHoveredSnappingCandidate,
  updateToolSnappingPreview,
} from '@src/machines/sketchSolve/tools/toolSnappingUtils'
// Don't snap to the current draft point and the opposite point's cluster.
function getSnappingExcludedPointIds(
  objects: ApiObject[],
  draftPointId?: number
) {
  const excludedPointIds = new Set<number>()
  if (draftPointId === undefined) {
    return excludedPointIds
  }

  excludedPointIds.add(draftPointId)

  const draftLine = objects.find(
    (obj) =>
      isLineSegment(obj) &&
      (obj.kind.segment.start === draftPointId ||
        obj.kind.segment.end === draftPointId)
  )

  if (isLineSegment(draftLine)) {
    const fixedPointId =
      draftLine.kind.segment.start === draftPointId
        ? draftLine.kind.segment.end
        : draftLine.kind.segment.start

    getCoincidentCluster(fixedPointId, objects).forEach((pointId) => {
      excludedPointIds.add(pointId)
    })
  }

  return excludedPointIds
}

/** A pick owns the scene callbacks until the next native operation begins. */
export function scenePicks(
  host: SketchHost,
  parent: NonNullable<
    Parameters<typeof sendHoveredSnappingCandidate>[0]['_parent']
  >
): Listen {
  // Temporary until Point moves to a workflow. The shared snapping helpers
  // still look up the sketch through a child actor's _parent.
  const self = { _parent: parent }
  const { sceneInfra, sketchId, rustContext } = host
  return (stage, send, signal) => {
    if (stage.kind === 'interaction')
      return stage.listen(() => send({ type: 'confirmed' }), signal)
    if (stage.kind === 'stroke')
      return listenForStroke(sceneInfra, stage, send, signal)
    const endpoint = stage.kind === 'endpoint' ? stage.id : undefined
    function existingPoint(x: number, y: number) {
      const sceneGraphDelta =
        parent.getSnapshot?.().context?.sketchExecOutcome?.sceneGraphDelta
      if (!sceneGraphDelta || stage.kind !== 'existingPoint') return
      const objects = getCurrentSketchObjectsById(
        sceneGraphDelta.new_graph.objects,
        sketchId
      )
      for (const { apiObject } of findClosestApiObjects(
        [x, y],
        objects,
        sceneInfra
      )) {
        if (
          isPointSegment(apiObject) &&
          stage.accepts(apiObject.id, sceneGraphDelta)
        ) {
          return { point: apiObject, sceneGraphDelta }
        }
      }
    }
    function snap(x: number, y: number, mouseEvent: MouseEvent) {
      const candidate = getBestSnappingCandidate({
        self,
        sceneInfra,
        sketchId,
        mousePosition: [x, y],
        mouseEvent,
        excludedPointIds: 'exclude' in stage ? stage.exclude : undefined,
        getExcludedPointIds: (objects) =>
          getSnappingExcludedPointIds(objects, endpoint),
      })
      if (
        candidate &&
        stage.kind === 'preview' &&
        stage.acceptsSnap &&
        !stage.acceptsSnap(candidate.target)
      )
        return null
      return candidate
    }
    let lastSnap: ReturnType<typeof snap> = null
    let editing = false
    let pending: Promise<void> | undefined
    // Keep the latest pointer position while the solver is busy. On release,
    // drain just the in-flight edit before handing the scene to the next pick.
    let queued: [number, number] | undefined
    async function previewMoves() {
      if (stage.kind !== 'preview') return
      try {
        while (queued && !signal.aborted) {
          const point = queued
          queued = undefined
          const edit = await stage.move(point)
          if (edit && !signal.aborted) host.publish(edit, false)
        }
      } catch (error) {
        if (!signal.aborted) host.report(error)
      } finally {
        pending = undefined
      }
    }
    sceneInfra.setCallbacks({
      onClick: (args) => {
        if (signal.aborted || !args || args.mouseEvent.which !== 1) return
        if (stage.kind === 'move') return
        if (stage.kind === 'continue') {
          if (args.mouseEvent.detail === 2) send({ type: 'finish line chain' })
          return
        }
        const point = args.intersectionPoint?.twoD
        if (!point) return
        if (stage.kind === 'existingPoint') {
          const hit = existingPoint(point.x, point.y)
          if (hit)
            send({
              type: 'picked point',
              id: hit.point.id,
              sceneGraphDelta: hit.sceneGraphDelta,
            })
          return
        }
        const candidate =
          snap(point.x, point.y, args.mouseEvent) ??
          (stage.kind === 'preview' &&
          stage.retainSnapWithin &&
          lastSnap &&
          distance2d([point.x, point.y], lastSnap.position) <=
            stage.retainSnapWithin
            ? lastSnap
            : null)
        const [x, y] = candidate?.position ?? [point.x, point.y]
        send({
          type: 'add point',
          data: [x, y],
          snapTarget: candidate?.target,
          isDoubleClick: args.mouseEvent.detail === 2,
          id: endpoint,
        })
      },
      onMove: async (args) => {
        if (signal.aborted || editing) return
        const point = args?.intersectionPoint?.twoD
        if (!point || !args) {
          lastSnap = null
          clearToolSnappingState({ self, sceneInfra })
          return
        }
        if (stage.kind === 'continue') {
          send({ type: 'start next draft line', data: [point.x, point.y] })
          return
        }
        if (stage.kind === 'existingPoint') {
          const hit = existingPoint(point.x, point.y)
          if (!hit) {
            clearToolSnappingState({ self, sceneInfra })
            return
          }
          const target = {
            target: { type: 'point' as const, id: hit.point.id },
            position: pointToCoords2d(hit.point),
            distance: 0,
          }
          sendHoveredSnappingCandidate(self, target)
          updateToolSnappingPreview({ sceneInfra, target })
          return
        }
        const candidate = snap(point.x, point.y, args.mouseEvent)
        if (stage.kind === 'move') {
          send({
            type: 'pointer moved',
            data: candidate?.position ?? [point.x, point.y],
          })
          return
        }
        lastSnap = candidate
        sendHoveredSnappingCandidate(self, candidate)
        updateToolSnappingPreview({ sceneInfra, target: candidate })
        const [x, y] = candidate?.position ?? [point.x, point.y]
        if (stage.kind === 'preview') {
          queued = [x, y]
          pending ??= previewMoves()
          return pending
        }
        if (endpoint === undefined) return
        const units = baseUnitToNumericSuffix(
          host.fileSettings.defaultLengthUnit
        )
        try {
          editing = true
          const preview = rustContext.editSegments(
            0,
            sketchId,
            [
              {
                id: endpoint,
                ctor: {
                  type: 'Point',
                  position: {
                    x: { type: 'Var', value: x, units },
                    y: { type: 'Var', value: y, units },
                  },
                },
              },
            ],
            jsAppSettings(rustContext.settingsActor)
          )
          pending = preview.then(
            () => undefined,
            () => undefined
          )
          const result = await preview
          pending = undefined
          if (signal.aborted) return
          host.publish(result, false)
          await new Promise((resolve) => requestAnimationFrame(resolve))
        } catch (error) {
          if (!signal.aborted) host.report(error)
        } finally {
          editing = false
        }
      },
    })
    return () => {
      if (stage.kind === 'preview') stage.remove?.()
      clearToolSnappingState({ self, sceneInfra })
      sceneInfra.setCallbacks({ onClick: () => {}, onMove: () => {} })
      return pending
    }
  }
}
