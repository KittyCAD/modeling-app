import { selectCommand } from '@src/lib/commandUtils'
import type { ModelingSource } from '@src/lib/kcl/modeling/source'
import type { SceneInput } from '@src/lib/kcl/scene/controls'
import { AxisNames, EXPORT_PROJECT_ARCHIVE_COMMAND } from '@src/lib/constants'
import { findHomeProjectByPath } from '@src/lib/homeProjects'
import { IMPORT_PROJECT_COMMAND } from '@src/lib/homeProjects/importProject'
import { PATHS } from '@src/lib/paths'
import type { Project } from '@src/lib/project'
import type { HomeProjectEntry } from '@src/registry/contracts/homeProjects'
import type { SettingsType } from '@src/lib/settings/initialSettings'
import { reportRejection } from '@src/lib/trap'
import { activeFocusIsInput } from '@src/lib/utils'
import type { authMachine } from '@src/machines/authMachine'
import type { commandBarMachine } from '@src/machines/commandBarMachine'
import type { SettingsActorType } from '@src/machines/settingsMachine'
import type { WebContentSendPayload } from '@src/menu/channels'
import type { NavigateFunction } from 'react-router-dom'
import type { ActorRefFrom } from 'xstate'

export function modelingMenuCallbackMostActions({
  settings,
  navigate,
  filePath,
  authActor,
  commandBarActor,
  currentProject,
  kclManager,
  settingsActor,
  getHomeProjectEntries,
}: {
  settings: SettingsType
  navigate: NavigateFunction
  filePath: string | undefined
  authActor: ActorRefFrom<typeof authMachine>
  commandBarActor: ActorRefFrom<typeof commandBarMachine>
  currentProject?: Project
  kclManager: Pick<SceneInput, 'sceneInfra'> & {
    source: Pick<ModelingSource, 'redo' | 'undo'>
  }
  settingsActor: SettingsActorType
  getHomeProjectEntries: () => readonly HomeProjectEntry[]
}) {
  // Menu listeners
  const cb = (data: WebContentSendPayload) => {
    if (data.menuLabel === 'File.Create project') {
      selectCommand(commandBarActor, {
        groupId: 'projects',
        name: 'Create project',
        argDefaultValues: {
          name: settings.projects.defaultProjectName.current,
        },
      })
    } else if (data.menuLabel === 'File.Import project') {
      selectCommand(commandBarActor, IMPORT_PROJECT_COMMAND)
    } else if (data.menuLabel === 'File.Duplicate project') {
      if (!currentProject) {
        return
      }
      const project = findHomeProjectByPath(
        getHomeProjectEntries(),
        currentProject.path
      )
      selectCommand(commandBarActor, {
        groupId: 'projects',
        name: 'Duplicate project',
        argDefaultValues: project ? { project: project.id } : undefined,
      })
    } else if (data.menuLabel === 'File.Open project') {
      selectCommand(commandBarActor, {
        groupId: 'projects',
        name: 'Open project',
      })
    } else if (data.menuLabel === 'Edit.Rename project') {
      const project = currentProject
        ? findHomeProjectByPath(getHomeProjectEntries(), currentProject.path)
        : undefined
      selectCommand(commandBarActor, {
        groupId: 'projects',
        name: 'Rename project',
        argDefaultValues: project ? { oldName: project.id } : undefined,
      })
    } else if (data.menuLabel === 'Edit.Delete project') {
      const currentProject = settingsActor.getSnapshot().context.currentProject
      selectCommand(commandBarActor, {
        groupId: 'projects',
        name: 'Delete project',
        argDefaultValues: {
          name: currentProject?.name,
        },
      })
    } else if (data.menuLabel === 'File.Preferences.User settings') {
      if (!filePath) {
        console.warn('filePath is undefined')
        return
      }
      void navigate(filePath + PATHS.SETTINGS_USER)
    } else if (data.menuLabel === 'File.Preferences.Keybindings') {
      if (!filePath) {
        console.warn('filePath is undefined')
        return
      }
      void navigate(filePath + PATHS.SETTINGS_KEYBINDINGS)
    } else if (data.menuLabel === 'Edit.Change project directory') {
      if (!filePath) {
        console.warn('filePath is undefined')
        return
      }
      void navigate(filePath + PATHS.SETTINGS_USER + '#libraries')
    } else if (data.menuLabel === 'File.Preferences.Project settings') {
      if (!filePath) {
        console.warn('filePath is undefined')
        return
      }
      void navigate(filePath + PATHS.SETTINGS_PROJECT)
    } else if (data.menuLabel === 'File.Sign out') {
      authActor.send({ type: 'Log out' })
    } else if (
      data.menuLabel === 'View.Command Palette...' ||
      data.menuLabel === 'Help.Command Palette...'
    ) {
      commandBarActor.send({ type: 'Open' })
    } else if (data.menuLabel === 'File.Preferences.Theme') {
      selectCommand(commandBarActor, {
        groupId: 'settings',
        name: 'app.theme',
      })
    } else if (data.menuLabel === 'File.Preferences.User default units') {
      if (!filePath) {
        console.warn('filePath is undefined')
        return
      }
      void navigate(filePath + PATHS.SETTINGS_USER + '#defaultUnit')
    } else if (data.menuLabel === 'File.Add file to project') {
      const currentProject = settingsActor.getSnapshot().context.currentProject
      selectCommand(commandBarActor, {
        name: 'add-kcl-file-to-project',
        groupId: 'application',
        argDefaultValues: {
          method: 'existingProject',
          projectName: currentProject?.name,
        },
      })
    } else if (data.menuLabel === 'File.Export current part') {
      selectCommand(commandBarActor, {
        groupId: 'modeling',
        name: 'Export',
      })
    } else if (data.menuLabel === 'File.Export project archive') {
      selectCommand(commandBarActor, EXPORT_PROJECT_ARCHIVE_COMMAND)
    } else if (data.menuLabel === 'File.Create new file') {
      // NO OP. A safe command bar create new file is not implemented yet.
    } else if (data.menuLabel === 'Edit.Edit parameter') {
      selectCommand(commandBarActor, {
        name: 'parameter.edit',
        groupId: 'code',
      })
    } else if (data.menuLabel === 'Edit.Format code') {
      selectCommand(commandBarActor, { name: 'format-code', groupId: 'code' })
    } else if (data.menuLabel === 'Edit.Undo') {
      if (activeFocusIsInput()) {
        document.execCommand('undo')
        // Cleaner, but can't import 'electron' to this file:
        // webContents.getFocusedWebContents()?.undo()
      } else {
        kclManager.source.undo()
      }
    } else if (data.menuLabel === 'Edit.Redo') {
      if (activeFocusIsInput()) {
        document.execCommand('redo')
      } else {
        kclManager.source.redo()
      }
    } else if (data.menuLabel === 'View.Orthographic view') {
      settingsActor.send({
        type: 'set.modeling.cameraProjection',
        data: {
          level: 'user',
          value: 'orthographic',
        },
      })
    } else if (data.menuLabel === 'View.Perspective view') {
      settingsActor.send({
        type: 'set.modeling.cameraProjection',
        data: {
          level: 'user',
          value: 'perspective',
        },
      })
    } else if (data.menuLabel === 'View.Standard views.Right view') {
      kclManager.sceneInfra.camControls
        .updateCameraToAxis(AxisNames.X)
        .catch(reportRejection)
    } else if (data.menuLabel === 'View.Standard views.Back view') {
      kclManager.sceneInfra.camControls
        .updateCameraToAxis(AxisNames.Y)
        .catch(reportRejection)
    } else if (data.menuLabel === 'View.Standard views.Top view') {
      kclManager.sceneInfra.camControls
        .updateCameraToAxis(AxisNames.Z)
        .catch(reportRejection)
    } else if (data.menuLabel === 'View.Standard views.Left view') {
      kclManager.sceneInfra.camControls
        .updateCameraToAxis(AxisNames.NEG_X)
        .catch(reportRejection)
    } else if (data.menuLabel === 'View.Standard views.Front view') {
      kclManager.sceneInfra.camControls
        .updateCameraToAxis(AxisNames.NEG_Y)
        .catch(reportRejection)
    } else if (data.menuLabel === 'View.Standard views.Bottom view') {
      kclManager.sceneInfra.camControls
        .updateCameraToAxis(AxisNames.NEG_Z)
        .catch(reportRejection)
    } else if (data.menuLabel === 'View.Standard views.Reset view') {
      kclManager.sceneInfra.camControls
        .resetCameraPosition()
        .catch(reportRejection)
    } else if (
      data.menuLabel === 'View.Standard views.Center view on selection'
    ) {
      kclManager.sceneInfra.camControls
        .centerOnSelection()
        .catch(reportRejection)
    } else if (data.menuLabel === 'View.Named views.Create named view') {
      selectCommand(commandBarActor, {
        name: 'Create named view',
        groupId: 'namedViews',
      })
    } else if (data.menuLabel === 'View.Named views.Load named view') {
      selectCommand(commandBarActor, {
        name: 'Load named view',
        groupId: 'namedViews',
      })
    } else if (data.menuLabel === 'View.Named views.Delete named view') {
      selectCommand(commandBarActor, {
        name: 'Delete named view',
        groupId: 'namedViews',
      })
    } else if (data.menuLabel === 'Design.Create an offset plane') {
      selectCommand(commandBarActor, {
        name: 'Offset plane',
        groupId: 'modeling',
      })
    } else if (data.menuLabel === 'Design.Create a helix') {
      selectCommand(commandBarActor, { name: 'Helix', groupId: 'modeling' })
    } else if (data.menuLabel === 'Design.Create a parameter') {
      selectCommand(commandBarActor, {
        name: 'parameter.create',
        groupId: 'code',
      })
    } else if (data.menuLabel === 'Design.Create an additive feature.Extrude') {
      selectCommand(commandBarActor, { name: 'Extrude', groupId: 'modeling' })
    } else if (data.menuLabel === 'Design.Create an additive feature.Revolve') {
      selectCommand(commandBarActor, { name: 'Revolve', groupId: 'modeling' })
    } else if (data.menuLabel === 'Design.Create an additive feature.Sweep') {
      selectCommand(commandBarActor, { name: 'Sweep', groupId: 'modeling' })
    } else if (data.menuLabel === 'Design.Create an additive feature.Loft') {
      selectCommand(commandBarActor, { name: 'Loft', groupId: 'modeling' })
    } else if (data.menuLabel === 'Design.Apply modification feature.Fillet') {
      selectCommand(commandBarActor, { name: 'Fillet', groupId: 'modeling' })
    } else if (data.menuLabel === 'Design.Apply modification feature.Chamfer') {
      selectCommand(commandBarActor, { name: 'Chamfer', groupId: 'modeling' })
    } else if (data.menuLabel === 'Design.Apply modification feature.Shell') {
      selectCommand(commandBarActor, { name: 'Shell', groupId: 'modeling' })
    } else if (data.menuLabel === 'Design.Insert from project file') {
      selectCommand(commandBarActor, {
        groupId: 'code',
        name: 'Import',
      })
    }
  }
  return cb
}
