import * as Effect from 'effect/Effect'
import { sketchCapabilities, nativeEdit } from '@src/lib/kcl/sketch/interaction'
import type { ApiObject } from '@rust/kcl-lib/bindings/FrontendApi'
import type {
  SketchTool,
  SketchSelection,
  SketchEdit,
} from '@src/lib/kcl/sketch/workflow'
import { constraintToolMetadata } from '@src/machines/sketchSolve/constraints/constraintMetadata'
import { TOOLBAR_COMMAND_IDS } from '@src/registry/extensions/commands/toolbarCommandIds'
import type { SceneInfra } from '@src/clientSideScene/sceneInfra'
import { SKETCH_SOLVE_GROUP } from '@src/clientSideScene/sceneUtils'
import { jsAppSettings } from '@src/lib/settings/settingsUtils'
import { distance2d } from '@src/lib/utils2d'
import { isPointSegment } from '@src/machines/sketchSolve/constraints/constraintUtils'
import {
  findClosestApiObjects,
  getSketchHoverDistance,
} from '@src/machines/sketchSolve/interaction/interactionHelpers'
import { getCurrentSketchObjectsById } from '@src/machines/sketchSolve/sceneGraphUtils'
import {
  ORIGIN_TARGET,
  type SketchSolveSelectionId,
} from '@src/machines/sketchSolve/sketchSolveSelection'
import {
  type ConstraintToolPreparedApply,
  type ConstraintToolSelectionAction,
  normalizeConstraintToolSelection,
  resolveConstraintToolClickAction,
  resolveConstraintToolSelectionAction,
} from '@src/machines/sketchSolve/tools/constraintToolHelpers'
import {
  type ConstraintToolName,
  constraintToolConfigs,
} from '@src/machines/sketchSolve/tools/constraintToolModel'
import {
  type SelectionBoxVisualState,
  findContainedSegments,
  findIntersectingSegments,
  isIntersectionSelectionMode,
  project3DToScreen,
  removeSelectionBox,
  updateSelectionBox,
} from '@src/machines/sketchSolve/tools/moveTool/areaSelectUtils'
import { Group, Vector2 } from 'three'
import type { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer'

type ClosestSelectionTarget = {
  distance: number
  selectionId: SketchSolveSelectionId
  apiObject: ApiObject | null
}

function getSelectionPriority(selectionTarget: ClosestSelectionTarget) {
  if (isPointSegment(selectionTarget.apiObject)) {
    return 1
  }
  if (selectionTarget.selectionId === ORIGIN_TARGET) {
    return 2
  }

  return 3
}

function getClosestSelectionTarget(
  mousePosition: [number, number],
  objects: ApiObject[],
  sceneInfra: SceneInfra
): ClosestSelectionTarget | null {
  const closestObject = findClosestApiObjects(
    mousePosition,
    objects,
    sceneInfra
  )[0]

  const selectionCandidates: ClosestSelectionTarget[] = []
  if (closestObject) {
    selectionCandidates.push({
      distance: closestObject.distance,
      selectionId: closestObject.apiObject.id,
      apiObject: closestObject.apiObject,
    })
  }

  const sketchSolveGroupObject =
    sceneInfra.scene.getObjectByName(SKETCH_SOLVE_GROUP)
  const sketchSolveGroup =
    sketchSolveGroupObject instanceof Group ? sketchSolveGroupObject : null
  const hoverDistance = getSketchHoverDistance(
    sceneInfra.getClientSceneScaleFactor(sketchSolveGroup)
  )
  const originDistance = distance2d(mousePosition, [0, 0])

  if (originDistance < hoverDistance) {
    selectionCandidates.push({
      distance: originDistance,
      selectionId: ORIGIN_TARGET,
      apiObject: null,
    })
  }

  selectionCandidates.sort((a, b) => {
    const priorityDelta = getSelectionPriority(a) - getSelectionPriority(b)
    if (priorityDelta !== 0) {
      return priorityDelta
    }
    return a.distance - b.distance
  })

  return selectionCandidates[0] ?? null
}

export type SelectionInput =
  | {
      type: 'click selection'
      currentSelectionIds: SketchSolveSelectionId[]
      clickedSelectionId: SketchSolveSelectionId | null
      objects: ApiObject[]
      modifierKeepSelection: boolean
    }
  | {
      type: 'preview area selection'
      currentSelectionIds: SketchSolveSelectionId[]
      candidateSelectionIds: SketchSolveSelectionId[]
      objects: ApiObject[]
    }
  | {
      type: 'commit area selection'
      currentSelectionIds: SketchSolveSelectionId[]
      candidateSelectionIds: SketchSolveSelectionId[]
      objects: ApiObject[]
      modifierKeepSelection: boolean
    }
  | {
      type: 'clear modifier-kept selection'
    }

function createSelectionBoxVisualState(): SelectionBoxVisualState {
  let selectionBoxObject: CSS2DObject | null = null
  let selectionBoxGroup: Group | null = null
  let labelsWrapper: HTMLElement | null = null
  let boxDiv: HTMLElement | null = null
  let verticalLine: HTMLElement | null = null
  let horizontalLine: HTMLElement | null = null

  return {
    getSelectionBoxObject: () => selectionBoxObject,
    setSelectionBoxObject: (value) => {
      selectionBoxObject = value
    },
    getSelectionBoxGroup: () => selectionBoxGroup,
    setSelectionBoxGroup: (value) => {
      selectionBoxGroup = value
    },
    getLabelsWrapper: () => labelsWrapper,
    setLabelsWrapper: (value) => {
      labelsWrapper = value
    },
    getBoxDiv: () => boxDiv,
    setBoxDiv: (value) => {
      boxDiv = value
    },
    getVerticalLine: () => verticalLine,
    setVerticalLine: (value) => {
      verticalLine = value
    },
    getHorizontalLine: () => horizontalLine,
    setHorizontalLine: (value) => {
      horizontalLine = value
    },
  }
}

type Select = (event: SelectionInput) => void
function listen(
  sceneInfra: SceneInfra,
  selection: SketchSelection,
  send: Select,
  signal: AbortSignal
) {
  const selectionBoxState = createSelectionBoxVisualState()
  const getAreaSelectionIds = ({
    startPoint,
    currentPoint,
    isIntersectionBox,
    objects,
    sketchId,
  }: {
    startPoint: [number, number]
    currentPoint: [number, number]
    isIntersectionBox: boolean
    objects: ApiObject[]
    sketchId: number
  }) => {
    const currentSketchObjects = getCurrentSketchObjectsById(objects, sketchId)
    return isIntersectionBox
      ? findIntersectingSegments(currentSketchObjects, startPoint, currentPoint)
      : findContainedSegments(currentSketchObjects, startPoint, currentPoint)
  }

  sceneInfra.setCallbacks({
    onClick: ({ mouseEvent, intersectionPoint }) => {
      if (signal.aborted) return
      if (mouseEvent.which !== 1) {
        return
      }

      const parentData = selection.read()

      const clickedSelectionId =
        intersectionPoint === undefined
          ? null
          : (getClosestSelectionTarget(
              [intersectionPoint.twoD.x, intersectionPoint.twoD.y],
              getCurrentSketchObjectsById(
                parentData.objects,
                parentData.sketchId
              ),
              sceneInfra
            )?.selectionId ?? null)

      send({
        type: 'click selection',
        currentSelectionIds: parentData.selectedIds,
        clickedSelectionId,
        objects: parentData.objects,
        modifierKeepSelection: mouseEvent.metaKey || mouseEvent.ctrlKey,
      })
    },
    onMove: ({ intersectionPoint }) => {
      if (signal.aborted) return
      const parentData = selection.read()

      const hoveredId =
        intersectionPoint === undefined
          ? null
          : (getClosestSelectionTarget(
              [intersectionPoint.twoD.x, intersectionPoint.twoD.y],
              getCurrentSketchObjectsById(
                parentData.objects,
                parentData.sketchId
              ),
              sceneInfra
            )?.selectionId ?? null)

      selection.hover(hoveredId)
    },
    onAreaSelectStart: ({ startPoint, mouseEvent }) => {
      if (signal.aborted) return
      if ((mouseEvent.buttons & 1) === 0) {
        return
      }

      const scaledStartPoint = startPoint.threeD
        .clone()
        .multiplyScalar(sceneInfra.baseUnitMultiplier)
      updateSelectionBox({
        startPoint3D: scaledStartPoint,
        currentPoint3D: scaledStartPoint,
        sceneInfra: sceneInfra,
        selectionBoxState: selectionBoxState,
      })
      selection.update({ duringAreaSelectIds: [] })
    },
    onAreaSelect: ({ startPoint, currentPoint, mouseEvent }) => {
      if (signal.aborted) return
      if ((mouseEvent.buttons & 1) === 0) {
        return
      }

      const scaledStartPoint = startPoint.threeD
        .clone()
        .multiplyScalar(sceneInfra.baseUnitMultiplier)
      const scaledCurrentPoint = currentPoint.threeD
        .clone()
        .multiplyScalar(sceneInfra.baseUnitMultiplier)

      updateSelectionBox({
        startPoint3D: scaledStartPoint,
        currentPoint3D: scaledCurrentPoint,
        sceneInfra: sceneInfra,
        selectionBoxState: selectionBoxState,
      })

      const parentData = selection.read()

      const camera = sceneInfra.camControls.camera
      const renderer = sceneInfra.renderer
      const viewportSize = new Vector2(
        renderer.domElement.clientWidth,
        renderer.domElement.clientHeight
      )
      const startPx = project3DToScreen(scaledStartPoint, camera, viewportSize)
      const currentPx = project3DToScreen(
        scaledCurrentPoint,
        camera,
        viewportSize
      )
      const isIntersectionBox = isIntersectionSelectionMode(startPx, currentPx)

      const candidateSelectionIds = getAreaSelectionIds({
        startPoint: [startPoint.twoD.x, startPoint.twoD.y],
        currentPoint: [currentPoint.twoD.x, currentPoint.twoD.y],
        isIntersectionBox,
        objects: parentData.objects,
        sketchId: parentData.sketchId,
      })

      send({
        type: 'preview area selection',
        currentSelectionIds: parentData.selectedIds,
        candidateSelectionIds,
        objects: parentData.objects,
      })
    },
    onAreaSelectEnd: ({ startPoint, currentPoint, mouseEvent }) => {
      if (signal.aborted) return
      removeSelectionBox(selectionBoxState)

      if (mouseEvent.button !== 0) {
        selection.update({ duringAreaSelectIds: [] })
        return
      }

      const parentData = selection.read()
      if (!parentData) {
        selection.update({ duringAreaSelectIds: [] })
        return
      }

      const scaledStartPoint = startPoint.threeD
        .clone()
        .multiplyScalar(sceneInfra.baseUnitMultiplier)
      const scaledCurrentPoint = currentPoint.threeD
        .clone()
        .multiplyScalar(sceneInfra.baseUnitMultiplier)
      const camera = sceneInfra.camControls.camera
      const renderer = sceneInfra.renderer
      const viewportSize = new Vector2(
        renderer.domElement.clientWidth,
        renderer.domElement.clientHeight
      )
      const startPx = project3DToScreen(scaledStartPoint, camera, viewportSize)
      const currentPx = project3DToScreen(
        scaledCurrentPoint,
        camera,
        viewportSize
      )
      const isIntersectionBox = isIntersectionSelectionMode(startPx, currentPx)
      const candidateSelectionIds = getAreaSelectionIds({
        startPoint: [startPoint.twoD.x, startPoint.twoD.y],
        currentPoint: [currentPoint.twoD.x, currentPoint.twoD.y],
        isIntersectionBox,
        objects: parentData.objects,
        sketchId: parentData.sketchId,
      })

      send({
        type: 'commit area selection',
        currentSelectionIds: parentData.selectedIds,
        candidateSelectionIds,
        objects: parentData.objects,
        modifierKeepSelection: mouseEvent.metaKey || mouseEvent.ctrlKey,
      })
    },
  })

  const removeModifier = addModifierKeepSelectionListener(send)
  return () => {
    removeModifier()
    removeSelectionBox(selectionBoxState)
    sceneInfra.setCallbacks({
      onClick: () => {},
      onMove: () => {},
      onAreaSelectStart: () => {},
      onAreaSelect: () => {},
      onAreaSelectEnd: () => {},
    })
    selection.update({ duringAreaSelectIds: [] })
    selection.hover(null)
  }
}
function getPreviewSelectionIds(
  selectionAction: ConstraintToolSelectionAction
): SketchSolveSelectionId[] {
  if (selectionAction.type === 'apply') {
    return selectionAction.apply.selectionIds
  }

  if (selectionAction.type === 'select') {
    return selectionAction.nextSelectionIds
  }

  return []
}

function getModifierPreservedSelectionIds({
  toolName,
  currentSelectionIds,
  objects,
  modifierKeepSelection,
}: {
  toolName: ConstraintToolName
  currentSelectionIds: SketchSolveSelectionId[]
  objects: ApiObject[]
  modifierKeepSelection: boolean
}) {
  if (!modifierKeepSelection) {
    return []
  }

  const normalizedCurrentSelection = normalizeConstraintToolSelection(
    toolName,
    currentSelectionIds,
    objects
  )

  return normalizedCurrentSelection.status === 'partial'
    ? normalizedCurrentSelection.selectionIds
    : []
}

function addModifierKeepSelectionListener(send: Select) {
  const clearModifierKeptSelection = () => {
    send({ type: 'clear modifier-kept selection' })
  }
  const handleWindowBlur = () => {
    clearModifierKeptSelection()
  }
  const handleWindowKeyUp = (event: KeyboardEvent) => {
    if (!event.metaKey && !event.ctrlKey) {
      clearModifierKeptSelection()
    }
  }

  window.addEventListener('blur', handleWindowBlur)
  window.addEventListener('keyup', handleWindowKeyUp)

  return () => {
    window.removeEventListener('blur', handleWindowBlur)
    window.removeEventListener('keyup', handleWindowKeyUp)
  }
}

/** Each constraint owns its selection loop. A prepared batch produces one checkpoint. */
export function runConstraint(
  toolName: ConstraintToolName,
  listenForSelection = listen
) {
  return Effect.gen(function* () {
    const session = yield* sketchCapabilities(
      'pick',
      'publish',
      'report',
      'rustContext',
      'sketchId',
      'selection',
      'sceneInfra'
    )
    const { selection, rustContext, sketchId } = session
    if (!selection) {
      session.report(new Error('Constraint needs a sketch selection'))
      return
    }
    const select = (selectedIds: SketchSolveSelectionId[]) =>
      selection.update({
        selectedIds,
        duringAreaSelectIds: [],
        replaceExistingSelection: true,
      })
    select(
      normalizeConstraintToolSelection(
        toolName,
        selection.initialSelectionIds,
        selection.initialObjects
      ).selectionIds
    )
    let kept = false
    selectionLoop: while (true) {
      const batch: {
        apply?: ConstraintToolPreparedApply
        keep: SketchSolveSelectionId[]
      } = { keep: [] }
      const input = yield* session.pick({
        kind: 'interaction',
        listen(confirm, active) {
          return listenForSelection(
            session.sceneInfra,
            selection,
            (event) => {
              if (active.aborted) return
              if (event.type === 'clear modifier-kept selection') {
                if (kept) select([])
                kept = false
                return
              }
              const { currentSelectionIds, objects } = event
              const action =
                event.type === 'click selection'
                  ? resolveConstraintToolClickAction(
                      toolName,
                      currentSelectionIds,
                      event.clickedSelectionId,
                      objects
                    )
                  : resolveConstraintToolSelectionAction(
                      toolName,
                      currentSelectionIds,
                      event.candidateSelectionIds,
                      objects
                    )
              if (event.type === 'preview area selection') {
                const duringAreaSelectIds = getPreviewSelectionIds(
                  action
                ).filter(
                  (id): id is number =>
                    typeof id === 'number' && !currentSelectionIds.includes(id)
                )
                selection.update({ duringAreaSelectIds })
                return
              }
              kept = false
              if (action.type !== 'apply') {
                select(action.nextSelectionIds)
                return
              }
              batch.apply = action.apply
              batch.keep = getModifierPreservedSelectionIds({
                toolName,
                currentSelectionIds,
                objects,
                modifierKeepSelection: event.modifierKeepSelection,
              })
              confirm()
            },
            active
          )
        },
      })
      if (input.type !== 'confirmed' || !batch.apply) return
      const { payloads, selectionIds } = batch.apply

      const settings = jsAppSettings(rustContext.settingsActor)
      let result: SketchEdit | undefined
      for (const [index, payload] of payloads.entries()) {
        const applied = yield* Effect.either(
          nativeEdit(() =>
            rustContext.addConstraint(
              0,
              sketchId,
              payload,
              settings,
              index === payloads.length - 1
            )
          )
        )
        if (applied._tag === 'Left') {
          select(selectionIds)
          session.report(applied.left)
          continue selectionLoop
        }
        result = applied.right
      }
      if (!result) {
        session.report(new Error('No constraint payloads'))
        select(selectionIds)
        continue
      }
      kept = batch.keep.length > 0
      select(batch.keep)
      session.publish(result, true)
    }
  })
}

function constraintTool({
  id,
  icon,
  tool,
}: {
  id: string
  icon: SketchTool['command']['icon']
  tool: ConstraintToolName
}): SketchTool {
  const { title, description } = constraintToolMetadata[tool]
  return {
    id: tool,
    command: { id, icon, displayName: title, description },
    pickConstraint: (kind) =>
      constraintToolConfigs[tool].modes.some(
        (mode) => mode.resultingConstraintType === kind
      ),
    run: runConstraint(tool),
  }
}
export const constraintTools = [
  constraintTool({
    id: TOOLBAR_COMMAND_IDS.sketchSolve.coincident,
    icon: 'coincident',
    tool: 'coincidentConstraintTool',
  }),
  constraintTool({
    id: TOOLBAR_COMMAND_IDS.sketchSolve.midpoint,
    icon: 'midpoint',
    tool: 'midpointConstraintTool',
  }),
  constraintTool({
    id: TOOLBAR_COMMAND_IDS.sketchSolve.tangent,
    icon: 'tangent',
    tool: 'tangentConstraintTool',
  }),
  constraintTool({
    id: TOOLBAR_COMMAND_IDS.sketchSolve.parallel,
    icon: 'parallel',
    tool: 'parallelConstraintTool',
  }),
  constraintTool({
    id: TOOLBAR_COMMAND_IDS.sketchSolve.perpendicular,
    icon: 'perpendicular',
    tool: 'perpendicularConstraintTool',
  }),
  constraintTool({
    id: TOOLBAR_COMMAND_IDS.sketchSolve.equal,
    icon: 'equal',
    tool: 'equalLengthConstraintTool',
  }),
  constraintTool({
    id: TOOLBAR_COMMAND_IDS.sketchSolve.symmetric,
    icon: 'symmetric',
    tool: 'symmetricConstraintTool',
  }),
  constraintTool({
    id: TOOLBAR_COMMAND_IDS.sketchSolve.vertical,
    icon: 'vertical',
    tool: 'verticalConstraintTool',
  }),
  constraintTool({
    id: TOOLBAR_COMMAND_IDS.sketchSolve.horizontal,
    icon: 'horizontal',
    tool: 'horizontalConstraintTool',
  }),
  constraintTool({
    id: TOOLBAR_COMMAND_IDS.sketchSolve.fixed,
    icon: 'fix',
    tool: 'fixedConstraintTool',
  }),
]
