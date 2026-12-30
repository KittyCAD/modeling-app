import type { ControllerTarget } from '@src/lib/kcl/modeling/interaction'
import type { ModelingResults } from '@src/lib/kcl/execution/results'
import type { ModelingSource } from '@src/lib/kcl/modeling/source'
import type { ModelingSession } from '@src/lib/kcl/modeling/sessionController'
import type { ModelingMachineInput } from '@src/machines/modelingSharedTypes'
import type { SceneInput } from '@src/lib/kcl/modeling/interaction'
import type { SelectionClickIntent } from '@src/lib/selectionClickBindings'
import type { Subscription } from '@src/lib/engineConnection/utils'
import { defaultSourceRange } from '@src/lang/sourceRange'
import type { SourceRange } from '@src/lang/wasm'
import { isModelingResponse } from '@src/lib/kcSdkGuards'
import { selectSketchPlane } from '@src/lib/selectSketchPlane'
import {
  engineTopologyFallbackFromReference,
  getCodeRefsFromEntityReference,
  getEventForQueryEntityTypeWithPoint,
  normalizeEntityReference,
  showSketchOnImportForFace,
} from '@src/lib/selections'
import { reportRejection } from '@src/lib/trap'
import { isArray, uuidv4 } from '@src/lib/utils'

type PointQuery = Subscription<'query_entity_type_with_point'>
export interface ViewPointQuery {
  event: PointQuery['event']
  callback: (
    reply: Parameters<PointQuery['callback']>[0],
    click?: SelectionClickIntent,
    current?: () => boolean
  ) => void
}

