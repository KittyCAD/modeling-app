import { homeWorkspaceFor } from '@src/lib/home/registry/workspace'
import { HomeWorkspace } from '@src/lib/home/HomeWorkspace'
import { HomeAppHeader } from '@src/routes/HomeAppHeader'
import { useSignals } from '@preact/signals-react/runtime'
import {
  defaultGlobalStatusBarItems,
  defaultLocalStatusBarItems,
} from '@src/components/StatusBar/defaultStatusBarItems'
import { StatusBar } from '@src/lib/statusBar/StatusBar'
import { useMenuListener } from '@src/hooks/useMenu'
import { useQueryParamEffects } from '@src/hooks/useQueryParamEffects'
import {
  autoUpdateDownloadProgressSignal,
  autoUpdateReadySignal,
} from '@src/lib/autoUpdate'
import { BillingTransition } from '@src/lib/billing'
import { useApp } from '@src/lib/boot'
import { createRouteCommands } from '@src/lib/commandBarConfigs/routeCommandConfig'
import { selectCommand } from '@src/lib/commandUtils'
import { PATHS } from '@src/lib/paths'
import { markOnce } from '@src/lib/performance'
import { reportRejection } from '@src/lib/trap'
import type { WebContentSendPayload } from '@src/menu/channels'
import { HOME_COMMAND_SCOPE } from '@src/registry/contracts/commands'
import { keymapService } from '@src/registry/contracts/keymap'
import { projectSession } from '@src/registry/contracts/projectSession'
import {
  filterStatusBarItemsForScopes,
  statusBarGlobalItemsFacet,
  statusBarLocalItemsFacet,
} from '@src/lib/statusBar/registry/contract'
import { useEffect, useMemo, useState } from 'react'
import { useHotkeys } from 'react-hotkeys-hook'
// eslint-disable-next-line zds/no-react-router-hooks -- URL-state migration: home navigation, library selection, and query-based sorting (useNavigate).
import { useNavigate } from 'react-router-dom'
import { useHomeLibraries } from '@src/lib/home/useHomeLibraries'
const Home = () => {
  useSignals()
  const app = useApp()
  const { auth, billing, commands, settings, registry } = app
  const keymap = registry.optional(keymapService)
  const settingsActor = settings.actor
  useQueryParamEffects()
  useEffect(() => {
    if (!keymap) {
      return
    }
    keymap.applyScope(HOME_COMMAND_SCOPE)
    return () => {
      keymap.removeScope(HOME_COMMAND_SCOPE)
    }
  }, [keymap])
  const navigate = useNavigate()
  const [nativeFileMenuCreated, setNativeFileMenuCreated] = useState(false)
  const apiToken = auth.useToken()
  const session = registry.required(projectSession)
  const {
    selectedProjectLibrary,
    openCreateProjectCommand,
    openImportProjectCommand,
  } = useHomeLibraries()
  const selectedProjectLibraryId = selectedProjectLibrary?.id
  const home = useMemo(() => homeWorkspaceFor(registry), [registry])
  const tabs = home.tabs.value
  const workspaceSelection = tabs?.selection.value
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
      navigate,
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
  }, [navigate, commands])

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
  const autoUpdateDownloadProgress = autoUpdateDownloadProgressSignal.value
  const autoUpdateReady = autoUpdateReadySignal.value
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
      void navigate(PATHS.HOME + PATHS.SETTINGS)
    } else if (data.menuLabel === 'File.Preferences.Keybindings') {
      void navigate(PATHS.HOME + PATHS.SETTINGS_KEYBINDINGS)
    } else if (data.menuLabel === 'File.Preferences.User default units') {
      void navigate(`${PATHS.HOME}${PATHS.SETTINGS_USER}#defaultUnit`)
    } else if (data.menuLabel === 'Edit.Change project directory') {
      void navigate(`${PATHS.HOME}${PATHS.SETTINGS_USER}#libraries`)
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
      className="relative flex flex-col items-stretch h-screen w-screen overflow-hidden"
      data-testid="native-file-menu"
      data-native-file-menu={nativeFileMenuCreated}
    >
      <HomeWorkspace
        controller={home}
        header={<HomeAppHeader registry={registry} />}
      />
      <StatusBar
        workspace={
          workspaceSelection?.arrangement
            ? {
                tabId: workspaceSelection.tabId,
                arrangement: workspaceSelection.arrangement,
                areas: home.areas.value,
                companions: home.companions.value,
              }
            : undefined
        }
        globalItems={[
          ...defaultGlobalStatusBarItems({
            autoUpdateDownloadProgress,
            autoUpdateReady,
            onRestartToUpdate: () => {
              window.electron?.appRestart()
            },
          }),
          ...filterStatusBarItemsForScopes(
            registry.observe(statusBarGlobalItemsFacet).value,
            ['home']
          ),
        ]}
        localItems={[
          ...filterStatusBarItemsForScopes(
            registry.observe(statusBarLocalItemsFacet).value,
            ['home']
          ),
          ...defaultLocalStatusBarItems,
        ]}
      />
    </div>
  )
}
export default Home
