import { useSelector } from '@xstate/react'
import { LatestAnnouncementPopup } from '@src/components/Announcements'
import { librarySearch } from '@src/lib/home/librarySearch'
import { libraryView } from '@src/lib/workspaces/presets'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { StartupPrompt } from '@src/lib/home/HomeInvitation'
import { useSignals } from '@preact/signals-react/runtime'
import { useMenuListener } from '@src/hooks/useMenu'
import { useApp } from '@src/lib/boot'
import { createRouteCommands } from '@src/lib/commandBarConfigs/routeCommandConfig'
import { selectCommand } from '@src/lib/commandUtils'
import {
  openSettingsFromMenu,
  settingsMenuSections,
} from '@src/lib/settings/menu'
import { markOnce } from '@src/lib/performance'
import { reportRejection } from '@src/lib/trap'
import type { WebContentSendPayload } from '@src/menu/channels'
import { HOME_COMMAND_SCOPE } from '@src/registry/contracts/commands'
import { keymapService } from '@src/registry/contracts/keymap'
import { projectSession } from '@src/registry/contracts/projectSession'
import { useEffect, useMemo, useState } from 'react'
import { useHotkeys } from 'react-hotkeys-hook'
import { routerService } from '@src/lib/navigation/registry/contract'
import { useHomeLibraries } from '@src/lib/home/useHomeLibraries'
import { posix } from '@chainner/node-path'
import toast from 'react-hot-toast'
import { useStepConversionCommand } from '@src/lib/zookeeper/stepConversion'
import { useNewProjectChat } from '@src/lib/zookeeper/components/useNewProjectChat'
import { homeComposerPrompts } from '@src/lib/zookeeper/registry/composer'

export function GlobalWorkspaceEffects() {
  useSignals()
  const app = useApp()
  const { auth, commands, settings, registry } = app
  const { start: startProject } = useNewProjectChat({ onError: toast.error })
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
  const convertStep = useStepConversionCommand(
    commands,
    () => auth,
    () => {
      const from = router.selection.peek()
      return {
        isCurrent: () => router.selection.peek() === from,
        start(text, file) {
          const mode =
            registry.optional(homeComposerPrompts)?.reasoning.peek() ??
            settings.current.peek().app.zookeeperMode.user
          return startProject(text, mode, [file], posix.parse(file.name).name)
        },
      }
    }
  )
  const [nativeFileMenuCreated, setNativeFileMenuCreated] = useState(false)
  const session = registry.required(projectSession)
  const {
    navigation,
    selectedProjectLibrary,
    openCreateProjectCommand,
    openImportProjectCommand,
  } = useHomeLibraries()
  const workspace =
    registry.required(workspaceTabsService).selection.value?.workspace.id
  const search = useMemo(() => librarySearch(registry), [registry])
  const commandsClosed = useSelector(commands.actor, (state) =>
    state.matches('Closed')
  )
  const userId = auth.useUser()?.id
  const showPopup =
    navigation.dashboard &&
    commandsClosed &&
    (workspace === 'home.dashboard' ||
      (workspace === libraryView.id && !search.query))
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
  // Menu listeners
  const cb = (data: WebContentSendPayload) => {
    const section = settingsMenuSections[data.menuLabel]
    if (section && section.tab !== 'project')
      return openSettingsFromMenu(router, section)
    if (data.menuLabel === 'File.Create project') {
      openCreateProjectCommand()
    } else if (data.menuLabel === 'File.Convert') {
      convertStep()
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
    >
      <StartupPrompt />
      {showPopup && userId && (
        <LatestAnnouncementPopup
          userId={userId}
          suspendShortcuts={keymap?.suspendListening}
        />
      )}
    </div>
  )
}