/** Both routes subscribe through the same selection/plane interpretation, using live view selection and visibility. */
export function bindEngineConnectionSubscriptions({
  context,
  send,
  pickingPlane,
  sketching,
  visibility,
  acceptsPick = () => true,
  subscribeToPointQueries = (subscription) =>
    context.engineCommandManager.subscribeTo(subscription),
}: {
  context: Pick<
    ModelingMachineInput,
    'engineCommandManager' | 'rustContext' | 'wasmInstance'
  > & {
    selectionEditor: ControllerTarget &
      Pick<ModelingResults, 'artifactGraph' | 'ast'> & {
        source: Pick<ModelingSource, 'highlightRange' | 'setHighlightRange'>
      }
  }
  send: (event: SceneInput) => void
  pickingPlane: ModelingSession['pickingPlane']
  sketching: ModelingSession['sketching']
  visibility: ModelingSession['visibility']
  acceptsPick?: () => boolean
  /** View-owned input supplies replies from its own requests; the file route uses the connection subscription. */
  subscribeToPointQueries?: (subscription: ViewPointQuery) => () => void
}) {
  const {
    engineCommandManager,
    selectionEditor: kclManager,
    rustContext,
    wasmInstance,
  } = context
  let disposed = false
  const hoverFrameRef = { current: null as number | null }
  const hoveredEntityIdRef = { current: null as string | null }
  const resolvedEntityIdRef = { current: null as string | null }
  const pendingEntityIdRef = { current: null as string | null }
  const hoverRequestTokenRef = { current: 0 }
  const hoverOwnerRef = {
    current: {
      connection: engineCommandManager.connection,
      graph: kclManager.artifactGraph,
    },
  }

  if (!engineCommandManager) return

  const clearHoverFrame = () => {
    if (hoverFrameRef.current !== null) {
      cancelAnimationFrame(hoverFrameRef.current)
      hoverFrameRef.current = null
    }
  }

  const clearHoverRanges = () => {
    if (
      !kclManager.source.highlightRange ||
      (kclManager.source.highlightRange[0] &&
        kclManager.source.highlightRange[0][0] !== 0 &&
        kclManager.source.highlightRange[0][1] !== 0)
    ) {
      kclManager.source.setHighlightRange([defaultSourceRange()])
    }
  }

  const applyHoverReference = (reference: unknown) => {
    if (reference) {
      const entityRef = normalizeEntityReference(reference)
      if (!entityRef) {
        clearHoverRanges()
        return
      }
      const codeRefs = getCodeRefsFromEntityReference(
        entityRef,
        kclManager.artifactGraph
      )
      if (codeRefs && codeRefs.length > 0) {
        const ranges = codeRefs.map(
          (codeRef: { range: SourceRange }) => codeRef.range
        )
        kclManager.source.setHighlightRange(ranges)
      } else {
        clearHoverRanges()
      }
      return
    }

    clearHoverRanges()
  }

  const queryHoverReference = async (
    entityId: string,
    requestToken: number
  ) => {
    const connection = engineCommandManager.connection
    const graph = kclManager.artifactGraph
    try {
      let res = await engineCommandManager.sendSceneCommand({
        type: 'modeling_cmd_req',
        cmd: {
          type: 'query_entity_type',
          entity_id: entityId,
        },
        cmd_id: uuidv4(),
      })

      if (
        hoverRequestTokenRef.current !== requestToken ||
        hoveredEntityIdRef.current !== entityId ||
        engineCommandManager.connection !== connection ||
        kclManager.artifactGraph !== graph
      ) {
        return
      }

      if (!res) {
        applyHoverReference(undefined)
        resolvedEntityIdRef.current = entityId
        return
      }

      if (isArray(res)) {
        res = res[0]
      }

      if (isModelingResponse(res)) {
        const mr = res.resp.data.modeling_response
        if (mr.type === 'query_entity_type') {
          applyHoverReference(mr.data?.reference)
          resolvedEntityIdRef.current = entityId
          return
        }
      }

      applyHoverReference(undefined)
      resolvedEntityIdRef.current = entityId
    } finally {
      // A rejected query must be retryable, but an old owner's completion
      // must not release a newer request for the same entity.
      if (hoverRequestTokenRef.current === requestToken) {
        pendingEntityIdRef.current = null
      }
    }
  }

  const unSubHover = engineCommandManager.subscribeToUnreliable({
    // Coalesce pointer samples into the entity actually hovered this frame.
    event: 'highlight_set_entity',
    callback: ({ data }) => {
      const owner = hoverOwnerRef.current
      if (
        owner.connection !== engineCommandManager.connection ||
        owner.graph !== kclManager.artifactGraph
      ) {
        hoverRequestTokenRef.current += 1
        hoveredEntityIdRef.current = null
        resolvedEntityIdRef.current = null
        pendingEntityIdRef.current = null
        hoverOwnerRef.current = {
          connection: engineCommandManager.connection,
          graph: kclManager.artifactGraph,
        }
        clearHoverFrame()
        clearHoverRanges()
      }
      const entityId =
        data?.entity_id && typeof data.entity_id === 'string'
          ? data.entity_id
          : null

      if (!entityId) {
        hoverRequestTokenRef.current += 1
        hoveredEntityIdRef.current = null
        resolvedEntityIdRef.current = null
        pendingEntityIdRef.current = null
        clearHoverFrame()
        clearHoverRanges()
        return
      }

      if (hoveredEntityIdRef.current === entityId) {
        if (
          resolvedEntityIdRef.current === entityId ||
          pendingEntityIdRef.current === entityId ||
          hoverFrameRef.current !== null
        ) {
          return
        }
      } else {
        hoverRequestTokenRef.current += 1
        hoveredEntityIdRef.current = entityId
        resolvedEntityIdRef.current = null
        pendingEntityIdRef.current = null
        clearHoverFrame()
      }

      const requestToken = hoverRequestTokenRef.current
      const connection = engineCommandManager.connection
      hoverFrameRef.current = requestAnimationFrame(() => {
        hoverFrameRef.current = null
        if (engineCommandManager.connection !== connection) return
        const graph = kclManager.artifactGraph
        const artifact = graph.get(entityId)
        // Rust creates wall/cap artifacts with the engine face ID, and GD&T
        // annotation artifacts with the annotation's ID. The highlight
        // response already identifies them, so resolving their source ranges
        // needs no second engine round trip. Other topology still needs the
        // query's edge/vertex/import reference information.
        const reference =
          artifact?.type === 'wall' || artifact?.type === 'cap'
            ? ({ type: 'face', face_id: entityId } as const)
            : artifact?.type === 'gdtAnnotation'
              ? ({ type: 'annotation', annotation_id: entityId } as const)
              : undefined
        if (reference) {
          const refs = getCodeRefsFromEntityReference(reference, graph)
          if (refs?.length) {
            kclManager.source.setHighlightRange(refs.map((ref) => ref.range))
            resolvedEntityIdRef.current = entityId
            return
          }
        }
        pendingEntityIdRef.current = entityId
        void queryHoverReference(entityId, requestToken).catch(reportRejection)
      })
    },
  })
  const unSubClick = subscribeToPointQueries({
    event: 'query_entity_type_with_point',
    callback: (engineEvent, click, current) => {
      if (disposed || !acceptsPick()) return
      const selectingSketchPlane = pickingPlane.peek()
      const isSketchSolveMode = sketching.peek()

      if (isSketchSolveMode) {
        return
      }

      // Handle sketch plane selection directly when in 'Sketch no face' state
      if (selectingSketchPlane) {
        ;(async () => {
          if (!engineEvent || !('data' in engineEvent)) return
          const data = engineEvent.data as { reference?: unknown } | undefined
          if (!data?.reference) return

          const entityRef = normalizeEntityReference(data.reference)
          if (!entityRef) return

          const event = await getEventForQueryEntityTypeWithPoint(engineEvent, {
            engineCommandManager,
            kclManager,
            rustContext,
            wasmInstance,
          })
          if (disposed || !pickingPlane.peek()) return
          if (disposed) return
          if (current && !current()) return
          if (event) send(event)

          const topology = engineTopologyFallbackFromReference(data.reference)
          if (
            entityRef.type === 'face' &&
            topology &&
            showSketchOnImportForFace(
              topology.parentId,
              kclManager.artifactGraph,
              kclManager.ast,
              wasmInstance
            )
          ) {
            return
          }

          const planeId =
            entityRef.type === 'plane'
              ? entityRef.plane_id
              : entityRef.type === 'face'
                ? ((engineEvent.data as { entity_id?: string }).entity_id ??
                  entityRef.face_id)
                : undefined
          if (!planeId) return

          selectSketchPlane(planeId, kclManager)
        })().catch(reportRejection)
        return
      }
      // Normal flow for other states
      ;(async () => {
        const event = await getEventForQueryEntityTypeWithPoint(engineEvent, {
          engineCommandManager,
          kclManager,
          rustContext,
          wasmInstance,
        })
        // Check state again, in case it changed before
        // getEventForQueryEntityTypeWithPoint returned.
        if (sketching.peek() || selectingSketchPlane !== pickingPlane.peek()) {
          return
        }
        if (disposed || (current && !current())) return
        if (event)
          send(event.type === 'Set selection' ? { ...event, click } : event)
        if (selectingSketchPlane) {
          const entityId = (
            engineEvent.data as typeof engineEvent.data & {
              entity_id?: string
            }
          ).entity_id
          if (entityId) {
            selectSketchPlane(entityId, kclManager)
          }
        }
      })().catch(reportRejection)
    },
  })
  const stopHover = () => {
    clearHoverFrame()
    hoverRequestTokenRef.current += 1
    hoveredEntityIdRef.current = null
    resolvedEntityIdRef.current = null
    pendingEntityIdRef.current = null
    unSubHover()
    unSubClick()
  }

  const unsubscribe = rustContext.planesCreated.add(() => {
    const vis = visibility.peek()
    for (const key of ['xy', 'xz', 'yz'] as const) {
      const id = rustContext.defaultPlanes?.[key]
      if (id)
        engineCommandManager
          .setPlaneHidden(id, !vis[key])
          .catch(reportRejection)
    }
  })
  return () => {
    disposed = true
    stopHover()
    unsubscribe()
  }
}

export { selectSketchPlane }
