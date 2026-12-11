import type { ApiObject, SegmentCtor } from '@rust/kcl-lib/bindings/FrontendApi'
import type { Coords2d } from '@src/lang/util'
import { SKETCH_FILE_VERSION } from '@src/lib/constants'
import { jsAppSettings } from '@src/lib/settings/settingsUtils'
import {
  type ArcSegment,
  type CircleSegment,
  type ControlPointSplineSegment,
  type LineSegment,
  isArcSegment,
  isCircleSegment,
  isControlPointSplineSegment,
  isLineSegment,
  isOwnedLineSegment,
} from '@src/machines/sketchSolve/constraints/constraintUtils'
import { findClosestApiObjects } from '@src/machines/sketchSolve/interaction/interactionHelpers'
import { getCurrentSketchObjectsById } from '@src/machines/sketchSolve/sceneGraphUtils'
import { buildSegmentCtorFromObject } from '@src/machines/sketchSolve/segmentCtor'
import { toastSketchSolveError } from '@src/machines/sketchSolve/sketchSolveErrors'
import type {
  SketchSolveMachineEvent,
  ToolInput,
} from '@src/machines/sketchSolve/sketchSolveImpl'
import { fromPromise, setup } from 'xstate'

type ConstructionTarget =
  | LineSegment
  | ArcSegment
  | CircleSegment
  | ControlPointSplineSegment

function isConstructionTarget(
  object: ApiObject | undefined
): object is ConstructionTarget {
  return (
    (isLineSegment(object) && !isOwnedLineSegment(object)) ||
    isArcSegment(object) ||
    isCircleSegment(object) ||
    isControlPointSplineSegment(object)
  )
}

export function buildConstructionSegmentEdits(
  ids: number[],
  objects: ApiObject[]
): { id: number; ctor: SegmentCtor }[] {
  const edits: { id: number; ctor: SegmentCtor }[] = []
  for (const id of ids) {
    const object = objects[id]
    if (!isConstructionTarget(object)) continue
    const ctor = buildSegmentCtorFromObject(object, objects)
    if (!ctor || ctor.type === 'Point') continue
    edits.push({
      id,
      ctor: { ...ctor, construction: !object.kind.segment.construction },
    })
  }
  return edits
}

type ConstructionEvent = { type: 'unequip' | 'escape' | 'invalidate' }
type ConstructionContext = ToolInput & {
  runtime: {
    objects: ApiObject[]
    active: boolean
    invalidated: boolean
    pending: Promise<void> | null
  }
}
type ConstructionSelf = {
  send: (event: ConstructionEvent) => void
  _parent?: { send: (event: SketchSolveMachineEvent) => void }
}

function sendParent(self: ConstructionSelf, event: SketchSolveMachineEvent) {
  self._parent?.send(event)
}

function getTarget(context: ConstructionContext, point: Coords2d) {
  const objects = getCurrentSketchObjectsById(
    context.runtime.objects,
    context.sketchId
  )
  return (
    findClosestApiObjects(point, objects, context.sceneInfra).find(
      ({ apiObject }) => isConstructionTarget(apiObject)
    )?.apiObject.id ?? null
  )
}

async function toggleConstruction(
  context: ConstructionContext,
  self: ConstructionSelf,
  id: number
) {
  const { runtime } = context
  const edits = buildConstructionSegmentEdits([id], runtime.objects)
  if (edits.length === 0) return
  try {
    const result = await context.rustContext.editSegments(
      SKETCH_FILE_VERSION,
      context.sketchId,
      edits,
      jsAppSettings(context.rustContext.settingsActor),
      true,
      []
    )
    if (runtime.invalidated) return
    runtime.objects = result.sceneGraphDelta.new_graph.objects
    sendParent(self, {
      type: 'update sketch outcome',
      data: {
        origin: 'constructionTool',
        sourceDelta: result.kclSource,
        sceneGraphDelta: result.sceneGraphDelta,
        checkpointId: result.checkpointId ?? null,
      },
    })
    sendParent(self, {
      type: 'update selected ids',
      data: context.keepSelection
        ? { duringAreaSelectIds: [] }
        : { selectedIds: [], duringAreaSelectIds: [] },
    })
  } catch (error) {
    if (!runtime.invalidated) toastSketchSolveError(error)
  }
}

function addListeners({
  context,
  self,
}: {
  context: ConstructionContext
  self: ConstructionSelf
}) {
  const { runtime } = context
  context.sceneInfra.setCallbacks({
    onClick: (args) => {
      if (
        !runtime.active ||
        runtime.pending ||
        !args ||
        args.mouseEvent.which !== 1
      )
        return
      const point = args.intersectionPoint?.twoD
      if (!point) return
      const id = getTarget(context, [point.x, point.y])
      if (id === null) return
      sendParent(self, {
        type: 'update selected ids',
        data: {
          selectedIds: [id],
          duringAreaSelectIds: [],
          replaceExistingSelection: true,
        },
      })
      runtime.pending = toggleConstruction(context, self, id).finally(() => {
        runtime.pending = null
      })
    },
    onMove: (args) => {
      if (!runtime.active || runtime.pending) return
      const point = args?.intersectionPoint?.twoD
      sendParent(self, {
        type: 'update hovered id',
        data: {
          hoveredId: point ? getTarget(context, [point.x, point.y]) : null,
        },
      })
    },
  })
}

function removeListeners({
  context,
  self,
}: {
  context: ConstructionContext
  self: ConstructionSelf
}) {
  context.runtime.active = false
  context.sceneInfra.setCallbacks({ onClick: () => {}, onMove: () => {} })
  sendParent(self, { type: 'update hovered id', data: { hoveredId: null } })
}

function invalidate({
  context,
  self,
}: {
  context: ConstructionContext
  self: ConstructionSelf
}) {
  context.runtime.invalidated = true
  context.runtime.objects = []
  sendParent(self, {
    type: 'update selected ids',
    data: { selectedIds: [], duringAreaSelectIds: [] },
  })
}

export const machine = setup({
  types: {
    context: {} as ConstructionContext,
    input: {} as ToolInput,
    events: {} as ConstructionEvent,
  },
  actions: { addListeners, removeListeners, invalidate },
  actors: {
    finishPending: fromPromise(
      async ({ input }: { input: ConstructionContext }) => {
        await input.runtime.pending
      }
    ),
  },
}).createMachine({
  id: 'Construction tool',
  context: ({ input }) => ({
    ...input,
    runtime: {
      objects: input.initialObjects ?? [],
      active: true,
      invalidated: false,
      pending: null,
    },
  }),
  initial: 'selecting',
  on: {
    unequip: { target: '.finishing' },
    escape: { target: '.finishing' },
    invalidate: { target: '.finishing', actions: 'invalidate' },
  },
  states: {
    selecting: { entry: 'addListeners', exit: 'removeListeners' },
    finishing: {
      on: { unequip: {}, escape: {}, invalidate: { actions: 'invalidate' } },
      invoke: {
        src: 'finishPending',
        input: ({ context }) => context,
        onDone: 'done',
        onError: 'done',
      },
    },
    done: { type: 'final' },
  },
})
