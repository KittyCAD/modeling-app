import { deferOperation } from '@src/lib/commands/operation'
import type { ModelingMachineEvent } from '@src/lib/kcl/modeling/controller'
import type { ProjectHistory } from '@src/lib/projectSession/next/history'
import type { ModelingResults } from '@src/lib/kcl/execution/results'
import type { ModelingSource } from '@src/lib/kcl/modeling/source'
import type { ControllerTarget } from '@src/lib/kcl/modeling/interaction'
import type { ExecuteCode } from '@src/lib/kcl/execution/results'
import type { Command } from '@src/lib/commandTypes'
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
    const target = getExecutingEditor()
    if (!target?.controller) {
      return new Error('No active modeling context')
    }

    target.controller.send(event)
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
    const target = getExecutingEditor()
    const state = target?.controller
    if (!target || !state) {
      return new Error('No active modeling context')
    }

    if (state.sketching.value) {
      target.controller?.send({ type: 'delete selected' })
      return
    }

    if (state.selection.value.graphSelections.length > 0) {
      target.controller?.send({ type: 'Delete selection' })
    }
  }

  function resetView() {
    const target = getExecutingEditor()
    if (!target) {
      return new Error('No active modeling context')
    }

    return target.resetView()
  }

  function toggleSnapToGrid() {
    const target = getExecutingEditor()
    if (!target) return new Error('No active settings context')
    target.toggleSnapToGrid()
  }

  function reexecuteOrToastAutosaveBehavior() {
    const target = getExecutingEditor()
    if (!target) {
      return new Error('No active editor context')
    }

    const automaticallyRenderEnabled = target.automaticallyRenderEnabled()
    if (
      !automaticallyRenderEnabled &&
      target.hasEditsSinceLastExecutionSignal.value
    ) {
      return target.executeCode()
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
        const target = getExecutingEditor()
        return target?.source
          .format()
          .then(() => {
            if (getExecutingEditor() === target)
              target.source.editorView?.focus()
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

export type AppCommandTarget = ControllerTarget &
  Pick<ModelingResults, 'hasEditsSinceLastExecutionSignal'> & {
    executeCode: ExecuteCode
    source: Pick<ModelingSource, 'format' | 'undo' | 'redo' | 'editorView'>
    resetView: () => Promise<void>
    toggleSnapToGrid: () => void
    automaticallyRenderEnabled: () => boolean
  }
