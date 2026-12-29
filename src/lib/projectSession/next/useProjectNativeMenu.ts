import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import { useMenuListener } from '@src/hooks/useMenu'
import { selectCommand } from '@src/lib/commandUtils'
import { findHomeProjectByPath } from '@src/lib/homeProjects'
import { IMPORT_PROJECT_COMMAND } from '@src/lib/homeProjects/importProject'
import toast from 'react-hot-toast'
import {
  PROJECT_IMPORT_COMMAND,
  PROJECT_ARCHIVE_COMMAND,
} from '@src/lib/projectSession/registry/menuCommands'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { useStepConversionCommand } from '@src/lib/zookeeper/stepConversion'
import { selectedShell } from '@src/lib/navigation/selection'
import type { WorkspaceShellInputs } from '@src/lib/workspaces/registry/shellInputs'
import {
  openSettingsFromMenu,
  settingsMenuSections,
} from '@src/lib/settings/menu'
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
  inputs: Omit<WorkspaceShellInputs, 'session'>,
  session: OpenProjectSession,
  active: EditorAreaGroup | undefined
) {
  const isCurrent = () =>
    !session.signal.aborted &&
    inputs.projects.peek().currentSession.peek() === session
  const convertStep = useStepConversionCommand(
    inputs.commands.value,
    () => inputs.auth.peek(),
    () => {
      if (!isCurrent()) return
      if (!session.project.peek().metadata.readWriteAccess) {
        toast.error(
          'Make an editable copy of this project to convert STEP files.'
        )
        return
      }
      const chat = inputs.conversation.prompts.peek()?.forProject(session)
      if (!chat) {
        toast.error('Zookeeper is unavailable in this project.')
        return
      }
      const tab = inputs.tabs.peek()?.activeId.peek()
      return {
        signal: session.signal,
        isCurrent: () =>
          isCurrent() &&
          session.project.peek().metadata.readWriteAccess &&
          inputs.tabs.peek()?.activeId.peek() === tab,
        start: async (text, file) => {
          const controller = inputs.conversation.connections
            .peek()
            ?.forPath(session.project.peek().contents.path)
          if (!controller)
            return Promise.reject(
              new Error('Zookeeper is unavailable in this project.')
            )
          const problem = chat.reveal()
          if (problem) return Promise.reject(problem)
          const mode = inputs.settings.peek().current.peek().app.zookeeperMode
          const homeMode =
            inputs.tabs.peek()?.selection.peek()?.workspace.id ===
            'home.preview'
              ? inputs.conversation.homeReasoning.peek()
              : undefined
          await controller.startConversation({
            text,
            mode: homeMode ?? mode.project ?? mode.user,
            attachments: [file],
          })
          return true
        },
      }
    }
  )
  useMenuListener(({ menuLabel }) => {
    if (!isCurrent()) return
    const native = inputs.projectMenu
      .peek()
      .find((item) => item.native?.label === menuLabel)?.native
    if (native) {
      const reason = native.run(session)
      if (reason) toast.error(reason)
      return
    }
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
    const section = settingsMenuSections[menuLabel]
    if (section && menuLabel !== 'Edit.Change project directory') {
      const router = inputs.router.peek()
      if (!router) return
      if (!selectedShell(router)?.project) return
      return openSettingsFromMenu(router, section)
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
      'File.Convert': convertStep,
      'File.Export project archive': () =>
        selectCommand(commands.actor, PROJECT_ARCHIVE_COMMAND),
      'Help.Command Palette...': () => commands.send({ type: 'Open' }),
      'View.Command Palette...': () => commands.send({ type: 'Open' }),
      'File.Preferences.Theme': () =>
        selectCommand(commands.actor, {
          groupId: 'settings',
          name: 'app.theme',
        }),
      'File.Sign out': () => inputs.auth.peek()?.send({ type: 'Log out' }),
    }
    items[menuLabel]?.()
  })
  return convertStep
}
