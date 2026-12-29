import type { SketchCatalog } from '@src/lib/kcl/sketch/workflow'
import type { SceneGraphDelta } from '@rust/kcl-lib/bindings/FrontendApi'
import { toggleSketchExtension } from '@src/editor/plugins/sketch'
import type { KclManager } from '@src/lang/KclManager'
import type {
  DefaultPlane,
  ExtrudeFacePlane,
  OffsetPlane,
} from '@src/machines/modelingSharedTypes'
import { findClosestApiObjects } from '@src/machines/sketchSolve/interaction/interactionHelpers'
import { getCurrentSketchObjectsById } from '@src/machines/sketchSolve/sceneGraphUtils'
import { toastSketchSolveError } from '@src/machines/sketchSolve/sketchSolveErrors'
import {
  CHILD_TOOL_DONE_EVENT,
  cleanupSketchSolveGroup,
  clearDraftEntities,
  clearHoverCallbacks,
  clearHoveredCodeHighlight,
  deleteDraftEntities,
  type SketchDispatch,
  initializeInitialSceneGraph,
  initializeIntersectionPlane,
  refreshSelectionStyling,
  refreshSketchSolveScale,
  type SketchSolveContext,
  type SketchSolveMachineEvent,
  sendToActorIfActive,
  setDraftEntities,
  type EquipTool,
  tearDownSketchSolve,
  updateHoveredId,
  updateSelectedCodeHighlight,
  updateSelectedIds,
  updateSelectedIdsFromCodeSelection,
  updateSketchOutcome,
} from '@src/machines/sketchSolve/sketchSolveImpl'
import { getConstraintToolPreparedApply } from '@src/machines/sketchSolve/tools/constraintToolHelpers'
import {
  type ConstraintToolName,
  constraintToolNames,
} from '@src/machines/sketchSolve/tools/constraintToolModel'
import { buildDraftLineConstraintPlan } from '@src/machines/sketchSolve/tools/draftLineConstraint'
import { setUpOnDragAndSelectionClickCallbacks } from '@src/machines/sketchSolve/tools/moveTool/moveTool'
import { resolveSketchTool } from '@src/lib/kcl/registry/sketchTools'
import { resolveToolPickerSelection } from '@src/machines/sketchSolve/tools/toolPicker'
import { sketchWorkflow } from '@src/lib/kcl/machine/sketchWorkflow'
import {
  applyConstraint,
  applyDimension,
  toggleConstruction,
  deleteSelected,
} from '@src/lib/kcl/sketch/selectionCommands'

const constraintToolNameSet = new Set<string>(constraintToolNames)

export type SketchSolveInput = {
  notify?: (
    event:
      | { type: 'sketch solve tool changed'; data: { tool: EquipTool | null } }
      | {
          type: 'show non-visual constraints changed'
          data: { value: boolean }
        }
  ) => void
  sketchTools?: SketchCatalog
  kclManager: KclManager
  initialSketchSolvePlane?: DefaultPlane | OffsetPlane | ExtrudeFacePlane | null
  sketchId: number
  initialSceneGraphDelta: SceneGraphDelta
}

function getPreparedApplyForConstraintTool(
  context: SketchSolveContext,
  toolName: ConstraintToolName
) {
  const objects =
    context.sketchExecOutcome?.sceneGraphDelta.new_graph.objects || []

  return getConstraintToolPreparedApply(toolName, context.selectedIds, objects)
}

function isConstraintToolName(
  toolName: string
): toolName is ConstraintToolName {
  return constraintToolNameSet.has(toolName)
}

function getToolPickerSelection(context: SketchSolveContext) {
  const planeIntersectPoint = context.sceneInfra.getPlaneIntersectPoint()
  if (!planeIntersectPoint?.twoD) {
    return null
  }

  const objects = getCurrentSketchObjectsById(
    context.sketchExecOutcome?.sceneGraphDelta.new_graph.objects ?? [],
    context.sketchId
  )
  const candidates = findClosestApiObjects(
    [planeIntersectPoint.twoD.x, planeIntersectPoint.twoD.y],
    objects,
    context.sceneInfra
  ).map(({ apiObject }) => apiObject)
  const excludedIds = new Set([
    ...(context.draftEntities?.segmentIds ?? []),
    ...(context.draftEntities?.constraintIds ?? []),
  ])

  return resolveToolPickerSelection(
    candidates,
    excludedIds,
    context.sketchTools?.peek()
  )
}

