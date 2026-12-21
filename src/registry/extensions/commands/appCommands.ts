import { deferOperation } from '@src/lib/commands/operation'
import type { ModelingMachineEvent } from '@src/lib/kcl/modeling/controller'
import type { ProjectHistory } from '@src/lib/projectSession/next/history'
import type { InteractionInputs } from '@src/lib/kcl/modeling/inputs'
import type { ModelingResults } from '@src/lib/kcl/execution/results'
import type { ModelingSource } from '@src/lib/kcl/modeling/source'
import type { SceneInput } from '@src/lib/kcl/scene/controls'
import type { ControllerTarget } from '@src/lib/kcl/modeling/interaction'
import type { ExecuteCode } from '@src/lib/kcl/execution/results'
import { getAutomaticallyRenderEnabledFromSettings } from '@src/lib/automaticRendering'
import type { Command } from '@src/lib/commandTypes'
import { resetCameraPosition } from '@src/lib/resetCameraPosition'
import {
  projectSearchFocusRequest,
  settingsSearchFocusRequest,
} from '@src/lib/searchFocusRequests'
import { reportRejection } from '@src/lib/trap'
import {
  FILE_AND_CODE_EDITOR_COMMAND_SCOPES,
  FILE_COMMAND_SCOPES,
  HOME_COMMAND_SCOPE,
  MODE_MODELING_COMMAND_SCOPE,
  SETTINGS_COMMAND_SCOPE,
  SKETCH_COMMAND_SCOPES,
} from '@src/registry/contracts/commands'
import toast from 'react-hot-toast'

const APP_COMMAND_GROUP_ID = 'zds'

export const APP_COMMAND_IDS = Object.freeze({
  editor: {
    undo: 'zds.editor.undo',
    redo: 'zds.editor.redo',
    format: 'zds.editor.format',
    render: 'zds.editor.render',
  },
  modeling: {
    deleteSelection: 'zds.modeling.deleteSelection',
    centerCameraOnSelection: 'zds.modeling.centerCameraOnSelection',
    selectAll: 'zds.modeling.selectAll',
    selectAllInCurrentSketch: 'zds.modeling.selectAllInCurrentSketch',
    toggleSnapToGrid: 'zds.modeling.toggleSnapToGrid',
  },
  view: {
    reset: 'zds.view.reset',
  },
  search: {
    focusProjects: 'zds.search.focusProjects',
    focusSettings: 'zds.search.focusSettings',
  },
} as const)

