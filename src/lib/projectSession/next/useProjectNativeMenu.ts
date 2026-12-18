import { DefaultLayoutPaneID as Pane } from '@src/lib/layout/configs/default'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import { useMenuListener } from '@src/hooks/useMenu'
import { selectCommand } from '@src/lib/commandUtils'
import { findHomeProjectByPath } from '@src/lib/homeProjects'
import { IMPORT_PROJECT_COMMAND } from '@src/lib/homeProjects/importProject'
import { ActionType, type ActionLibrary } from '@src/lib/layout/types'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { getProjectShellBasePath } from '@src/lib/projectSession/next/routePaths'
import type { ProjectShellInputs } from '@src/lib/projectSession/next/shellInputs'
import { buildDialogUrl, PATHS } from '@src/lib/routePaths'
import type { MenuLabels } from '@src/menu/channels'

const legacyPanes: Partial<Record<MenuLabels, Pane>> = {
  'View.Panes.Feature tree': Pane.FeatureTree,
  'View.Panes.KCL code': Pane.Code,
  'View.Panes.Project files': Pane.Files,
  'View.Panes.Variables': Pane.Variables,
  'View.Panes.Logs': Pane.Logs,
  'View.Panes.Zookeeper': Pane.Zookeeper,
}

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
  actions: ActionLibrary
) {
  useMenuListener(({ menuLabel }) => {
    if (
      session.signal.aborted ||
      inputs.projects.peek().currentSession.peek() !== session
    )
      return
    const legacy = legacyPanes[menuLabel]
    if (legacy && !inputs.workspaceShell.peek())
      return inputs.panes.peek()?.setOpen(legacy, true)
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
      'File.Add file to project': actions[ActionType.AddFile].execute,
      'File.Export project archive':
        actions[ActionType.ExportProjectArchive].execute,
      'File.Export current part': actions[ActionType.Export].execute,
      'Help.Command Palette...': actions[ActionType.CommandBar].execute,
      'View.Command Palette...': actions[ActionType.CommandBar].execute,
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