function initialContext(input: SketchSolveInput): SketchSolveContext {
  return {
    sketchSolveToolName: null,
    keepSelectionAfterToolCompletion: false,
    selectedIds: [],
    selectionCoordinates: {},
    duringAreaSelectIds: [],
    hoveredId: null,
    constraintHoverPopups: [],
    sketchTools: input.sketchTools,
    initialPlane: input?.initialSketchSolvePlane ?? undefined,
    sketchExecOutcome: {
      sourceDelta: {
        text: input.kclManager.code,
      },
      sceneGraphDelta: input.initialSceneGraphDelta,
    },
    sketchId: input?.sketchId || 0,
    sceneInfra: input.kclManager.sceneInfra,
    sceneEntitiesManager: input.kclManager.sceneEntitiesManager,
    rustContext: input.kclManager.rustContext,
    kclManager: input.kclManager,
    showNonVisualConstraints: false,
  }
}

/** The sketch owns one scene and at most one equipped Effect workflow. */
type Phase =
  | 'move and select'
  | 'using tool'
  | 'switching tool'
  | 'unequipping tool'
  | 'exiting with cleanup'
  | 'exiting'
export interface SketchSnapshot {
  context: SketchSolveContext
  notify: SketchSolveInput['notify']
  status: 'active' | 'done' | 'stopped'
  output: undefined
  error: undefined
  value: Phase
  matches(value: Phase): boolean
}
export function initialSketch(input: SketchSolveInput): SketchSnapshot {
  return {
    context: initialContext(input),
    notify: input.notify,
    status: 'active',
    value: 'move and select',
    output: undefined,
    error: undefined,
    matches(value) {
      return this.value === value
    },
  }
}

export function openSketch({ context }: SketchSnapshot, self: SketchDispatch) {
  context.sceneInfra.setOnBeforeRender(() =>
    refreshSketchSolveScale(self.getSnapshot().context)
  )
  initializeIntersectionPlane({ context, self })
  Object.assign(context, initializeInitialSceneGraph({ context, self }))
  setUpOnDragAndSelectionClickCallbacks({ context, self })
  toggleSketchExtension(context.kclManager.editorView, true, (ranges) => {
    sendToActorIfActive(self, {
      type: 'update selected ids from code selection',
      data: { ranges },
    })
  })
}

function finishSketch(
  state: SketchSnapshot,
  self: SketchDispatch,
  status: 'done' | 'stopped'
): SketchSnapshot {
  const { context } = state
  void context.childTool?.dispose()
  clearHoverCallbacks({ context, self })
  clearHoveredCodeHighlight({ context, self })
  context.sceneEntitiesManager.removeSketchGrid()
  cleanupSketchSolveGroup(context.sceneInfra)
  toggleSketchExtension(context.kclManager.editorView, false)
  return {
    ...state,
    status,
    value: 'exiting',
    context: {
      ...context,
      childTool: undefined,
      sketchSolveToolName: null,
      ...clearDraftEntities(),
    },
  }
}

function equip(
  state: SketchSnapshot,
  self: SketchDispatch,
  tool: EquipTool,
  keepSelection: boolean
): SketchSnapshot {
  const { context } = state
  clearHoverCallbacks({ context, self })
  const childTool = sketchWorkflow(
    {
      input: {
        toolId: tool,
        sketchTools: context.sketchTools,
        sceneInfra: context.sceneInfra,
        rustContext: context.rustContext,
        kclManager: context.kclManager,
        sketchId: context.sketchId,
        initialSelectionIds: context.selectedIds,
        initialSelectionCoordinates: context.selectionCoordinates,
        initialObjects:
          context.sketchExecOutcome?.sceneGraphDelta.new_graph.objects ?? [],
        keepSelection,
      },
      deleteDraft: () => {
        const current = self.getSnapshot().context
        // Transfer ownership before starting deletion. Exit must never delete the same IDs twice.
        self.send({ type: 'clear draft entities' })
        return deleteDraftEntities({ self, context: current })
      },
      snapping: {
        getSnapshot: () => self.getSnapshot(),
        send: (event) => sendToActorIfActive(self, event),
      },
      read: () => {
        const current = self.getSnapshot().context
        return {
          selectedIds: current.selectedIds,
          objects:
            current.sketchExecOutcome?.sceneGraphDelta.new_graph.objects ?? [],
          sketchId: current.sketchId,
        }
      },
      publish: (event) => sendToActorIfActive(self, event),
    },
    () => sendToActorIfActive(self, { type: CHILD_TOOL_DONE_EVENT })
  )
  state.notify?.({ type: 'sketch solve tool changed', data: { tool } })
  return {
    ...state,
    value: 'using tool',
    context: {
      ...context,
      childTool,
      sketchSolveToolName: tool,
      keepSelectionAfterToolCompletion: keepSelection,
      pendingToolName: undefined,
      pendingToolKeepSelection: undefined,
    },
  }
}