/** Resolve the executing editor when invoked, rather than capturing an editor. */
export function createAppCommands(
  getExecutingEditor: () => AppCommandTarget | undefined,
  getProjectHistory: () => ProjectHistory | undefined = () => undefined,
  selectAllInCurrentSketch?: () => void,
  selectAllInModel?: () => void
): readonly Command[] {
  function sendModelingEvent(event: ModelingMachineEvent): true | Error {
    const kclManager = getExecutingEditor()
    if (!kclManager?.controller) {
      return new Error('No active modeling context')
    }

    kclManager.controller.send(event)
    return true
  }

  function createAppCommand({
    id,
    displayName,
    description,
    icon,
    hideFromSearch = true,
    scopes,
    operation,
  }: {
    id: string
    displayName: string
    description?: Command['description']
    icon?: Command['icon']
    hideFromSearch?: boolean
    scopes: Command['scopes']
    operation: Command['operation']
  }): Command {
    return {
      id,
      name: id,
      groupId: APP_COMMAND_GROUP_ID,
      displayName,
      description,
      icon,
      hideFromSearch,
      scopes,
      needsReview: false,
      operation,
    }
  }

  function deleteSelection() {
    const kclManager = getExecutingEditor()
    const state = kclManager?.controller
    if (!kclManager || !state) {
      return new Error('No active modeling context')
    }

    if (state.sketching.value) {
      kclManager.controller?.send({ type: 'delete selected' })
      return
    }

    if (state.selection.value.graphSelections.length > 0) {
      kclManager.controller?.send({ type: 'Delete selection' })
    }
  }

  function resetView() {
    const kclManager = getExecutingEditor()
    if (!kclManager) {
      return new Error('No active modeling context')
    }

    return resetCameraPosition({
      sceneInfra: kclManager.sceneInfra,
      settingsActor: kclManager.rustContext.settingsActor,
    })
  }

  function toggleSnapToGrid() {
    const kclManager = getExecutingEditor()
    const settingsActor = kclManager?.rustContext.settingsActor
    if (!settingsActor) {
      return new Error('No active settings context')
    }

    settingsActor.send({
      type: 'set.modeling.snapToGrid',
      data: {
        level: 'project',
        value: !settingsActor.getSnapshot().context.modeling.snapToGrid.current,
      },
    })
  }

  function reexecuteOrToastAutosaveBehavior() {
    const kclManager = getExecutingEditor()
    if (!kclManager) {
      return new Error('No active editor context')
    }

    const automaticallyRenderEnabled =
      getAutomaticallyRenderEnabledFromSettings(
        kclManager.rustContext.settingsActor.getSnapshot().context
      )
    if (
      !automaticallyRenderEnabled &&
      kclManager.hasEditsSinceLastExecutionSignal.value
    ) {
      return kclManager.executeCode()
    }

    toast.success('Your work is auto-saved in real-time.')
  }

  return [
    createAppCommand({
      id: APP_COMMAND_IDS.editor.undo,
      displayName: 'Undo',
      scopes: FILE_AND_CODE_EDITOR_COMMAND_SCOPES,
      operation: deferOperation(
        () =>
          getProjectHistory()?.run('undo') ??
          getExecutingEditor()?.source.undo()
      ),
    }),
    createAppCommand({
      id: APP_COMMAND_IDS.editor.redo,
      displayName: 'Redo',
      scopes: FILE_AND_CODE_EDITOR_COMMAND_SCOPES,
      operation: deferOperation(
        () =>
          getProjectHistory()?.run('redo') ??
          getExecutingEditor()?.source.redo()
      ),
    }),
    createAppCommand({
      id: APP_COMMAND_IDS.editor.format,
      displayName: 'Format code',
      scopes: FILE_AND_CODE_EDITOR_COMMAND_SCOPES,
      operation: deferOperation(() => {
        const kclManager = getExecutingEditor()
        return kclManager?.source
          .format()
          .then(() => {
            if (getExecutingEditor() === kclManager)
              kclManager.source.editorView?.focus()
          })
          .catch(reportRejection)
      }),
    }),
    createAppCommand({
      id: APP_COMMAND_IDS.editor.render,
      displayName: 'Render code',
      scopes: FILE_AND_CODE_EDITOR_COMMAND_SCOPES,
      operation: deferOperation(reexecuteOrToastAutosaveBehavior),
    }),
    createAppCommand({
      id: APP_COMMAND_IDS.modeling.deleteSelection,
      displayName: 'Delete selection',
      scopes: FILE_COMMAND_SCOPES,
      operation: deferOperation(deleteSelection),
    }),
    createAppCommand({
      id: APP_COMMAND_IDS.modeling.centerCameraOnSelection,
      displayName: 'Center camera on selection',
      description: 'Center the camera on the current selection.',
      icon: 'camera',
      hideFromSearch: false,
      scopes: FILE_COMMAND_SCOPES,
      operation: deferOperation(() =>
        sendModelingEvent({ type: 'Center camera on selection' })
      ),
    }),
    {
      ...createAppCommand({
        id: APP_COMMAND_IDS.modeling.selectAll,
        displayName: 'Select all in model',
        scopes: [MODE_MODELING_COMMAND_SCOPE],
        hideFromSearch: !selectAllInModel,
        operation: deferOperation(() => selectAllInModel?.()),
      }),
      disabled: !selectAllInModel,
    },
    createAppCommand({
      id: APP_COMMAND_IDS.modeling.selectAllInCurrentSketch,
      displayName: 'Select all in current sketch',
      scopes: SKETCH_COMMAND_SCOPES,
      operation: deferOperation(() => selectAllInCurrentSketch?.()),
    }),
    createAppCommand({
      id: APP_COMMAND_IDS.modeling.toggleSnapToGrid,
      displayName: 'Toggle snap to grid',
      scopes: FILE_COMMAND_SCOPES,
      operation: deferOperation(toggleSnapToGrid),
    }),
    createAppCommand({
      id: APP_COMMAND_IDS.view.reset,
      displayName: 'Reset view',
      description: 'Restore the default camera position and view.',
      icon: 'refresh',
      hideFromSearch: false,
      scopes: FILE_COMMAND_SCOPES,
      operation: deferOperation(resetView),
    }),
    createAppCommand({
      id: APP_COMMAND_IDS.search.focusProjects,
      displayName: 'Focus project search',
      scopes: [HOME_COMMAND_SCOPE],
      operation: deferOperation(() => {
        projectSearchFocusRequest.value += 1
      }),
    }),
    createAppCommand({
      id: APP_COMMAND_IDS.search.focusSettings,
      displayName: 'Focus settings search',
      scopes: [SETTINGS_COMMAND_SCOPE],
      operation: deferOperation(() => {
        settingsSearchFocusRequest.value += 1
      }),
    }),
  ]
}

export type AppCommandTarget = Pick<SceneInput, 'sceneInfra'> &
  ControllerTarget &
  Pick<ModelingResults, 'hasEditsSinceLastExecutionSignal'> & {
    executeCode: ExecuteCode
    source: Pick<ModelingSource, 'format' | 'undo' | 'redo' | 'editorView'>
    rustContext: Pick<InteractionInputs['rustContext'], 'settingsActor'>
  }
