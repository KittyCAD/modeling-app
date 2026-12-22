import { useSignals } from '@preact/signals-react/runtime'
import { useMenuListener } from '@src/hooks/useMenu'
import { BillingTransition } from '@src/lib/billing'
import { useApp } from '@src/lib/boot'
import { createRouteCommands } from '@src/lib/commandBarConfigs/routeCommandConfig'
import { selectCommand } from '@src/lib/commandUtils'
import { openSettings } from '@src/lib/settings/navigation'
import { markOnce } from '@src/lib/performance'
import { reportRejection } from '@src/lib/trap'
import type { WebContentSendPayload } from '@src/menu/channels'
import { HOME_COMMAND_SCOPE } from '@src/registry/contracts/commands'
import { keymapService } from '@src/registry/contracts/keymap'
import { projectSession } from '@src/registry/contracts/projectSession'
import { useEffect, useState } from 'react'
import { useHotkeys } from 'react-hotkeys-hook'
import { routerService } from '@src/registry/contracts/router'
import { useHomeLibraries } from '@src/lib/home/useHomeLibraries'
export function GlobalWorkspaceEffects() {
  useSignals()
  const app = useApp()
  const { auth, billing, commands, settings, registry } = app
  const keymap = registry.optional(keymapService)
  const settingsActor = settings.actor
  useEffect(() => {
    if (!keymap) {
      return
    }
    keymap.applyScope(HOME_COMMAND_SCOPE)
    return () => {
      keymap.removeScope(HOME_COMMAND_SCOPE)
    }
  }, [keymap])
  const router = registry.required(routerService)
  const [nativeFileMenuCreated, setNativeFileMenuCreated] = useState(false)
  const apiToken = auth.useToken()
  const session = registry.required(projectSession)
  const {
    selectedProjectLibrary,
    openCreateProjectCommand,
    openImportProjectCommand,
  } = useHomeLibraries()
  const selectedProjectLibraryId = selectedProjectLibrary?.id
  useEffect(() => {
    session.setCurrentProjectLibraryId(selectedProjectLibraryId)
    return () => {
      if (session.getCurrentProjectLibraryId() === selectedProjectLibraryId) {
        session.setCurrentProjectLibraryId(undefined)
      }
    }
  }, [session, selectedProjectLibraryId])
  useEffect(() => {
    const { RouteTelemetryCommand, RouteSettingsCommand } = createRouteCommands(
      router,
      [HOME_COMMAND_SCOPE]
    )
    commands.send({
      type: 'Add commands',
      data: {
        commands: [RouteTelemetryCommand, RouteSettingsCommand],
      },
    })
    return () => {
      commands.send({
        type: 'Remove commands',
        data: {
          commands: [RouteTelemetryCommand, RouteSettingsCommand],
        },
      })
    }
  }, [router, commands])

  // Only create the native file menus on desktop
  useEffect(() => {
    if (window.electron) {
      window.electron
        .createHomePageMenu()
        .then(() => {
          setNativeFileMenuCreated(true)
        })
        .catch(reportRejection)
    }
  }, [])
  useEffect(() => {
    billing.send({
      type: BillingTransition.Update,
      apiToken,
    })
  }, [apiToken, billing])
  // Menu listeners
  const cb = (data: WebContentSendPayload) => {
    if (data.menuLabel === 'File.Create project') {
      openCreateProjectCommand()
    } else if (data.menuLabel === 'File.Import project') {
      openImportProjectCommand()
    } else if (data.menuLabel === 'File.Open project') {
      selectCommand(commands, {
        groupId: 'projects',
        name: 'Open project',
      })
    } else if (data.menuLabel === 'Edit.Rename project') {
      selectCommand(commands, {
        groupId: 'projects',
        name: 'Rename project',
      })
    } else if (data.menuLabel === 'Edit.Delete project') {
      const currentProject = settingsActor.getSnapshot().context.currentProject
      selectCommand(commands, {
        groupId: 'projects',
        name: 'Delete project',
        argDefaultValues: {
          name: currentProject?.name,
        },
      })
    } else if (data.menuLabel === 'File.Import file from URL') {
      selectCommand(commands, {
        groupId: 'projects',
        name: 'Import file from URL',
      })
    } else if (data.menuLabel === 'File.Preferences.User settings') {
      void openSettings(router, { tab: 'user' })
    } else if (data.menuLabel === 'File.Preferences.Keybindings') {
      void openSettings(router, { tab: 'keybindings' })
    } else if (data.menuLabel === 'File.Preferences.User default units') {
      void openSettings(router, { tab: 'user', target: 'defaultUnit' })
    } else if (data.menuLabel === 'Edit.Change project directory') {
      void openSettings(router, { tab: 'user', target: 'libraries' })
    } else if (data.menuLabel === 'File.Sign out') {
      auth.send({
        type: 'Log out',
      })
    } else if (
      data.menuLabel === 'View.Command Palette...' ||
      data.menuLabel === 'Help.Command Palette...'
    ) {
      commands.send({
        type: 'Open',
      })
    } else if (data.menuLabel === 'File.Preferences.Theme') {
      selectCommand(commands, {
        groupId: 'settings',
        name: 'app.theme',
      })
    } else if (data.menuLabel === 'File.Add file to project') {
      selectCommand(commands, {
        name: 'add-kcl-file-to-project',
        groupId: 'application',
      })
    }
  }
  useMenuListener(cb)

  useEffect(() => {
    markOnce('code/didLoadHome')
  }, [])
  useHotkeys('backspace', (e) => {
    e.preventDefault()
  })
  return (
    <div
      className="contents"
      data-testid="native-file-menu"
      data-native-file-menu={nativeFileMenuCreated}
    />
  )
}