function clearSelection(context: SketchSolveContext) {
  context.selectedIds = []
  context.selectionCoordinates = {}
  context.duringAreaSelectIds = []
}

function exitSketch(
  state: SketchSnapshot,
  self: SketchDispatch
): SketchSnapshot {
  const { context } = state
  void tearDownSketchSolve(context)
    .then((result) => {
      if (result?.kclSource && self.getSnapshot().status === 'active')
        context.kclManager.updateCodeEditor(result.kclSource.text)
    })
    .catch((error) =>
      toastSketchSolveError(error, 'Failed to exit sketch cleanly')
    )
    .finally(() => sendToActorIfActive(self, { type: 'exit complete' }))
  return {
    ...state,
    value: 'exiting with cleanup',
    context: { ...context, childTool: undefined },
  }
}

export function handleSketchEvent(
  current: SketchSnapshot,
  event: SketchSolveMachineEvent | { type: 'stop' },
  self: SketchDispatch
): SketchSnapshot {
  if (current.status !== 'active') return current
  if (event.type === 'stop') return finishSketch(current, self, 'stopped')
  if (event.type === 'exit complete') return finishSketch(current, self, 'done')
  if (current.value === 'exiting with cleanup') {
    if (!current.context.childTool) return current
    if (event.type === CHILD_TOOL_DONE_EVENT) return exitSketch(current, self)
    // Accept the tool's final edits, but don't start another interaction.
    if (
      event.type !== 'update sketch outcome' &&
      event.type !== 'set draft entities' &&
      event.type !== 'clear draft entities' &&
      event.type !== 'sketch source changed'
    )
      return current
  }
  const context = { ...current.context }
  const state = { ...current, context }
  const args = { self, context }
  const { childTool, sketchId } = context
  const sketch =
    context.sketchExecOutcome?.sceneGraphDelta.new_graph.objects[sketchId]
  const unequipped = () =>
    state.notify?.({ type: 'sketch solve tool changed', data: { tool: null } })
  switch (event.type) {
    case 'exit':
      context.sceneInfra.setOnBeforeRender(null)
      unequipped()
      if (!childTool || !context.draftEntities) return exitSketch(state, self)
      // A spline can own both confirmed points and a preview. Let the tool
      // restore the confirmed curve before deleting any remaining draft IDs.
      childTool.send({ type: 'unequip' })
      return { ...state, value: 'exiting with cleanup' }
    case 'sketch source changed':
      if (
        sketch?.kind.type === 'Sketch' &&
        sketch.label &&
        !event.data.sketchNames.includes(sketch.label)
      ) {
        unequipped()
        return finishSketch(state, self, 'done')
      }
      return current
    case 'update sketch outcome': {
      const next = event.data.sceneGraphDelta.new_graph.objects[sketchId]
      // A replaced sketch invalidates every old draft ID. Never delete them in the new file.
      if (
        sketch?.kind.type === 'Sketch' &&
        (next?.kind.type !== 'Sketch' || next.label !== sketch.label)
      ) {
        context.kclManager.syncSketchSolveOutcome(
          event.data.sourceDelta.text,
          event.data.sceneGraphDelta
        )
        unequipped()
        return finishSketch(state, self, 'done')
      }
      Object.assign(context, updateSketchOutcome({ ...args, event }))
      break
    }
    case 'equip tool': {
      const tool = event.data.tool
      if (!resolveSketchTool(tool, context.sketchTools?.peek())) return current
      if (state.value === 'using tool') {
        if (
          !event.forceEquip &&
          context.sketchSolveToolName === 'lineTool' &&
          context.draftEntities
        ) {
          const plan = buildDraftLineConstraintPlan(
            tool,
            context.draftEntities,
            context.sketchExecOutcome?.sceneGraphDelta.new_graph.objects ?? []
          )
          if (plan) {
            childTool?.send({
              type: 'constrain draft segment',
              data: { plan, draftEntities: context.draftEntities },
            })
            return current
          }
        }
        childTool?.send({ type: 'unequip' })
        context.pendingToolName = tool
        context.pendingToolKeepSelection = event.keepSelection
        return { ...state, value: 'switching tool' }
      }
      if (state.value !== 'move and select') return current
      if (isConstraintToolName(tool)) {
        if (
          !event.forceEquip &&
          tool !== 'symmetricConstraintTool' &&
          getPreparedApplyForConstraintTool(context, tool)
        ) {
          applyConstraint(args, tool, event.keepSelection ?? false)
          return current
        }
      } else if (tool !== 'dimensionTool') {
        clearSelection(context)
        refreshSelectionStyling(args)
      }
      return equip(state, self, tool, event.keepSelection ?? false)
    }
    case 'unequip tool':
      if (state.value !== 'using tool') return current
      childTool?.send({ type: 'unequip' })
      return { ...state, value: 'unequipping tool' }
    case 'escape':
      if (state.value === 'using tool') childTool?.send({ type: 'escape' })
      return current
    case CHILD_TOOL_DONE_EVENT:
      if (state.value === 'move and select') return current
      void childTool?.dispose()
      if (
        state.value === 'using tool' &&
        context.keepSelectionAfterToolCompletion
      )
        context.duringAreaSelectIds = []
      else clearSelection(context)
      updateSelectedCodeHighlight(args)
      refreshSelectionStyling(args)
      if (context.pendingToolName)
        return equip(
          state,
          self,
          context.pendingToolName,
          context.pendingToolKeepSelection ?? false
        )
      context.childTool = undefined
      context.sketchSolveToolName = null
      context.keepSelectionAfterToolCompletion = false
      unequipped()
      setUpOnDragAndSelectionClickCallbacks(args)
      return { ...state, value: 'move and select' }
    case 'pick hovered tool': {
      const selection = getToolPickerSelection(context)
      if (selection?.type === 'empty' && childTool)
        self.send({ type: 'unequip tool' })
      if (
        selection?.type === 'equip' &&
        selection.tool !== context.sketchSolveToolName
      ) {
        self.send({
          type: 'update selected ids',
          data: { selectedIds: [], duringAreaSelectIds: [] },
        })
        self.send({
          type: 'equip tool',
          data: { tool: selection.tool },
          forceEquip: true,
        })
      }
      return current
    }
    case 'set draft entities':
      Object.assign(context, setDraftEntities({ ...args, event }))
      break
    case 'clear draft entities':
      Object.assign(context, clearDraftEntities())
      refreshSelectionStyling(args)
      break
    case 'toggle non-visual constraints':
      context.showNonVisualConstraints = !context.showNonVisualConstraints
      state.notify?.({
        type: 'show non-visual constraints changed',
        data: { value: context.showNonVisualConstraints },
      })
      refreshSelectionStyling(args)
      break
    case 'Dimension':
      applyDimension(args, event)
      return current
    case 'construction':
      toggleConstruction(args, event)
      return current
    case 'delete selected':
      deleteSelected(args)
      return current
    case 'update selected ids':
      Object.assign(context, updateSelectedIds({ ...args, event }))
      updateSelectedCodeHighlight(args)
      refreshSelectionStyling(args)
      break
    case 'update selected ids from code selection':
      Object.assign(
        context,
        updateSelectedIdsFromCodeSelection({ ...args, event })
      )
      refreshSelectionStyling(args)
      break
    case 'update hovered id':
      Object.assign(context, updateHoveredId({ ...args, event }))
      refreshSelectionStyling(args)
      break
    case 'start editing constraint':
      context.editingConstraintId = event.data.constraintId
      break
    case 'stop editing constraint':
      context.editingConstraintId = undefined
      clearSelection(context)
      updateSelectedCodeHighlight(args)
      refreshSelectionStyling(args)
      break
  }
  return state
}
