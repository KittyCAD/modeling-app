import { deferOperation } from '@src/lib/commands/operation'
import type { ModelingMachineEvent } from '@src/lib/kcl/modeling/interactionSession'
import type { SketchTool } from '@src/lib/kcl/sketch/workflow'
import { builtInSketchTools } from '@src/lib/kcl/registry/sketchTools'
import type { InteractionInputs } from '@src/lib/kcl/modeling/inputs'
import type { ModelingResults } from '@src/lib/kcl/execution/results'
import type { ModelingSource } from '@src/lib/kcl/modeling/source'
import type { ControllerTarget } from '@src/lib/kcl/modeling/interaction'
import {
  getCursorSketchPathId,
  getSelectedSketchTarget,
  isLegacySketchEditRequest,
} from '@src/lang/queryAst'
import type { Command } from '@src/lib/commandTypes'
import { EXPERIMENTAL_POINT_AND_CLICK_FLAG } from '@src/lib/constants'
import { selectSketchPlane } from '@src/lib/selectSketchPlane'
import {
  type EquipTool,
  isSketchBlockSelected,
} from '@src/machines/sketchSolve/sketchSolveImpl'
import type { UserFeaturesService } from '@src/machines/userFeaturesMachine'
import {
  MODE_MODELING_COMMAND_SCOPE,
  MODE_SKETCH_SOLVE_COMMAND_SCOPE,
} from '@src/registry/contracts/commands'
import { TOOLBAR_COMMAND_IDS } from '@src/registry/extensions/commands/toolbarCommandIds'

const TOOLBAR_COMMAND_GROUP_ID = 'toolbar'

export { TOOLBAR_COMMAND_IDS }

type ToolbarCommandConfig = {
  id: string
  displayName: string
  description: string
  icon?: Command['icon']
  scopes: Command['scopes']
  operation: Command['operation']
}

type SketchSolveToolCommand = {
  id: string
  displayName: string
  description: string
  icon?: Command['icon']
  tool: EquipTool
  experimental?: boolean
}

type SketchSolveActionCommand = {
  id: string
  displayName: string
  description: string
  icon?: Command['icon']
  event: Extract<
    ModelingMachineEvent,
    {
      type: 'Dimension' | 'construction'
    }
  >['type']
}

const createToolbarCommand = ({
  id,
  displayName,
  description,
  icon,
  scopes,
  operation,
}: ToolbarCommandConfig): Command => ({
  id,
  name: id,
  groupId: TOOLBAR_COMMAND_GROUP_ID,
  displayName,
  description,
  icon,
  scopes,
  hideFromSearch: true,
  needsReview: false,
  operation,
})

