import type { KclManager } from '@src/lang/KclManager'
import { getAutomaticallyRenderEnabledFromSettings } from '@src/lib/automaticRendering'
import type { Command } from '@src/lib/commandTypes'
import { resetCameraPosition } from '@src/lib/resetCameraPosition'
import {
  projectSearchFocusRequest,
  settingsSearchFocusRequest,
} from '@src/lib/searchFocusRequests'
import { selectAllInCurrentSketch } from '@src/lib/selections'
import { reportRejection } from '@src/lib/trap'
import type { ModelingMachineEvent } from '@src/machines/modelingMachine'
import {
  FILE_AND_CODE_EDITOR_COMMAND_SCOPES,
  FILE_COMMAND_SCOPES,
  HOME_COMMAND_SCOPE,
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
    convertToVariable: 'zds.editor.convertToVariable',
    render: 'zds.editor.render',
  },
  modeling: {
    deleteSelection: 'zds.modeling.deleteSelection',
    centerCameraOnSelection: 'zds.modeling.centerCameraOnSelection',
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
  getExecutingEditor: () => KclManager | undefined,
  isFollowing = () => false
): readonly Command[] {
  function sendModelingEvent(event: ModelingMachineEvent): true | Error {
    const kclManager = getExecutingEditor()
    if (!kclManager?.modelingState) {
      return new Error('No active modeling context')
    }

    kclManager.sendModelingEvent(event)
    return true
  }

  function createAppCommand({
    id,
    displayName,
    description,
    icon,
    hideFromSearch = true,
    scopes,
    onSubmit,
    blockedWhenFollowing = false,
  }: {
    id: string
    displayName: string
    description?: Command['description']
    icon?: Command['icon']
    hideFromSearch?: boolean
    scopes: Command['scopes']
    onSubmit: Command['onSubmit']
    blockedWhenFollowing?: boolean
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
      onSubmit: (...args) => {
        if (blockedWhenFollowing && isFollowing()) return
        return onSubmit(...args)
      },
    }
  }

  function deleteSelection() {
    const kclManager = getExecutingEditor()
    const state = kclManager?.modelingState
    if (!kclManager || !state) {
      return new Error('No active modeling context')
    }

    if (state.matches('sketchSolveMode')) {
      kclManager.sendModelingEvent({ type: 'delete selected' })
      return
    }

    const segmentNodePaths = Object.keys(state.context.segmentOverlays)
    const selections = state.context.selectionRanges.graphSelections.filter(
      (selection) =>
        selection.codeRef &&
        segmentNodePaths.includes(JSON.stringify(selection.codeRef.pathToNode))
    )
    const orderedSelections = selections.slice().sort((a, b) => {
      const aStart = a.codeRef?.range?.[0] ?? 0
      const bStart = b.codeRef?.range?.[0] ?? 0
      return bStart - aStart
    })

    kclManager.sendModelingEvent({
      type: 'Delete segments',
      data: orderedSelections.flatMap((selection) =>
        selection.codeRef ? [selection.codeRef.pathToNode] : []
      ),
    })

    if (
      state.context.selectionRanges.graphSelections.length > selections.length
    ) {
      kclManager.sendModelingEvent({ type: 'Delete selection' })
    }
  }

  function resetView() {
    const kclManager = getExecutingEditor()
    if (!kclManager) {
      return new Error('No active modeling context')
    }

    return resetCameraPosition({
      sceneInfra: kclManager.sceneInfra,
      settingsActor: kclManager.systemDeps.settings,
    })
  }

  function toggleSnapToGrid() {
    const kclManager = getExecutingEditor()
    const settingsActor = kclManager?.systemDeps.settings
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

  function selectAllInCurrentSketchCommand() {
    const kclManager = getExecutingEditor()
    if (!kclManager) {
      return
    }

    const selection = selectAllInCurrentSketch(
      kclManager.artifactGraph,
      kclManager.sceneEntitiesManager
    )
    return sendModelingEvent({
      type: 'Set selection',
      data: { selectionType: 'completeSelection', selection },
    })
  }

  function reexecuteOrToastAutosaveBehavior() {
    const kclManager = getExecutingEditor()
    if (!kclManager) {
      return new Error('No active editor context')
    }

    const automaticallyRenderEnabled =
      getAutomaticallyRenderEnabledFromSettings(
        kclManager.systemDeps.settings.getSnapshot().context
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
      blockedWhenFollowing: true,
      displayName: 'Undo',
      scopes: FILE_AND_CODE_EDITOR_COMMAND_SCOPES,
      onSubmit: () => getExecutingEditor()?.undo(),
    }),
    createAppCommand({
      id: APP_COMMAND_IDS.editor.redo,
      blockedWhenFollowing: true,
      displayName: 'Redo',
      scopes: FILE_AND_CODE_EDITOR_COMMAND_SCOPES,
      onSubmit: () => getExecutingEditor()?.redo(),
    }),
    createAppCommand({
      id: APP_COMMAND_IDS.editor.format,
      blockedWhenFollowing: true,
      displayName: 'Format code',
      scopes: FILE_AND_CODE_EDITOR_COMMAND_SCOPES,
      onSubmit: () => {
        const kclManager = getExecutingEditor()
        return kclManager
          ?.format()
          .then(() => {
            if (getExecutingEditor() === kclManager)
              kclManager.editorView.focus()
          })
          .catch(reportRejection)
      },
    }),
    createAppCommand({
      id: APP_COMMAND_IDS.editor.convertToVariable,
      blockedWhenFollowing: true,
      displayName: 'Convert to variable',
      scopes: FILE_AND_CODE_EDITOR_COMMAND_SCOPES,
      onSubmit: () => getExecutingEditor()?.convertToVariable(),
    }),
    createAppCommand({
      id: APP_COMMAND_IDS.editor.render,
      blockedWhenFollowing: true,
      displayName: 'Render code',
      scopes: FILE_AND_CODE_EDITOR_COMMAND_SCOPES,
      onSubmit: reexecuteOrToastAutosaveBehavior,
    }),
    createAppCommand({
      id: APP_COMMAND_IDS.modeling.deleteSelection,
      blockedWhenFollowing: true,
      displayName: 'Delete selection',
      scopes: FILE_COMMAND_SCOPES,
      onSubmit: deleteSelection,
    }),
    createAppCommand({
      id: APP_COMMAND_IDS.modeling.centerCameraOnSelection,
      displayName: 'Center camera on selection',
      description: 'Center the camera on the current selection.',
      icon: 'camera',
      hideFromSearch: false,
      scopes: FILE_COMMAND_SCOPES,
      onSubmit: () => sendModelingEvent({ type: 'Center camera on selection' }),
    }),
    createAppCommand({
      id: APP_COMMAND_IDS.modeling.selectAllInCurrentSketch,
      displayName: 'Select all in current sketch',
      scopes: SKETCH_COMMAND_SCOPES,
      onSubmit: selectAllInCurrentSketchCommand,
    }),
    createAppCommand({
      id: APP_COMMAND_IDS.modeling.toggleSnapToGrid,
      blockedWhenFollowing: true,
      displayName: 'Toggle snap to grid',
      scopes: FILE_COMMAND_SCOPES,
      onSubmit: toggleSnapToGrid,
    }),
    createAppCommand({
      id: APP_COMMAND_IDS.view.reset,
      displayName: 'Reset view',
      description: 'Restore the default camera position and view.',
      icon: 'refresh',
      hideFromSearch: false,
      scopes: FILE_COMMAND_SCOPES,
      onSubmit: resetView,
    }),
    createAppCommand({
      id: APP_COMMAND_IDS.search.focusProjects,
      displayName: 'Focus project search',
      scopes: [HOME_COMMAND_SCOPE],
      onSubmit: () => {
        projectSearchFocusRequest.value += 1
      },
    }),
    createAppCommand({
      id: APP_COMMAND_IDS.search.focusSettings,
      displayName: 'Focus settings search',
      scopes: [SETTINGS_COMMAND_SCOPE],
      onSubmit: () => {
        settingsSearchFocusRequest.value += 1
      },
    }),
  ]
}
