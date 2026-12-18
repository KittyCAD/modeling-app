import { Libraries, useLibrarySelection } from '@src/lib/home/Libraries'
import { homeWorkspaceFor } from '@src/lib/home/registry/workspace'
import { HomeWorkspace } from '@src/lib/home/HomeWorkspace'
import { HomeAppHeader } from '@src/routes/HomeAppHeader'
import { useSignals } from '@preact/signals-react/runtime'
import { ActionButton } from '@src/components/ActionButton'
import { Announcements } from '@src/components/Announcements'
import {
  defaultGlobalStatusBarItems,
  defaultLocalStatusBarItems,
} from '@src/components/StatusBar/defaultStatusBarItems'
import { StatusBar } from '@src/lib/statusBar/StatusBar'
import Tooltip from '@src/components/Tooltip'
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
import { IMPORT_PROJECT_COMMAND } from '@src/lib/homeProjects/importProject'
import { openExternalBrowserIfDesktop } from '@src/lib/openWindow'
import { PATHS } from '@src/lib/paths'
import { markOnce } from '@src/lib/performance'
import { reportRejection } from '@src/lib/trap'
import { withSiteBaseURL } from '@src/lib/withBaseURL'
import type { WebContentSendPayload } from '@src/menu/channels'
import { HOME_COMMAND_SCOPE } from '@src/registry/contracts/commands'
import { homeSidebarItemsFacet } from '@src/registry/contracts/homeSidebar'
import { keymapService } from '@src/registry/contracts/keymap'
import { projectSession } from '@src/registry/contracts/projectSession'
import {
  filterStatusBarItemsForScopes,
  statusBarGlobalItemsFacet,
  statusBarLocalItemsFacet,
} from '@src/lib/statusBar/registry/contract'
import {
  acceptOnboarding,
  needsToOnboard,
  onDismissOnboardingInvite,
  reportOnboardingStartFailure,
} from '@src/routes/Onboarding/utils'
import { useEffect, useMemo, useState } from 'react'
import { useHotkeys } from 'react-hotkeys-hook'
import {
  // eslint-disable-next-line zds/no-react-router-hooks -- URL-state migration: home navigation, library selection, and query-based sorting (useNavigate).
  useNavigate,
  // eslint-disable-next-line zds/no-react-router-hooks -- URL-state migration: home navigation, library selection, and query-based sorting (useParams).
  useParams,
  // eslint-disable-next-line zds/no-react-router-hooks -- URL-state migration: home navigation, library selection, and query-based sorting (useSearchParams).
  useSearchParams,
} from 'react-router-dom'