/** Shared command definitions use the current project editor at submission time. */
export function createToolbarCommands(
  getExecutingEditor: () => ToolbarTarget | undefined,
  getUserFeatures: () => UserFeaturesService | undefined = () => undefined,
  sketchTools: readonly SketchTool[] = builtInSketchTools
): readonly Command[] {
  function hasSketchExperimentalFeatures(): boolean {
    return (
      getUserFeatures()?.has(EXPERIMENTAL_POINT_AND_CLICK_FLAG, false) ?? false
    )
  }

  function sendModelingEvent(event: ModelingMachineEvent): true | Error {
    const kclManager = getExecutingEditor()

    if (!kclManager?.controller) {
      return new Error('No active modeling context')
    }

    kclManager.controller.send(event)
    return true
  }

  function createSketchSolveToolCommand({
    id,
    displayName,
    description,
    icon,
    tool,
    experimental = false,
  }: SketchSolveToolCommand): Command {
    return createToolbarCommand({
      id,
      displayName,
      description,
      icon,
      scopes: [MODE_SKETCH_SOLVE_COMMAND_SCOPE],
      operation: deferOperation(() => {
        if (experimental && !hasSketchExperimentalFeatures()) {
          return
        }

        return toggleSketchSolveTool(tool)
      }),
    })
  }

  function toggleSketchSolveTool(tool: EquipTool) {
    const state = getExecutingEditor()?.controller
    if (!state?.sketching.value) {
      return
    }

    return sendModelingEvent(
      state.activeTool.value === tool
        ? { type: 'unequip tool' }
        : { type: 'equip tool', data: { tool } }
    )
  }

  function createSketchSolveActionCommand({
    id,
    displayName,
    description,
    icon,
    event,
  }: SketchSolveActionCommand): Command {
    return createToolbarCommand({
      id,
      displayName,
      description,
      icon,
      scopes: [MODE_SKETCH_SOLVE_COMMAND_SCOPE],
      operation: deferOperation(() => sendModelingEvent({ type: event })),
    })
  }

  async function enterSketch() {
    const kclManager = getExecutingEditor()
    if (!kclManager?.controller) {
      return new Error('No active modeling context')
    }

    const path = kclManager.path
    const wasmInstance = await kclManager.wasmInstancePromise
    if (getExecutingEditor() !== kclManager || kclManager.path !== path) return
    const state = kclManager.controller
    if (!state) return new Error('No active modeling context')
    const isSketchBlock = isSketchBlockSelected(
      state.selection.value,
      kclManager.artifactGraph
    )
    const selectedSketchTarget = getSelectedSketchTarget(state.selection.value)

    // Legacy KCL 1.0 sketch editing is no longer supported.
    if (
      isLegacySketchEditRequest(
        kclManager.source.editorView?.hasFocus ?? false,
        getCursorSketchPathId(
          state.selection.value,
          kclManager.ast,
          kclManager.artifactGraph,
          wasmInstance
        ),
        kclManager.artifactGraph
      )
    ) {
      return
    }
    if (isSketchBlock) {
      return sendModelingEvent({ type: 'Enter sketch' })
    }

    if (!selectedSketchTarget) {
      return sendModelingEvent({
        type: 'Enter sketch',
        data: { forceNewSketch: true },
      })
    }

    const result = sendModelingEvent({
      type: 'Enter sketch',
      data: {
        forceNewSketch: true,
        keepDefaultPlaneVisibility: true,
      },
    })

    if (result instanceof Error) {
      return result
    }

    void selectSketchPlane(selectedSketchTarget, kclManager)

    return result
  }

  return [
    createToolbarCommand({
      id: TOOLBAR_COMMAND_IDS.modeling.sketch,
      displayName: 'Start or edit sketch',
      description: 'Start drawing a 2D sketch.',
      icon: 'sketch',
      scopes: [MODE_MODELING_COMMAND_SCOPE],
      operation: deferOperation(enterSketch),
    }),
    createToolbarCommand({
      id: TOOLBAR_COMMAND_IDS.sketchSolve.exit,
      displayName: 'Exit sketch',
      description: 'Exit the current sketch.',
      icon: 'arrowShortLeft',
      scopes: [MODE_SKETCH_SOLVE_COMMAND_SCOPE],
      operation: deferOperation(() =>
        sendModelingEvent({ type: 'Exit sketch' })
      ),
    }),
    createToolbarCommand({
      id: TOOLBAR_COMMAND_IDS.sketchSolve.cancel,
      displayName: 'Cancel sketch solve action',
      description: 'Cancel the active sketch solve action.',
      scopes: [MODE_SKETCH_SOLVE_COMMAND_SCOPE],
      operation: deferOperation(() => sendModelingEvent({ type: 'Cancel' })),
    }),
    createToolbarCommand({
      id: TOOLBAR_COMMAND_IDS.sketchSolve.toolPicker,
      displayName: 'Pick hovered sketch tool',
      description:
        'Equip the sketch tool matching the object under the cursor.',
      scopes: [MODE_SKETCH_SOLVE_COMMAND_SCOPE],
      operation: deferOperation(() =>
        sendModelingEvent({ type: 'pick hovered tool' })
      ),
    }),
    ...sketchTools.map(({ command, id }) =>
      command.action
        ? createSketchSolveActionCommand({ ...command, event: command.action })
        : createSketchSolveToolCommand({ ...command, tool: id })
    ),
    createSketchSolveActionCommand({
      id: TOOLBAR_COMMAND_IDS.sketchSolve.construction,
      displayName: 'Construction',
      description: 'Toggle construction geometry on selected segments.',
      icon: 'construction',
      event: 'construction',
    }),
  ]
}

export type ToolbarTarget = Pick<InteractionInputs, 'wasmInstancePromise'> &
  ControllerTarget &
  Pick<ModelingResults, 'path' | 'ast' | 'artifactGraph'> & {
    source: Pick<ModelingSource, 'editorView'>
  }
