import { payments } from '@kittycad/lib'
import { useRef } from 'react'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import { useMenuListener } from '@src/hooks/useMenu'
import { selectCommand } from '@src/lib/commandUtils'
import { isStepFile } from '@src/lib/fileExtensions'
import { findHomeProjectByPath } from '@src/lib/homeProjects'
import { IMPORT_PROJECT_COMMAND } from '@src/lib/homeProjects/importProject'
import { createKCClient, kcCall } from '@src/lib/kcClient'
import toast from 'react-hot-toast'
import {
  PROJECT_IMPORT_COMMAND,
  PROJECT_ARCHIVE_COMMAND,
} from '@src/lib/projectSession/registry/menuCommands'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import {
  confirmStepConversion,
  rememberStepConversion,
  suggestStepUpgrade,
} from '@src/lib/projectSession/next/ConfirmStepConversion'
import { selectedShell } from '@src/lib/navigation/selection'
import type { WorkspaceShellInputs } from '@src/lib/workspaces/registry/shellInputs'
import {
  openSettingsFromMenu,
  settingsMenuSections,
} from '@src/lib/settings/menu'
import { isErr, trap } from '@src/lib/trap'
import type { MenuLabels } from '@src/menu/channels'

const paneItems: Partial<Record<MenuLabels, string>> = {
  'View.Panes.Feature tree': 'kcl.feature-tree',
  'View.Panes.KCL code': 'editors.code',
  'View.Panes.Project files': 'files',
  'View.Panes.Variables': 'kcl.variables',
  'View.Panes.Logs': 'kcl.logs',
  'View.Panes.Zookeeper': 'ttc',
}

// Match ZooKeeper's execution_plan_enabled, including Enterprise Free.
const stepPlans = new Set(['pro', 'team', 'enterprise', 'enterprise-free'])

/** Electron dispatches to the chosen window. Resolve the action against that window's opening. */
export function useProjectNativeMenu(
  inputs: Omit<WorkspaceShellInputs, 'session'>,
  session: OpenProjectSession,
  active: EditorAreaGroup | undefined
) {
  const converting = useRef(false)
  const isCurrent = () =>
    !session.signal.aborted &&
    inputs.projects.peek().currentSession.peek() === session
  const convert = async () => {
    const electron = window.electron
    if (!electron) return
    const auth = inputs.auth.peek()
    const accountId = auth?.user.peek()?.id
    const token = auth?.token.peek()
    if (!accountId || !token)
      return Promise.reject(new Error('Sign in to convert STEP files.'))
    const isCurrentConversion = () =>
      isCurrent() &&
      inputs.auth.peek()?.user.peek()?.id === accountId &&
      inputs.auth.peek()?.token.peek() === token
    const client = createKCClient(token, undefined, {
      signal: session.signal,
      cache: 'no-store',
    })
    const subscription = await kcCall(() =>
      payments.get_user_subscription({ client })
    )
    if (!isCurrentConversion()) return
    const plan = isErr(subscription)
      ? undefined
      : subscription?.modeling_app?.name
    if (plan === 'free') return suggestStepUpgrade()
    if (!plan || !stepPlans.has(plan))
      return Promise.reject(
        new Error('Could not verify your plan. Try File > Convert again.')
      )
    const { canceled, filePaths } = await electron.open({
      properties: ['openFile'],
      filters: [{ name: 'STEP', extensions: ['step', 'stp'] }],
    })
    if (canceled || !filePaths[0] || !isCurrentConversion()) return
    const path = filePaths[0]
    const name = electron.path.basename(path)
    if (!isStepFile(name))
      return Promise.reject(new Error('Choose a STEP or STP file.'))
    const choice = await confirmStepConversion(name, accountId)
    if (
      !isCurrentConversion() ||
      (choice !== 'confirm' && choice !== 'remember')
    )
      return
    const bytes = await electron.readFile(path)
    if (!isCurrentConversion()) return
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
    if (choice === 'remember') rememberStepConversion(accountId)
  }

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
      'File.Convert': () => {
        if (converting.current) return
        converting.current = true
        void convert()
          .finally(() => {
            converting.current = false
          })
          .catch(trap)
      },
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
}