// This route only opens in the desktop context for now,
// as defined in Router.tsx, so we can use the desktop APIs and types.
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
  const userId = auth.useUser()?.id
  const homeSidebarItems = registry.observe(homeSidebarItemsFacet).value
  const settingsValues = settings.useSettings()
  const [searchParams, setSearchParams] = useSearchParams()
  const session = registry.required(projectSession)
  const { libraryId } = useParams()
  const selection = useLibrarySelection(libraryId)
  const {
    projectLibraries,
    selectedProjectLibrary,
    canCreateInLibrary,
    openCreateProjectCommand,
  } = selection
  const selectedProjectLibraryId = selectedProjectLibrary?.id
  const home = useMemo(() => homeWorkspaceFor(registry), [registry])
  const tabs = home.tabs.value
  const workspaceSelection = tabs?.selection.value
  const { query, setQuery } = home
  const sort = searchParams.get('sort_by') ?? 'modified:desc'
  const sidebarButtonClasses =
    'flex items-center p-2 gap-2 leading-tight border-transparent dark:border-transparent enabled:dark:border-transparent enabled:hover:border-primary/50 enabled:dark:hover:border-inherit active:border-primary dark:bg-transparent hover:bg-transparent'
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
        .createHomePageMenu(!!tabs)
        .then(() => {
          setNativeFileMenuCreated(true)
        })
        .catch(reportRejection)
    }
  }, [tabs])
  useEffect(() => {
    billing.send({
      type: BillingTransition.Update,
      apiToken,
    })
  }, [apiToken, billing])
  const autoUpdateDownloadProgress = autoUpdateDownloadProgressSignal.value
  const autoUpdateReady = autoUpdateReadySignal.value
  const onboardingStatus = settingsValues.app.onboardingStatus.current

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
  const openImportProjectCommand = () =>
    selectCommand(commands, {
      ...IMPORT_PROJECT_COMMAND,
      argDefaultValues:
        selectedProjectLibrary && canCreateInLibrary(selectedProjectLibrary)
          ? { libraryId: selectedProjectLibrary.id }
          : undefined,
    })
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
        welcome={
          <aside
            data-testid="home-sidebar"
            className={
              tabs
                ? 'flex min-h-full flex-col justify-between gap-6'
                : 'grid sm:grid-cols-2 lg:row-span-2 lg:mb-12 lg:flex flex-col justify-between'
            }
          >
            <ul className="flex flex-col">
              {needsToOnboard(onboardingStatus) && (
                <li className="flex group">
                  <ActionButton
                    Element="button"
                    onClick={() => {
                      void acceptOnboarding({
                        app,
                        onboardingStatus,
                        navigate,
                      }).catch(reportOnboardingStartFailure)
                    }}
                    className={`${sidebarButtonClasses} !text-primary flex-1`}
                    iconStart={{
                      icon: 'play',
                      bgClassName: '!bg-primary rounded-sm',
                      iconClassName: '!text-white',
                    }}
                    data-testid="home-tutorial-button"
                  >
                    {onboardingStatus === '' ? 'Start' : 'Continue'} tutorial
                  </ActionButton>
                  <ActionButton
                    Element="button"
                    onClick={() => onDismissOnboardingInvite(settingsActor)}
                    className={`${sidebarButtonClasses} hidden group-hover:flex flex-none ml-auto`}
                    iconStart={{
                      icon: 'close',
                      bgClassName: '!bg-transparent rounded-sm',
                    }}
                    data-testid="onboarding-dismiss"
                  >
                    <Tooltip>Dismiss tutorial</Tooltip>
                  </ActionButton>
                </li>
              )}
              <li className="contents">
                <ActionButton
                  Element="button"
                  onClick={openCreateProjectCommand}
                  className={sidebarButtonClasses}
                  iconStart={{
                    icon: 'plus',
                    bgClassName: '!bg-transparent rounded-sm',
                  }}
                  data-testid="home-new-file"
                >
                  Create project
                </ActionButton>
              </li>
              {projectLibraries.some(canCreateInLibrary) && (
                <li className="contents">
                  <ActionButton
                    Element="button"
                    tabIndex={0}
                    onClick={openImportProjectCommand}
                    className={sidebarButtonClasses}
                    iconStart={{
                      icon: 'importFolder',
                      bgClassName: '!bg-transparent rounded-sm',
                    }}
                  >
                    Import project
                  </ActionButton>
                </li>
              )}
              <li className="contents">
                <ActionButton
                  Element="button"
                  onClick={() =>
                    selectCommand(commands, {
                      groupId: 'application',
                      name: 'create-a-sample',
                      argDefaultValues: {
                        source: 'kcl-samples',
                        ...(selectedProjectLibrary
                          ? {
                              libraryId: selectedProjectLibrary.id,
                            }
                          : {}),
                      },
                    })
                  }
                  className={sidebarButtonClasses}
                  iconStart={{
                    icon: 'importFile',
                    bgClassName: '!bg-transparent rounded-sm',
                  }}
                  data-testid="home-create-from-sample"
                >
                  Create from a sample
                </ActionButton>
              </li>
            </ul>
            <ul className="flex flex-col">
              <li className="contents">
                <Announcements
                  token={apiToken}
                  suspendShortcuts={keymap?.suspendListening}
                  popupUserId={
                    location.pathname === PATHS.HOME &&
                    !query &&
                    commands.actor.getSnapshot().matches('Closed') &&
                    !needsToOnboard(onboardingStatus)
                      ? userId
                      : undefined
                  }
                />
              </li>
              {homeSidebarItems
                .filter((item) => item.isVisible?.() ?? true)
                .map(({ id, Component }) => (
                  <li key={id} className="contents">
                    <Component className={sidebarButtonClasses} />
                  </li>
                ))}
              <li className="contents">
                <ActionButton
                  Element="externalLink"
                  to={withSiteBaseURL('/account')}
                  onClick={openExternalBrowserIfDesktop(
                    withSiteBaseURL('/account')
                  )}
                  className={sidebarButtonClasses}
                  iconStart={{
                    icon: 'person',
                    bgClassName: '!bg-transparent rounded-sm',
                  }}
                  data-testid="home-account"
                >
                  View your account
                </ActionButton>
              </li>
              <li className="contents">
                <ActionButton
                  Element="externalLink"
                  to={withSiteBaseURL('/blog')}
                  onClick={openExternalBrowserIfDesktop(
                    withSiteBaseURL('/blog')
                  )}
                  className={sidebarButtonClasses}
                  iconStart={{
                    icon: 'glasses',
                    bgClassName: '!bg-transparent rounded-sm',
                  }}
                  data-testid="home-blog"
                >
                  Read the Zoo blog
                </ActionButton>
              </li>
            </ul>
          </aside>
        }
      >
        <Libraries
          selection={selection}
          sort={sort}
          query={query}
          setQuery={setQuery}
          setSearchParams={(params) => {
            const next = new URLSearchParams(searchParams)
            for (const [key, value] of Object.entries(params))
              next.set(key, value)
            setSearchParams(next)
          }}
        />
      </HomeWorkspace>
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
