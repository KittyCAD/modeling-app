import type { ReadClickBindings } from '@src/registry/contracts/keymap'
import { hoveredConstraintBadge } from '@src/machines/sketchSolve/constraints/invisibleConstraintSpriteUtils'
import { serializeTransitions } from '@src/lib/kcl/serializeTransitions'
import { computed, signal, type ReadonlySignal } from '@preact/signals-core'
import type { SketchSolveSelectionId } from '@src/machines/sketchSolve/sketchSolveImpl'
import {
  dimensionToEdit,
  getSymmetricToolSelectionStep,
  type SymmetricToolSelectionStep,
} from '@src/machines/sketchSolve/constraints/constraintUtils'
import type { SketchCatalog, SketchTool } from '@src/lib/kcl/sketch/workflow'
import type { SceneGraphDelta } from '@rust/kcl-lib/bindings/FrontendApi'
import { toggleSketchExtension } from '@src/editor/plugins/sketch'
import type { SketchDocument } from '@src/lib/kcl/sketch/document'
import type { SceneInput } from '@src/lib/kcl/scene/controls'
import type { InteractionInputs } from '@src/lib/kcl/modeling/inputs'
import type {
  DefaultPlane,
  ExtrudeFacePlane,
  OffsetPlane,
} from '@src/machines/modelingSharedTypes'
import { findClosestApiObjects } from '@src/machines/sketchSolve/interaction/interactionHelpers'
import { getCurrentSketchObjectsById } from '@src/machines/sketchSolve/sceneGraphUtils'
import { toastSketchSolveError } from '@src/machines/sketchSolve/sketchSolveErrors'
import {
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
import { activateSketchTool } from '@src/lib/kcl/sketch/activeTool'
import {
  applyConstraint,
  applyDimension,
  toggleConstruction,
  deleteSelected,
} from '@src/lib/kcl/sketch/selectionCommands'

const constraintToolNameSet = new Set<string>(constraintToolNames)

export type SketchSolveInput = Pick<
  SceneInput,
  'sceneInfra' | 'sceneEntitiesManager'
> &
  Pick<InteractionInputs, 'rustContext'> & {
    selectionKeymap?: ReadClickBindings
    sketchTools?: SketchCatalog
    document: SketchDocument
    initialSketchSolvePlane?:
      | DefaultPlane
      | OffsetPlane
      | ExtrudeFacePlane
      | null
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
    selectedIds: [],
    selectionCoordinates: {},
    duringAreaSelectIds: [],
    hoveredId: null,
    constraintHoverPopups: [],
    selectionKeymap: input.selectionKeymap,
    sketchTools: input.sketchTools,
    initialPlane: input?.initialSketchSolvePlane ?? undefined,
    sketchExecOutcome: {
      sourceDelta: {
        text: input.document.code,
      },
      sceneGraphDelta: input.initialSceneGraphDelta,
    },
    sketchId: input?.sketchId || 0,
    sceneInfra: input.sceneInfra,
    sceneEntitiesManager: input.sceneEntitiesManager,
    rustContext: input.rustContext,
    document: input.document,
    showNonVisualConstraints: false,
  }
}

/** The sketch owns one scene and at most one equipped Effect workflow. */
type Phase =
  | 'move and select'
  | 'using tool'
  | 'releasing tool'
  | 'exiting with cleanup'
  | 'exiting'
interface SketchSnapshot {
  context: SketchSolveContext
  status: 'active' | 'done' | 'stopped'
  output: undefined
  error: undefined
  value: Phase
  matches(value: Phase): boolean
}
function initialSketch(input: SketchSolveInput): SketchSnapshot {
  return {
    context: initialContext(input),
    status: 'active',
    value: 'move and select',
    output: undefined,
    error: undefined,
    matches(value) {
      return this.value === value
    },
  }
}

