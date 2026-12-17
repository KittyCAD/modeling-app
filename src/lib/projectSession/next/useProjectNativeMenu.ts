import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import { useMenuListener } from '@src/hooks/useMenu'
import { selectCommand } from '@src/lib/commandUtils'
import { isStepFile } from '@src/lib/fileExtensions'
import { findHomeProjectByPath } from '@src/lib/homeProjects'
import { IMPORT_PROJECT_COMMAND } from '@src/lib/homeProjects/importProject'
import type { ModelExportTarget } from '@src/lib/kcl/modeling/modelExportActions'
import {
  PROJECT_IMPORT_COMMAND,
  PROJECT_ARCHIVE_COMMAND,
} from '@src/lib/projectSession/registry/menuCommands'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { getProjectShellBasePath } from '@src/lib/projectSession/next/routePaths'
import type { ProjectShellInputs } from '@src/lib/projectSession/next/shellInputs'
import { buildDialogUrl, PATHS } from '@src/lib/routePaths'
import { trap } from '@src/lib/trap'
import type { MenuLabels } from '@src/menu/channels'

const paneItems: Partial<Record<MenuLabels, string>> = {
  'View.Panes.Feature tree': 'kcl.feature-tree',
  'View.Panes.KCL code': 'editors.code',
  'View.Panes.Project files': 'files',
  'View.Panes.Variables': 'kcl.variables',
  'View.Panes.Logs': 'kcl.logs',
  'View.Panes.Zookeeper': 'ttc',
}

/** Electron dispatches to the chosen window. Resolve the action against that window's opening. */
export function useProjectNativeMenu(
  inputs: Omit<ProjectShellInputs, 'session'>,
  session: OpenProjectSession,
  active: EditorAreaGroup | undefined,
  target: ModelExportTarget | undefined
) {
  const isCurrent = () =>
    !session.signal.aborted &&
    inputs.projects.peek().currentSession.peek() === session
  const convert = async () => {
    const electron = window.electron
    if (!electron) return
    const { canceled, filePaths } = await electron.open({
      properties: ['openFile'],
      filters: [{ name: 'STEP', extensions: ['step', 'stp'] }],
    })
    if (canceled || !filePaths[0] || !isCurrent()) return
    const path = filePaths[0]
    const name = electron.path.basename(path)
    if (!isStepFile(name))
      return Promise.reject(new Error('Choose a STEP or STP file.'))
    const bytes = await electron.readFile(path)
    if (!isCurrent()) return
    const controller = inputs.conversation.connections
      .peek()
      ?.forPath(session.project.peek().contents.path)
    const pane = inputs.areas
      .peek()
      .find((area) => area.id === paneItems['View.Panes.Zookeeper'])
    if (!controller || !pane)
      return Promise.reject(
        new Error('Zookeeper is unavailable in this project.')
      )
    inputs.visibility.peek()?.setOpen(pane, true)
    const mode = inputs.settings.peek().current.peek().app.zookeeperMode
    await controller.startConversation({
      text: 'Reconstruct the attached STEP file as editable, parametric KCL. Preserve existing work.',
      mode: mode.project ?? mode.user,
      attachments: [
        new File([new Uint8Array(bytes)], name, { type: 'model/step' }),
      ],
    })
  }

  useMenuListener(({ menuLabel }) => {
    if (!isCurrent()) return
    const pane = paneItems[menuLabel]
    if (pane) {
      const area = inputs.areas.peek().find((area) => area.id === pane)
      if (!area) return
      if (
        area.scope === 'file' &&
        (!active ||
          !inputs.editors
            .peek()
            .areaState(active)
            .peek()
            .available.some((item) => item.id === pane))
      )
        return
      return inputs.visibility.peek()?.setOpen(area, true)
    }
    const commands = inputs.commands.peek()
    const settings = (tab: 'user' | 'project' | 'keybindings', hash = '') => {
      const router = inputs.router.peek()
      if (!router) return
      const location = router.location.peek()
      const base = getProjectShellBasePath(location.pathname)
      if (!base) return
      void router.navigate(
        buildDialogUrl(base, PATHS.SETTINGS, location.search, tab) + hash
      )
    }
    const items: Partial<Record<MenuLabels, () => void>> = {
      'File.Duplicate project': () => {
        const project = findHomeProjectByPath(
          inputs.homeProjects.peek(),
          session.project.peek().contents.path
        )
        selectCommand(commands.actor, {
          groupId: 'projects',
          name: 'Duplicate project',
          argDefaultValues: project ? { project: project.id } : undefined,
        })
      },
      'File.Create project': () =>
        selectCommand(commands.actor, {
          groupId: 'projects',
          name: 'Create project',
          argDefaultValues: {
            name: inputs.settings.peek().current.peek().projects
              .defaultProjectName.current,
          },
        }),
      'File.Open project': () =>
        selectCommand(commands.actor, {
          groupId: 'projects',
          name: 'Open project',
        }),
      'File.Import project': () =>
        selectCommand(commands.actor, IMPORT_PROJECT_COMMAND),
      'File.Add file to project': () =>
        selectCommand(commands.actor, PROJECT_IMPORT_COMMAND),
      'File.Convert': () => void convert().catch(trap),
      'File.Export project archive': () =>
        selectCommand(commands.actor, PROJECT_ARCHIVE_COMMAND),
      'File.Export current part': () => {
        const command = target?.prepare('Export')
        if (!command) return
        commands.send({ type: 'Open' })
        commands.send({ type: 'Select command', data: { command } })
      },
      'Help.Command Palette...': () => commands.send({ type: 'Open' }),
      'View.Command Palette...': () => commands.send({ type: 'Open' }),
      'File.Preferences.Theme': () =>
        selectCommand(commands.actor, {
          groupId: 'settings',
          name: 'app.theme',
        }),
      'File.Preferences.Keybindings': () => settings('keybindings'),
      'File.Preferences.Project settings': () => settings('project'),
      'File.Preferences.User settings': () => settings('user'),
      'File.Preferences.User default units': () =>
        settings('user', '#defaultUnit'),
      'File.Sign out': () => inputs.auth.peek()?.send({ type: 'Log out' }),
    }
    items[menuLabel]?.()
  })
}
