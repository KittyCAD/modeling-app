import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import { useMenuListener } from '@src/hooks/useMenu'
import { selectCommand } from '@src/lib/commandUtils'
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
  useMenuListener(({ menuLabel }) => {
    if (
      session.signal.aborted ||
      inputs.projects.peek().currentSession.peek() !== session
    )
      return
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