function openSketch({ context }: SketchSnapshot, self: SketchDispatch) {
  context.sceneInfra.setOnBeforeRender(() =>
    refreshSketchSolveScale(self.getSnapshot().context)
  )
  initializeIntersectionPlane({ context, self })
  Object.assign(context, initializeInitialSceneGraph({ context, self }))
  setUpOnDragAndSelectionClickCallbacks({ context, self })
  toggleSketchExtension(context.document.source, true, (ranges) => {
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
  void context.activeTool?.interrupt()
  clearHoverCallbacks({ context, self })
  clearHoveredCodeHighlight({ context, self })
  context.sceneEntitiesManager.removeSketchGrid()
  cleanupSketchSolveGroup(context.sceneInfra)
  toggleSketchExtension(context.document.source, false)
  return {
    ...state,
    status,
    value: 'exiting',
    context: {
      ...context,
      activeTool: undefined,
      sketchSolveToolName: null,
      ...clearDraftEntities(),
    },
  }
}

function equip(
  state: SketchSnapshot,
  self: SketchDispatch,
  definition: SketchTool,
  keepSelection: boolean
): SketchSnapshot {
  const { context } = state
  clearHoverCallbacks({ context, self })
  const tool = definition.id
  const activeTool = activateSketchTool(
    {
      input: {
        sketchTools: context.sketchTools,
        sceneInfra: context.sceneInfra,
        rustContext: context.rustContext,
        fileSettings: context.document.fileSettings,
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
    definition,
    (previous) =>
      sendToActorIfActive(self, {
        type: 'tool released',
        previous,
        keepSelection,
      })
  )
  return {
    ...state,
    value: 'using tool',
    context: {
      ...context,
      activeTool,
      sketchSolveToolName: tool,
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
  // The tool can restore confirmed spline points or clear draft IDs while
  // draining. Read the resulting sketch before removing any remaining draft.
  void Promise.resolve(context.activeTool?.dispose())
    .then(() => {
      const latest = self.getSnapshot()
      if (latest.status === 'active') return tearDownSketchSolve(latest.context)
    })
    .then((result) => {
      if (result?.kclSource && self.getSnapshot().status === 'active')
        context.document.source.updateCodeEditor(result.kclSource.text)
    })
    .catch((error) =>
      toastSketchSolveError(error, 'Failed to exit sketch cleanly')
    )
    .finally(() => sendToActorIfActive(self, { type: 'exit complete' }))
  return {
    ...state,
    value: 'exiting with cleanup',
    context,
  }
}

function handleSketchEvent(
  current: SketchSnapshot,
  event: SketchSolveMachineEvent | { type: 'stop' },
  self: SketchDispatch
): SketchSnapshot {
  if (current.status !== 'active') return current
  if (event.type === 'stop') return finishSketch(current, self, 'stopped')
  if (event.type === 'exit complete') return finishSketch(current, self, 'done')
  if (current.value === 'exiting with cleanup') {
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
  const { activeTool, sketchId } = context
  const sketch =
    context.sketchExecOutcome?.sceneGraphDelta.new_graph.objects[sketchId]
  function release(next?: {
    tool: EquipTool
    keepSelection: boolean
  }): SketchSnapshot {
    if (!activeTool) return current
    void activeTool.dispose().then(() =>
      sendToActorIfActive(self, {
        type: 'tool released',
        previous: activeTool,
        next,
      })
    )
    return { ...state, value: 'releasing tool' }
  }
  switch (event.type) {
    case 'exit':
      context.sceneInfra.setOnBeforeRender(null)
      return exitSketch(state, self)
    case 'sketch source changed':
      if (
        sketch?.kind.type === 'Sketch' &&
        sketch.label &&
        !event.data.sketchNames.includes(sketch.label)
      ) {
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
        context.document.syncSketchSolveOutcome(
          event.data.sourceDelta.text,
          event.data.sceneGraphDelta
        )
        return finishSketch(state, self, 'done')
      }
      Object.assign(context, updateSketchOutcome({ ...args, event }))
      break
    }
    case 'equip tool': {
      const tool = event.data.tool
      const definition = resolveSketchTool(tool, context.sketchTools?.peek())
      if (!definition) return current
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
            activeTool?.constrain({
              type: 'constrain draft segment',
              data: { plan, draftEntities: context.draftEntities },
            })
            return current
          }
        }
        return release({ tool, keepSelection: event.keepSelection ?? false })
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
      return equip(state, self, definition, event.keepSelection ?? false)
    }
    case 'unequip tool':
      if (state.value !== 'using tool') return current
      return release()
    case 'escape':
      if (state.value === 'using tool') activeTool?.escape()
      return current
    case 'tool released':
      if (activeTool !== event.previous) return current
      if (event.keepSelection) context.duringAreaSelectIds = []
      else clearSelection(context)
      updateSelectedCodeHighlight(args)
      refreshSelectionStyling(args)
      if (event.next) {
        const next = resolveSketchTool(
          event.next.tool,
          context.sketchTools?.peek()
        )
        if (next) return equip(state, self, next, event.next.keepSelection)
      }
      context.activeTool = undefined
      context.sketchSolveToolName = null
      setUpOnDragAndSelectionClickCallbacks(args)
      return { ...state, value: 'move and select' }
    case 'pick hovered tool': {
      const selection = getToolPickerSelection(context)
      if (selection?.type === 'empty' && activeTool)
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

/**
 * The Modeling session holds this handle while a sketch is open. It can
 * forward tool input and read the selected sketch entities. The sketch
 * owns the active tool and any geometry the user is still drawing.
 */
export interface SketchHandle {
  readonly sketchId: number
  readonly activeTool: ReadonlySignal<EquipTool | null>
  readonly exiting: ReadonlySignal<boolean>
  readonly selectedIds: ReadonlySignal<readonly SketchSolveSelectionId[]>
  readonly symmetryStep: ReadonlySignal<SymmetricToolSelectionStep | null>
  selectAll(): void
  clearSelection(): void
  refreshScale(): void

  readonly dimension: ReadonlySignal<ReturnType<typeof dimensionToEdit>>
  readonly hoveredConstraint: ReadonlySignal<
    ReturnType<typeof hoveredConstraintBadge>
  >
  readonly switchingTool: ReadonlySignal<boolean>
  readonly canEquipTool: ReadonlySignal<boolean>
  getSnapshot(): SketchSnapshot
  send(event: SketchSolveMachineEvent): void
  stop(): void
}

/** A tool can send another event while it is being equipped. Publish the current
 * transition first so those events always see the newly installed tool. */
export function startSketchSession(
  input: SketchSolveInput,
  finished?: (session: SketchHandle) => void
): SketchHandle {
  const snapshot = signal(initialSketch(input))
  type Event = SketchSolveMachineEvent | { type: 'stop' }
  const enqueue = serializeTransitions()
  function send(event: Event) {
    enqueue(() => {
      if (snapshot.peek().status !== 'active') return
      const next = handleSketchEvent(snapshot.peek(), event, session)
      snapshot.value = next
      // Pass the handle back so Modeling can tell which sketch finished.
      if (next.status === 'done') finished?.(session)
    })
  }

  const exiting = computed(
    () =>
      snapshot.value.matches('exiting with cleanup') ||
      snapshot.value.matches('exiting')
  )
  const activeTool = computed(() =>
    exiting.value ? null : snapshot.value.context.sketchSolveToolName
  )
  const selectedIds = computed(() => snapshot.value.context.selectedIds)
  const symmetryStep = computed(() => {
    if (activeTool.value !== 'symmetricConstraintTool') return null
    const objects =
      snapshot.value.context.sketchExecOutcome?.sceneGraphDelta.new_graph
        .objects
    if (!objects) return null
    return getSymmetricToolSelectionStep(
      selectedIds.value.filter((id): id is number => typeof id === 'number'),
      objects
    )
  })
  function replaceSelection(ids: number[]) {
    send({
      type: 'update selected ids',
      data: { selectedIds: ids, replaceExistingSelection: true },
    })
  }
  const session: SketchHandle = {
    sketchId: input.sketchId,
    exiting,
    activeTool,
    selectedIds,
    symmetryStep,
    refreshScale: () => refreshSketchSolveScale(snapshot.peek().context),
    clearSelection: () => replaceSelection([]),
    selectAll() {
      const { sketchExecOutcome, sketchId, draftEntities } =
        snapshot.peek().context
      const objects = getCurrentSketchObjectsById(
        sketchExecOutcome?.sceneGraphDelta.new_graph.objects ?? [],
        sketchId
      )
      const draft = new Set(draftEntities?.segmentIds)
      replaceSelection(
        objects.flatMap(({ kind, id }) =>
          kind.type === 'Segment' && !draft.has(id) ? [id] : []
        )
      )
    },
    switchingTool: computed(() => snapshot.value.matches('releasing tool')),
    canEquipTool: computed(
      () => !exiting.value && !snapshot.value.matches('releasing tool')
    ),
    dimension: computed(() => {
      const { editingConstraintId, sketchExecOutcome } = snapshot.value.context
      return dimensionToEdit(
        editingConstraintId,
        sketchExecOutcome?.sceneGraphDelta.new_graph.objects ?? []
      )
    }),
    hoveredConstraint: computed(() => {
      const { hoveredId, sketchExecOutcome } = snapshot.value.context
      return hoveredConstraintBadge(
        typeof hoveredId === 'number' ? hoveredId : null,
        sketchExecOutcome?.sceneGraphDelta.new_graph.objects ?? []
      )
    }),
    getSnapshot: () => snapshot.peek(),
    send,
    stop: () => send({ type: 'stop' }),
  }
  enqueue(() => openSketch(snapshot.peek(), session))
  return session
}
