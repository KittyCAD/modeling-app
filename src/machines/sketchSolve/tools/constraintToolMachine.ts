import type {
  ApiObject,
  SceneGraphDelta,
  SourceDelta,
} from '@rust/kcl-lib/bindings/FrontendApi'
import type { SceneInfra } from '@src/clientSideScene/sceneInfra'
import { SKETCH_SOLVE_GROUP } from '@src/clientSideScene/sceneUtils'
import type { KclManager } from '@src/lang/KclManager'
import type RustContext from '@src/lib/rustContext'
import { jsAppSettings } from '@src/lib/settings/settingsUtils'
import { isArray, isRecord } from '@src/lib/utils'
import { distance2d } from '@src/lib/utils2d'
import { isPointSegment } from '@src/machines/sketchSolve/constraints/constraintUtils'
import {
  findClosestApiObjects,
  getSketchHoverDistance,
} from '@src/machines/sketchSolve/interaction/interactionHelpers'
import { getCurrentSketchObjectsById } from '@src/machines/sketchSolve/sceneGraphUtils'
import { toastSketchSolveError } from '@src/machines/sketchSolve/sketchSolveErrors'
import {
  ORIGIN_TARGET,
  type SketchSolveSelectionId,
} from '@src/machines/sketchSolve/sketchSolveSelection'
import {
  type ConstraintToolPreparedApply,
  type ConstraintToolSelectionAction,
  getConstraintToolPreparedApply,
  normalizeConstraintToolSelection,
  resolveConstraintToolClickAction,
  resolveConstraintToolSelectionAction,
} from '@src/machines/sketchSolve/tools/constraintToolHelpers'
import { type ConstraintToolName } from '@src/machines/sketchSolve/tools/constraintToolModel'
import {
  type SelectionBoxVisualState,
  findContainedSegments,
  findIntersectingSegments,
  isIntersectionSelectionMode,
  project3DToScreen,
  removeSelectionBox,
  updateSelectionBox,
} from '@src/machines/sketchSolve/tools/moveTool/areaSelectUtils'
import type { BaseToolEvent } from '@src/machines/sketchSolve/tools/sharedToolTypes'
import { Group, Vector2 } from 'three'
import type { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer'
import {
  type ActorRefFrom,
  assertEvent,
  assign,
  fromPromise,
  setup,
} from 'xstate'

type ConstraintToolContext = {
  sceneInfra: SceneInfra
  rustContext: RustContext
  kclManager: KclManager
  sketchId: number
  toolName: ConstraintToolName
  initialSelectionIds: SketchSolveSelectionId[]
  initialObjects: ApiObject[]
  selectionBoxState: SelectionBoxVisualState
  hasInitializedSelectionFromInput: boolean
  modifierKeptSelectionIds: SketchSolveSelectionId[]
  modifierKeepSelectionActive: boolean
  patternCount: string
  shiftHeld: boolean
  removeModifierKeepSelectionListener?: () => void
  pendingApply?: ConstraintToolPreparedApply
}

type ConstraintToolInput = {
  sceneInfra: SceneInfra
  rustContext: RustContext
  kclManager: KclManager
  sketchId: number
  initialSelectionIds: SketchSolveSelectionId[]
  initialObjects: ApiObject[]
  toolVariant?: string
}

type ConstraintToolApplyResult = {
  kclSource: SourceDelta
  sceneGraphDelta: SceneGraphDelta
  checkpointId?: number | null
}

type ParentSketchSolveEvent =
  | {
      type: 'update selected ids'
      data: {
        selectedIds?: SketchSolveSelectionId[]
        duringAreaSelectIds?: number[]
        replaceExistingSelection?: true
      }
    }
  | {
      type: 'update hovered id'
      data: {
        hoveredId: SketchSolveSelectionId | null
      }
    }
  | {
      type: 'update sketch outcome'
      data: {
        sourceDelta: SourceDelta
        sceneGraphDelta: SceneGraphDelta
        checkpointId: number | null
      }
    }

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

function isSourceSelectionTool(toolName: ConstraintToolName) {
  return toolName === 'patternTool' || toolName === 'mirrorConstraintTool'
}

type ConstraintToolEvent =
  | BaseToolEvent
  | { type: 'set pattern count'; value: string }
  | { type: 'set shift held'; held: boolean }
  | {
      type: 'normalize selection'
      selectionIds: SketchSolveSelectionId[]
      objects: ApiObject[]
    }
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

type ParentSketchSnapshot = {
  context: {
    selectedIds: SketchSolveSelectionId[]
    sketchId: number
    sketchExecOutcome: {
      sceneGraphDelta: SceneGraphDelta
    }
  }
}

function isParentSketchSnapshot(value: unknown): value is ParentSketchSnapshot {
  if (!isRecord(value)) {
    return false
  }

  const { context } = value
  if (!isRecord(context)) {
    return false
  }

  return (
    isArray(context.selectedIds) &&
    typeof context.sketchId === 'number' &&
    isRecord(context.sketchExecOutcome) &&
    isRecord(context.sketchExecOutcome.sceneGraphDelta)
  )
}

function getParentSketchData(self: {
  _parent?: {
    send?: (event: ParentSketchSolveEvent) => void
    getSnapshot?: () => unknown
  }
}): {
  selectedIds: SketchSolveSelectionId[]
  sketchId: number
  objects: ApiObject[]
} | null {
  const snapshot = self._parent?.getSnapshot?.()
  if (!isParentSketchSnapshot(snapshot)) {
    return null
  }

  const objects =
    snapshot.context.sketchExecOutcome.sceneGraphDelta.new_graph.objects
  if (!isArray(objects)) {
    return null
  }

  return {
    selectedIds: snapshot.context.selectedIds,
    sketchId: snapshot.context.sketchId,
    objects,
  }
}

function sendSelectionToParent(
  self: {
    _parent?: {
      send?: (event: ParentSketchSolveEvent) => void
    }
  },
  selectedIds: SketchSolveSelectionId[]
) {
  self._parent?.send?.({
    type: 'update selected ids',
    data: {
      selectedIds,
      duringAreaSelectIds: [],
      replaceExistingSelection: true,
    },
  })
}

function sendDuringAreaSelectionToParent(
  self: {
    _parent?: {
      send?: (event: ParentSketchSolveEvent) => void
    }
  },
  duringAreaSelectIds: number[]
) {
  self._parent?.send?.({
    type: 'update selected ids',
    data: {
      duringAreaSelectIds,
    },
  })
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

function addConstraintToolListener({
  context,
  self,
}: {
  context: ConstraintToolContext
  self: {
    send: (event: ConstraintToolEvent) => void
    _parent?: {
      send?: (event: ParentSketchSolveEvent) => void
      getSnapshot?: () => unknown
    }
  }
}) {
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

  context.sceneInfra.setCallbacks({
    onClick: ({ mouseEvent, intersectionPoint }) => {
      if (mouseEvent.which !== 1) {
        return
      }

      const parentData = getParentSketchData(self)
      if (!parentData) {
        return
      }

      const clickedSelectionId =
        intersectionPoint === undefined
          ? null
          : (getClosestSelectionTarget(
              [intersectionPoint.twoD.x, intersectionPoint.twoD.y],
              getCurrentSketchObjectsById(
                parentData.objects,
                parentData.sketchId
              ),
              context.sceneInfra
            )?.selectionId ?? null)

      self.send({
        type: 'set shift held',
        held: mouseEvent.shiftKey,
      })
      self.send({
        type: 'click selection',
        currentSelectionIds: parentData.selectedIds,
        clickedSelectionId,
        objects: parentData.objects,
        modifierKeepSelection:
          mouseEvent.metaKey ||
          mouseEvent.ctrlKey ||
          (isSourceSelectionTool(context.toolName) && mouseEvent.shiftKey),
      })
    },
    onMove: ({ intersectionPoint }) => {
      const parentData = getParentSketchData(self)
      if (!parentData) {
        return
      }

      const hoveredId =
        intersectionPoint === undefined
          ? null
          : (getClosestSelectionTarget(
              [intersectionPoint.twoD.x, intersectionPoint.twoD.y],
              getCurrentSketchObjectsById(
                parentData.objects,
                parentData.sketchId
              ),
              context.sceneInfra
            )?.selectionId ?? null)

      self._parent?.send?.({
        type: 'update hovered id',
        data: {
          hoveredId,
        },
      })
    },
    onAreaSelectStart: ({ startPoint, mouseEvent }) => {
      if ((mouseEvent.buttons & 1) === 0) {
        return
      }

      const scaledStartPoint = startPoint.threeD
        .clone()
        .multiplyScalar(context.sceneInfra.baseUnitMultiplier)
      updateSelectionBox({
        startPoint3D: scaledStartPoint,
        currentPoint3D: scaledStartPoint,
        sceneInfra: context.sceneInfra,
        selectionBoxState: context.selectionBoxState,
      })
      sendDuringAreaSelectionToParent(self, [])
    },
    onAreaSelect: ({ startPoint, currentPoint, mouseEvent }) => {
      if ((mouseEvent.buttons & 1) === 0) {
        return
      }

      const scaledStartPoint = startPoint.threeD
        .clone()
        .multiplyScalar(context.sceneInfra.baseUnitMultiplier)
      const scaledCurrentPoint = currentPoint.threeD
        .clone()
        .multiplyScalar(context.sceneInfra.baseUnitMultiplier)

      updateSelectionBox({
        startPoint3D: scaledStartPoint,
        currentPoint3D: scaledCurrentPoint,
        sceneInfra: context.sceneInfra,
        selectionBoxState: context.selectionBoxState,
      })

      const parentData = getParentSketchData(self)
      if (!parentData) {
        return
      }

      const camera = context.sceneInfra.camControls.camera
      const renderer = context.sceneInfra.renderer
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

      self.send({
        type: 'preview area selection',
        currentSelectionIds: parentData.selectedIds,
        candidateSelectionIds,
        objects: parentData.objects,
      })
    },
    onAreaSelectEnd: ({ startPoint, currentPoint, mouseEvent }) => {
      removeSelectionBox(context.selectionBoxState)

      if (mouseEvent.button !== 0) {
        sendDuringAreaSelectionToParent(self, [])
        return
      }

      const parentData = getParentSketchData(self)
      if (!parentData) {
        sendDuringAreaSelectionToParent(self, [])
        return
      }

      const scaledStartPoint = startPoint.threeD
        .clone()
        .multiplyScalar(context.sceneInfra.baseUnitMultiplier)
      const scaledCurrentPoint = currentPoint.threeD
        .clone()
        .multiplyScalar(context.sceneInfra.baseUnitMultiplier)
      const camera = context.sceneInfra.camControls.camera
      const renderer = context.sceneInfra.renderer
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

      self.send({
        type: 'commit area selection',
        currentSelectionIds: parentData.selectedIds,
        candidateSelectionIds,
        objects: parentData.objects,
        modifierKeepSelection:
          mouseEvent.metaKey ||
          mouseEvent.ctrlKey ||
          (isSourceSelectionTool(context.toolName) && mouseEvent.shiftKey),
      })
    },
  })
}

function removeConstraintToolListener({
  context,
  self,
}: {
  context: ConstraintToolContext
  self: {
    _parent?: {
      send?: (event: ParentSketchSolveEvent) => void
    }
  }
}) {
  removeSelectionBox(context.selectionBoxState)
  sendDuringAreaSelectionToParent(self, [])

  self._parent?.send?.({
    type: 'update hovered id',
    data: {
      hoveredId: null,
    },
  })
}

function getNormalizedSelection(
  toolName: ConstraintToolName,
  selectionIds: SketchSolveSelectionId[],
  objects: ApiObject[]
) {
  return normalizeConstraintToolSelection(toolName, selectionIds, objects)
}

function getPreparedApplyFromClick({
  toolName,
  currentSelectionIds,
  clickedSelectionId,
  objects,
  modifierKeepSelection,
  patternCount,
  shiftHeld,
}: {
  toolName: ConstraintToolName
  currentSelectionIds: SketchSolveSelectionId[]
  clickedSelectionId: SketchSolveSelectionId | null
  objects: ApiObject[]
  modifierKeepSelection: boolean
  patternCount: string
  shiftHeld: boolean
}) {
  return resolveConstraintToolClickAction(
    toolName,
    currentSelectionIds,
    clickedSelectionId,
    objects,
    modifierKeepSelection || (isSourceSelectionTool(toolName) && shiftHeld),
    Number(patternCount)
  )
}

function getSelectionActionFromCandidates({
  toolName,
  currentSelectionIds,
  candidateSelectionIds,
  objects,
}: {
  toolName: ConstraintToolName
  currentSelectionIds: SketchSolveSelectionId[]
  candidateSelectionIds: SketchSolveSelectionId[]
  objects: ApiObject[]
}) {
  return resolveConstraintToolSelectionAction(
    toolName,
    currentSelectionIds,
    candidateSelectionIds,
    objects
  )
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

  const normalizedCurrentSelection = getNormalizedSelection(
    toolName,
    currentSelectionIds,
    objects
  )

  return normalizedCurrentSelection.status === 'partial'
    ? normalizedCurrentSelection.selectionIds
    : []
}

function addModifierKeepSelectionListener({
  self,
}: {
  self: {
    send: (event: ConstraintToolEvent) => void
    getSnapshot: () => { status: string }
  }
}) {
  const send = (event: ConstraintToolEvent) => {
    if (self.getSnapshot().status !== 'active') {
      removeListeners()
      return
    }
    self.send(event)
  }
  const clearModifierKeptSelection = () => {
    send({ type: 'clear modifier-kept selection' })
  }
  const handleWindowBlur = () => {
    send({ type: 'set shift held', held: false })
    clearModifierKeptSelection()
  }
  const updateShift = (event: KeyboardEvent) =>
    send({ type: 'set shift held', held: event.shiftKey })
  const handleVisibilityChange = () => {
    if (document.hidden) handleWindowBlur()
  }
  const handleWindowKeyUp = (event: KeyboardEvent) => {
    updateShift(event)
    if (!event.metaKey && !event.ctrlKey) {
      clearModifierKeptSelection()
    }
  }

  window.addEventListener('blur', handleWindowBlur)
  window.addEventListener('keydown', updateShift)
  window.addEventListener('keyup', handleWindowKeyUp)
  document.addEventListener('visibilitychange', handleVisibilityChange)

  function removeListeners() {
    window.removeEventListener('blur', handleWindowBlur)
    window.removeEventListener('keydown', updateShift)
    window.removeEventListener('keyup', handleWindowKeyUp)
    document.removeEventListener('visibilitychange', handleVisibilityChange)
  }
  return removeListeners
}

function initializeSelectionFromInput({
  context,
  self,
}: {
  context: ConstraintToolContext
  self: {
    _parent?: {
      send?: (event: ParentSketchSolveEvent) => void
    }
  }
}) {
  if (context.hasInitializedSelectionFromInput) {
    return
  }

  const normalized = getNormalizedSelection(
    context.toolName,
    context.initialSelectionIds,
    context.initialObjects
  )
  sendSelectionToParent(self, normalized.selectionIds)
}

export function createConstraintToolMachine({
  toolName,
  toolId,
}: {
  toolName: ConstraintToolName
  toolId: string
}) {
  return setup({
    types: {
      context: {} as ConstraintToolContext,
      events: {} as ConstraintToolEvent,
      input: {} as ConstraintToolInput,
    },
    guards: {
      'normalized selection can apply': ({ event, context }) => {
        assertEvent(event, 'normalize selection')
        const normalized = getNormalizedSelection(
          context.toolName,
          event.selectionIds,
          event.objects
        )
        return (
          getConstraintToolPreparedApply(
            context.toolName,
            normalized.selectionIds,
            event.objects
          ) !== null
        )
      },
      'clicked selection can apply': ({ event, context }) => {
        assertEvent(event, 'click selection')
        return (
          getPreparedApplyFromClick({
            toolName: context.toolName,
            currentSelectionIds: event.currentSelectionIds,
            clickedSelectionId: event.clickedSelectionId,
            modifierKeepSelection: event.modifierKeepSelection,
            patternCount: context.patternCount,
            shiftHeld: context.shiftHeld,
            objects: event.objects,
          }).type === 'apply'
        )
      },
    },
    actions: {
      'add constraint tool listener': addConstraintToolListener,
      'initialize selection from input': initializeSelectionFromInput,
      'mark selection input initialized': assign({
        hasInitializedSelectionFromInput: true,
      }),
      'remove constraint tool listener': removeConstraintToolListener,
      'register modifier keep selection listener': assign(({ self }) => ({
        removeModifierKeepSelectionListener: addModifierKeepSelectionListener({
          self,
        }),
      })),
      'remove modifier keep selection listener': assign(({ context }) => {
        context.removeModifierKeepSelectionListener?.()
        return {
          removeModifierKeepSelectionListener: undefined,
        }
      }),
      'clear modifier kept selection state': assign({
        modifierKeptSelectionIds: [],
        modifierKeepSelectionActive: false,
      }),
      'normalize selection in parent': ({ event, context, self }) => {
        assertEvent(event, 'normalize selection')
        const normalized = getNormalizedSelection(
          context.toolName,
          event.selectionIds,
          event.objects
        )
        sendSelectionToParent(self, normalized.selectionIds)
      },
      'resolve click selection in parent': ({ event, context, self }) => {
        assertEvent(event, 'click selection')
        const clickAction = getPreparedApplyFromClick({
          toolName: context.toolName,
          currentSelectionIds: event.currentSelectionIds,
          clickedSelectionId: event.clickedSelectionId,
          modifierKeepSelection: event.modifierKeepSelection,
          patternCount: context.patternCount,
          shiftHeld: context.shiftHeld,
          objects: event.objects,
        })

        if (clickAction.type === 'clear') {
          sendSelectionToParent(self, [])
          return
        }

        if (clickAction.type === 'select') {
          sendSelectionToParent(self, clickAction.nextSelectionIds)
        }
      },
      'store pending apply from normalized selection': assign(
        ({ event, context }) => {
          assertEvent(event, 'normalize selection')
          const normalized = getNormalizedSelection(
            context.toolName,
            event.selectionIds,
            event.objects
          )
          return {
            pendingApply:
              getConstraintToolPreparedApply(
                context.toolName,
                normalized.selectionIds,
                event.objects
              ) ?? undefined,
          }
        }
      ),
      'store pending apply from clicked selection': assign(
        ({ event, context }) => {
          assertEvent(event, 'click selection')
          const clickAction = getPreparedApplyFromClick({
            toolName: context.toolName,
            currentSelectionIds: event.currentSelectionIds,
            clickedSelectionId: event.clickedSelectionId,
            modifierKeepSelection: event.modifierKeepSelection,
            patternCount: context.patternCount,
            shiftHeld: context.shiftHeld,
            objects: event.objects,
          })

          return {
            pendingApply:
              clickAction.type === 'apply' ? clickAction.apply : undefined,
            modifierKeptSelectionIds: getModifierPreservedSelectionIds({
              toolName: context.toolName,
              currentSelectionIds: event.currentSelectionIds,
              objects: event.objects,
              modifierKeepSelection: event.modifierKeepSelection,
            }),
            modifierKeepSelectionActive: false,
          }
        }
      ),
      'preview area selection in parent': ({ event, context, self }) => {
        assertEvent(event, 'preview area selection')
        const selectionAction = getSelectionActionFromCandidates({
          toolName: context.toolName,
          currentSelectionIds: event.currentSelectionIds,
          candidateSelectionIds: event.candidateSelectionIds,
          objects: event.objects,
        })
        const previewSelectionIds = getPreviewSelectionIds(selectionAction)
        const previewIds = previewSelectionIds
          .filter(
            (selectionId): selectionId is number =>
              typeof selectionId === 'number'
          )
          .filter(
            (selectionId) => !event.currentSelectionIds.includes(selectionId)
          )

        sendDuringAreaSelectionToParent(self, previewIds)
      },
      'resolve committed area selection in parent': ({
        event,
        context,
        self,
      }) => {
        assertEvent(event, 'commit area selection')
        const selectionAction = getSelectionActionFromCandidates({
          toolName: context.toolName,
          currentSelectionIds: event.currentSelectionIds,
          candidateSelectionIds: event.candidateSelectionIds,
          objects: event.objects,
        })

        sendDuringAreaSelectionToParent(self, [])

        if (selectionAction.type === 'clear') {
          sendSelectionToParent(self, [])
          return
        }

        if (selectionAction.type === 'select') {
          sendSelectionToParent(self, selectionAction.nextSelectionIds)
        }
      },
      'store pending apply from committed area selection': assign(
        ({ event, context }) => {
          assertEvent(event, 'commit area selection')
          const selectionAction = getSelectionActionFromCandidates({
            toolName: context.toolName,
            currentSelectionIds: event.currentSelectionIds,
            candidateSelectionIds: event.candidateSelectionIds,
            objects: event.objects,
          })

          return {
            pendingApply:
              selectionAction.type === 'apply'
                ? selectionAction.apply
                : undefined,
            modifierKeptSelectionIds: getModifierPreservedSelectionIds({
              toolName: context.toolName,
              currentSelectionIds: event.currentSelectionIds,
              objects: event.objects,
              modifierKeepSelection: event.modifierKeepSelection,
            }),
            modifierKeepSelectionActive: false,
          }
        }
      ),
      'clear pending apply': assign({
        pendingApply: undefined,
      }),
      'activate modifier kept selection': assign(({ context }) => ({
        modifierKeepSelectionActive:
          context.modifierKeptSelectionIds.length > 0,
      })),
      'clear modifier kept selection in parent': ({ context, self }) => {
        if (!context.modifierKeepSelectionActive) {
          return
        }

        sendSelectionToParent(self, [])
      },
      'restore attempted selection in parent': ({ context, self }) => {
        sendSelectionToParent(
          self,
          context.pendingApply?.pattern?.segments ??
            context.pendingApply?.selectionIds ??
            []
        )
      },
      'toast sketch solve error': ({ event }) => {
        toastSketchSolveError(event)
      },
    },
    actors: {
      applyConstraint: fromPromise(
        async ({
          input,
        }: {
          input: {
            pendingApply: ConstraintToolPreparedApply
            rustContext: RustContext
            sketchId: number
          }
        }) => {
          const settings = jsAppSettings(input.rustContext.settingsActor)
          if (input.pendingApply.pattern) {
            return input.rustContext.patternSegments(
              0,
              input.sketchId,
              input.pendingApply.pattern.segments,
              input.pendingApply.pattern.guide,
              input.pendingApply.pattern.count,
              settings,
              true
            )
          }
          if (input.pendingApply.mirror) {
            return input.rustContext.mirrorSegments(
              0,
              input.sketchId,
              input.pendingApply.mirror.segments,
              input.pendingApply.mirror.axis,
              settings,
              true
            )
          }
          let latestResult: ConstraintToolApplyResult | undefined

          for (const [
            index,
            payload,
          ] of input.pendingApply.payloads.entries()) {
            latestResult = await input.rustContext.addConstraint(
              0,
              input.sketchId,
              payload,
              settings,
              index === input.pendingApply.payloads.length - 1
            )
          }

          if (!latestResult) {
            return Promise.reject(
              new Error('No constraint payloads were prepared for apply')
            )
          }

          return latestResult
        }
      ),
    },
  }).createMachine({
    context: ({ input }): ConstraintToolContext => ({
      sceneInfra: input.sceneInfra,
      rustContext: input.rustContext,
      kclManager: input.kclManager,
      sketchId: input.sketchId,
      toolName,
      initialSelectionIds: input.initialSelectionIds,
      initialObjects: input.initialObjects,
      selectionBoxState: createSelectionBoxVisualState(),
      hasInitializedSelectionFromInput: false,
      modifierKeptSelectionIds: [],
      modifierKeepSelectionActive: false,
      patternCount: '3',
      shiftHeld: Boolean(input.kclManager.isShiftDown),
    }),
    id: toolId,
    initial: 'active',
    on: {
      'set shift held': {
        actions: assign(({ event }) => ({ shiftHeld: event.held })),
      },
      unequip: {
        target: `#${toolId}.unequipping`,
      },
      escape: {
        target: `#${toolId}.unequipping`,
      },
    },
    states: {
      active: {
        entry: [
          'add constraint tool listener',
          'register modifier keep selection listener',
          'initialize selection from input',
          'mark selection input initialized',
        ],
        exit: [
          'remove constraint tool listener',
          'remove modifier keep selection listener',
        ],
        on: {
          'set pattern count': {
            actions: assign(({ event }) => ({ patternCount: event.value })),
          },
          'normalize selection': [
            {
              guard: 'normalized selection can apply',
              target: 'applying',
              actions: 'store pending apply from normalized selection',
            },
            {
              actions: [
                'normalize selection in parent',
                'clear modifier kept selection state',
              ],
            },
          ],
          'click selection': [
            {
              guard: 'clicked selection can apply',
              target: 'applying',
              actions: 'store pending apply from clicked selection',
            },
            {
              actions: [
                'resolve click selection in parent',
                'clear modifier kept selection state',
              ],
            },
          ],
          'preview area selection': {
            actions: 'preview area selection in parent',
          },
          'commit area selection': [
            {
              guard: ({ event, context }) => {
                assertEvent(event, 'commit area selection')
                return (
                  getSelectionActionFromCandidates({
                    toolName: context.toolName,
                    currentSelectionIds: event.currentSelectionIds,
                    candidateSelectionIds: event.candidateSelectionIds,
                    objects: event.objects,
                  }).type === 'apply'
                )
              },
              target: 'applying',
              actions: 'store pending apply from committed area selection',
            },
            {
              actions: [
                'resolve committed area selection in parent',
                'clear modifier kept selection state',
              ],
            },
          ],
          'clear modifier-kept selection': {
            actions: [
              'clear modifier kept selection in parent',
              'clear modifier kept selection state',
            ],
          },
        },
      },
      applying: {
        invoke: {
          src: 'applyConstraint',
          input: ({ context }) => ({
            pendingApply: context.pendingApply!,
            rustContext: context.rustContext,
            sketchId: context.sketchId,
          }),
          onDone: {
            target: 'active',
            actions: [
              ({ context, self }) => {
                if (context.modifierKeptSelectionIds.length > 0) {
                  sendSelectionToParent(self, context.modifierKeptSelectionIds)
                  return
                }

                sendSelectionToParent(self, [])
              },
              'activate modifier kept selection',
              ({ event, self }) => {
                self._parent?.send?.({
                  type: 'update sketch outcome',
                  data: {
                    sourceDelta: event.output.kclSource,
                    sceneGraphDelta: event.output.sceneGraphDelta,
                    checkpointId: event.output.checkpointId ?? null,
                  },
                })
              },
              'clear pending apply',
            ],
          },
          onError: {
            target: 'active',
            actions: [
              'restore attempted selection in parent',
              'clear pending apply',
              'clear modifier kept selection state',
              'toast sketch solve error',
            ],
          },
        },
      },
      unequipping: {
        type: 'final',
        entry: [
          'remove constraint tool listener',
          'clear modifier kept selection state',
        ],
      },
    },
  })
}

export const coincidentConstraintTool = createConstraintToolMachine({
  toolName: 'coincidentConstraintTool',
  toolId: 'Coincident constraint tool',
})

export const midpointConstraintTool = createConstraintToolMachine({
  toolName: 'midpointConstraintTool',
  toolId: 'Midpoint constraint tool',
})

export const tangentConstraintTool = createConstraintToolMachine({
  toolName: 'tangentConstraintTool',
  toolId: 'Tangent constraint tool',
})

export const symmetricConstraintTool = createConstraintToolMachine({
  toolName: 'symmetricConstraintTool',
  toolId: 'Symmetric constraint tool',
})

export const mirrorConstraintTool = createConstraintToolMachine({
  toolName: 'mirrorConstraintTool',
  toolId: 'Mirror constraint tool',
})

export const patternTool = createConstraintToolMachine({
  toolName: 'patternTool',
  toolId: 'Pattern tool',
})

export type ConstraintToolActor = ActorRefFrom<typeof patternTool>

export const parallelConstraintTool = createConstraintToolMachine({
  toolName: 'parallelConstraintTool',
  toolId: 'Parallel constraint tool',
})

export const equalLengthConstraintTool = createConstraintToolMachine({
  toolName: 'equalLengthConstraintTool',
  toolId: 'Equal length constraint tool',
})

export const horizontalConstraintTool = createConstraintToolMachine({
  toolName: 'horizontalConstraintTool',
  toolId: 'Horizontal constraint tool',
})

export const verticalConstraintTool = createConstraintToolMachine({
  toolName: 'verticalConstraintTool',
  toolId: 'Vertical constraint tool',
})

export const perpendicularConstraintTool = createConstraintToolMachine({
  toolName: 'perpendicularConstraintTool',
  toolId: 'Perpendicular constraint tool',
})

export const fixedConstraintTool = createConstraintToolMachine({
  toolName: 'fixedConstraintTool',
  toolId: 'Fixed constraint tool',
})

export const constraintToolMachines = Object.freeze({
  coincidentConstraintTool,
  midpointConstraintTool,
  tangentConstraintTool,
  symmetricConstraintTool,
  mirrorConstraintTool,
  patternTool,
  parallelConstraintTool,
  equalLengthConstraintTool,
  horizontalConstraintTool,
  verticalConstraintTool,
  perpendicularConstraintTool,
  fixedConstraintTool,
})
