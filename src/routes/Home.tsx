import { LibraryNavigation } from '@src/lib/home/LibraryNavigation'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { legacyHome, libraryView } from '@src/lib/workspaces/presets'
import { HomeWorkspace } from '@src/lib/workspaces/WorkspaceHost'
import { HomeAppHeader } from '@src/routes/HomeAppHeader'
import { useSignals } from '@preact/signals-react/runtime'
import { ActionButton } from '@src/components/ActionButton'
import { Announcements } from '@src/components/Announcements'
import { useNetworkMachineStatus } from '@src/components/NetworkMachineIndicator'
import { useProjectSearch } from '@src/components/ProjectSearchBar'
import { Spinner } from '@src/components/Spinner'
import {
  defaultGlobalStatusBarItems,
  defaultLocalStatusBarItems,
} from '@src/components/StatusBar/defaultStatusBarItems'
import { StatusBar } from '@src/components/StatusBar/StatusBar'
import Tooltip from '@src/components/Tooltip'
import { useMenuListener } from '@src/hooks/useMenu'
import {
  type ProjectStatus,
  useProjectStatuses,
} from '@src/hooks/useProjectStatus'
import { useQueryParamEffects } from '@src/hooks/useQueryParamEffects'
import {
  autoUpdateDownloadProgressSignal,
  autoUpdateReadySignal,
} from '@src/lib/autoUpdate'
import { BillingTransition } from '@src/lib/billing'
import { useApp, useSingletons } from '@src/lib/boot'
import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import { createRouteCommands } from '@src/lib/commandBarConfigs/routeCommandConfig'
import { selectCommand } from '@src/lib/commandUtils'
import { canReadWriteDirectory } from '@src/lib/desktop'
import { removeDragPreviewElement, setDragPreview } from '@src/lib/dragPreview'
import {
  homeLibraries,
  projectsInLibraries,
} from '@src/lib/homeProjects/visibility'
import { getHomeProjectDisplayName } from '@src/lib/homeProjects'
import {
  IMPORT_PROJECT_COMMAND,
  projectImportSourceFromDrop,
} from '@src/lib/homeProjects/importProject'
import { isDesktop } from '@src/lib/isDesktop'
import { openExternalBrowserIfDesktop } from '@src/lib/openWindow'
import { PATHS } from '@src/lib/paths'
import { markOnce } from '@src/lib/performance'
import {
  DIRECTORY_PROJECT_LIBRARY_TYPE,
  type ProjectLibrary,
  projectLibrariesFromSettings,
} from '@src/lib/projectLibraries'
import { PROJECT_SHELL_FEATURE } from '@src/lib/projectSession/next/feature'
import { getSortFunction } from '@src/lib/sorting'
import { reportRejection, trap } from '@src/lib/trap'
import { platform } from '@src/lib/utils'
import { withSiteBaseURL } from '@src/lib/withBaseURL'
import type { WebContentSendPayload } from '@src/menu/channels'
import { HOME_COMMAND_SCOPE } from '@src/registry/contracts/commands'
import { type FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import {
  type HomeProjectActionsService,
  type HomeProjectEntry,
  homeProjectActionsService,
  homeProjectEntriesFacet,
  homeProjectLoadingLibraryIdsFacet,
  homeProjectSettledLibraryIdsFacet,
} from '@src/registry/contracts/homeProjects'
import { homeSidebarItemsFacet } from '@src/registry/contracts/homeSidebar'
import {
  findKeymapItemForCommand,
  keymapKeystrokesDisplay,
  keymapScopesFacet,
  keymapService,
} from '@src/registry/contracts/keymap'
import {
  getHomeProjectEntriesForLibrary,
  getProjectLibraryCreateProjectOperation,
  type ProjectLibraryTypeContribution,
  projectLibraryRealizationsService,
  projectLibraryTypesFacet,
} from '@src/registry/contracts/projectLibraries'
import { projectSession } from '@src/registry/contracts/projectSession'
import {
  filterStatusBarItemsForScopes,
  statusBarGlobalItemsFacet,
  statusBarLocalItemsFacet,
} from '@src/registry/contracts/statusBar'
import { APP_COMMAND_IDS } from '@src/registry/extensions/commands/appCommands'
import { refreshProjectLibraries } from '@src/lib/homeProjects/RefreshProjectsButton'
import { HomeHeader } from '@src/routes/HomeHeader'
import {
  type ProjectCardDragProps,
  ProjectCardList,
  type ProjectLibraryDragController,
  type ProjectLibraryDropTargetProps,
  ProjectLibraryMenuSlot,
  ProjectLibraryPreviewRow,
} from '@src/routes/HomeProjectCards'
import {
  acceptOnboarding,
  needsToOnboard,
  onDismissOnboardingInvite,
  reportOnboardingStartFailure,
} from '@src/routes/Onboarding/utils'
import type { HTMLProps, ReactNode } from 'react'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useHotkeys } from 'react-hotkeys-hook'
import {
  // eslint-disable-next-line zds/no-react-router-hooks -- URL-state migration: home navigation, library selection, and query-based sorting (useLocation).
  useLocation,
  // eslint-disable-next-line zds/no-react-router-hooks -- URL-state migration: home navigation, library selection, and query-based sorting (useNavigate).
  useNavigate,
  // eslint-disable-next-line zds/no-react-router-hooks -- URL-state migration: home navigation, library selection, and query-based sorting (useParams).
  useParams,
  // eslint-disable-next-line zds/no-react-router-hooks -- URL-state migration: home navigation, library selection, and query-based sorting (useSearchParams).
  useSearchParams,
} from 'react-router-dom'

const HOME_PROJECT_CARD_DRAG_MIME = 'application/x-zoo-home-project'
const HOME_PROJECT_CARD_DRAG_PREVIEW_ID = 'home-project-card-drag-preview'
interface HomeProjectCardDragData {
  projectId: string
}
function writeHomeProjectCardDragData(
  dataTransfer: DataTransfer,
  project: HomeProjectEntry
) {
  dataTransfer.clearData()
  dataTransfer.effectAllowed = 'copy'
  dataTransfer.setData(
    HOME_PROJECT_CARD_DRAG_MIME,
    JSON.stringify({
      projectId: project.id,
    } satisfies HomeProjectCardDragData)
  )
  dataTransfer.setData('text/plain', getHomeProjectDisplayName(project))
}
function readHomeProjectCardDragData(
  dataTransfer: DataTransfer
): HomeProjectCardDragData | undefined {
  const serialized = dataTransfer.getData(HOME_PROJECT_CARD_DRAG_MIME)
  if (!serialized) {
    return undefined
  }
  try {
    const data = JSON.parse(serialized) as Partial<HomeProjectCardDragData>
    return typeof data.projectId === 'string'
      ? {
          projectId: data.projectId,
        }
      : undefined
  } catch {
    return undefined
  }
}
interface UseProjectLibraryDragOptions {
  projects: HomeProjectEntry[]
  projectActions: HomeProjectActionsService
  onDuplicateToLibrary: (project: HomeProjectEntry, libraryId: string) => void
  onImportToLibrary: (transfer: DataTransfer, libraryId: string) => void
  canImportToLibrary: (library: ProjectLibrary) => boolean
}
function useProjectLibraryDrag({
  projects,
  projectActions,
  onDuplicateToLibrary,
  onImportToLibrary,
  canImportToLibrary,
}: UseProjectLibraryDragOptions): ProjectLibraryDragController {
  const [draggedProjectId, setDraggedProjectId] = useState<string>()
  const [dragOverLibraryId, setDragOverLibraryId] = useState<string>()
  const draggedProject = useMemo(
    () =>
      draggedProjectId
        ? projects.find((project) => project.id === draggedProjectId)
        : undefined,
    [draggedProjectId, projects]
  )
  const finishProjectDrag = useCallback(() => {
    removeDragPreviewElement(HOME_PROJECT_CARD_DRAG_PREVIEW_ID)
    setDraggedProjectId(undefined)
    setDragOverLibraryId(undefined)
  }, [])
  const canDuplicateProjectToLibrary = useCallback(
    (project: HomeProjectEntry | undefined, library: ProjectLibrary) =>
      Boolean(
        project &&
          projectActions
            .getDuplicateToLibraryTargets(project)
            .some((target) => target.library.id === library.id)
      ),
    [projectActions]
  )
  const canDropOnLibrary = useCallback(
    (library: ProjectLibrary) =>
      canDuplicateProjectToLibrary(draggedProject, library),
    [canDuplicateProjectToLibrary, draggedProject]
  )
  const getProjectCardDragProps = useCallback(
    (project: HomeProjectEntry): ProjectCardDragProps => {
      if (!projectActions.canDuplicateToLibrary(project)) {
        return {
          draggable: false,
        }
      }
      return {
        draggable: true,
        onDragStart: (event) => {
          if (!projectActions.canDuplicateToLibrary(project)) {
            event.preventDefault()
            return
          }
          const projectDisplayName = getHomeProjectDisplayName(project)
          writeHomeProjectCardDragData(event.dataTransfer, project)
          setDragPreview(event.dataTransfer, {
            id: HOME_PROJECT_CARD_DRAG_PREVIEW_ID,
            text: `Duplicate ${projectDisplayName}`,
            offsetX: 12,
            offsetY: 12,
          })
          setDraggedProjectId(project.id)
          setDragOverLibraryId(undefined)
        },
        onDragEnd: finishProjectDrag,
      }
    },
    [finishProjectDrag, projectActions]
  )
  const getLibraryDropTargetProps = useCallback(
    (library: ProjectLibrary): ProjectLibraryDropTargetProps => ({
      onDragOver: (event) => {
        const canDrop = event.dataTransfer.types.includes('Files')
          ? canImportToLibrary(library)
          : canDropOnLibrary(library)
        if (!canDrop) {
          return
        }
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
        setDragOverLibraryId(library.id)
      },
      onDragLeave: (event) => {
        if (
          event.relatedTarget instanceof Node &&
          event.currentTarget.contains(event.relatedTarget)
        ) {
          return
        }
        setDragOverLibraryId((currentLibraryId) =>
          currentLibraryId === library.id ? undefined : currentLibraryId
        )
      },
      onDrop: (event) => {
        if (
          event.dataTransfer.types.includes('Files') &&
          canImportToLibrary(library)
        ) {
          event.preventDefault()
          event.stopPropagation()
          setDragOverLibraryId(undefined)
          onImportToLibrary(event.dataTransfer, library.id)
          return
        }
        if (!canDropOnLibrary(library)) {
          return
        }
        const droppedProjectId =
          readHomeProjectCardDragData(event.dataTransfer)?.projectId ??
          draggedProject?.id
        const project = projects.find((entry) => entry.id === droppedProjectId)
        if (!project || !canDuplicateProjectToLibrary(project, library)) {
          finishProjectDrag()
          return
        }
        event.preventDefault()
        event.stopPropagation()
        event.dataTransfer.dropEffect = 'copy'
        onDuplicateToLibrary(project, library.id)
        finishProjectDrag()
      },
    }),
    [
      canDropOnLibrary,
      canImportToLibrary,
      canDuplicateProjectToLibrary,
      draggedProject?.id,
      finishProjectDrag,
      onDuplicateToLibrary,
      onImportToLibrary,
      projects,
    ]
  )
  const isLibraryDragOver = useCallback(
    (library: ProjectLibrary) => dragOverLibraryId === library.id,
    [dragOverLibraryId]
  )
  useEffect(() => {
    return () => removeDragPreviewElement(HOME_PROJECT_CARD_DRAG_PREVIEW_ID)
  }, [])
  return useMemo(
    () => ({
      getProjectCardDragProps,
      getLibraryDropTargetProps,
      isLibraryDragOver,
    }),
    [getLibraryDropTargetProps, getProjectCardDragProps, isLibraryDragOver]
  )
}

function useLibrarySelection(libraryId?: string) {
  const { registry, settings, commands } = useApp()
  const settingsValues = settings.useSettings()
  const librarySettings = settingsValues.app.libraries.current
  const projectLibraryTypes = registry.observe(projectLibraryTypesFacet).value
  // Saved libraries keep their order and win when providers contribute the same ID.
  const projectLibraries = projectLibrariesFromSettings(
    librarySettings,
    projectLibraryTypes
  ).map((library) => {
    const libraryType = projectLibraryTypes.get(library.type)
    return {
      ...library,
      icon: library.icon ?? libraryType?.icon,
      presentation:
        libraryType?.describeLibrary?.(library) ?? library.presentation,
    }
  })
  const selectedProjectLibrary = libraryId
    ? projectLibraries.find((library) => library.id === libraryId)
    : undefined
  const canCreateInLibrary = useCallback(
    (library: ProjectLibrary) =>
      getProjectLibraryCreateProjectOperation(
        projectLibraryTypes.get(library.type),
        library
      ) !== undefined,
    [projectLibraryTypes]
  )

  const openCreateProjectCommand = () =>
    selectCommand(commands, {
      groupId: 'projects',
      name: 'Create project',
      argDefaultValues:
        selectedProjectLibrary && canCreateInLibrary(selectedProjectLibrary)
          ? { libraryId: selectedProjectLibrary.id }
          : undefined,
    })

  return {
    openCreateProjectCommand,
    libraryId,
    projectLibraries,
    projectLibraryTypes,
    selectedProjectLibrary,
    librarySettings,
    canCreateInLibrary,
  }
}

export function DockedLibraries({
  projectWorkspace,
}: {
  projectWorkspace?: string
}) {
  useSignals()
  const { registry, auth } = useApp()
  const [libraryId, selectLibrary] = useState<string>()
  const selection = useLibrarySelection(libraryId)
  const [sort, setSort] = useState('modified:desc')
  const cloud = registry.required(cloudStorageService)
  const listing = auth.isLoggedIn.value && cloud.projectListStatus.value
  // Direct project links bypass Home, where cloud libraries normally load.
  useEffect(() => {
    if (listing === 'unloaded' && !cloud.projectsLoading.peek())
      void cloud.listProjects().catch(reportRejection)
  }, [cloud, listing])

  return (
    <LibraryNavigation.Provider value={{ selectLibrary, projectWorkspace }}>
      <Libraries
        selection={selection}
        sort={sort}
        setSearchParams={({ sort_by }) => setSort(sort_by)}
        docked
      />
    </LibraryNavigation.Provider>
  )
}

function Libraries({
  selection,
  sort,
  setSearchParams,
  docked = false,
  legacyHomeSelected = false,
}: {
  selection: ReturnType<typeof useLibrarySelection>
  sort: string
  setSearchParams: (params: Record<string, string>) => void
  docked?: boolean
  legacyHomeSelected?: boolean
}) {
  useSignals()
  const app = useApp()
  const { auth, commands, registry } = app
  const {
    libraryId,
    projectLibraries,
    projectLibraryTypes,
    selectedProjectLibrary,
    librarySettings,
    canCreateInLibrary,
  } = selection
  const keymap = registry.optional(keymapService)
  const projectShellEnabled = app.userFeatures.useHas(
    PROJECT_SHELL_FEATURE,
    false
  )
  const [readWriteProjectDir, setReadWriteProjectDir] = useState<{
    value: boolean
    error: unknown
  }>({
    value: true,
    error: undefined,
  })
  const directory = app.projectLibraries.projectDirectoryPath
  useEffect(() => {
    let active = true
    if (directory)
      void canReadWriteDirectory(app.fileOperations, directory)
        .then((access) => {
          if (active) setReadWriteProjectDir(access)
        })
        .catch(reportRejection)
    return () => {
      active = false
    }
  }, [app, directory])
  const apiToken = auth.useToken()
  const homeProjectEntries = registry.observe(homeProjectEntriesFacet).value
  const projectStatuses = useProjectStatuses(
    registry.required(cloudStorageService),
    homeProjectEntries,
    apiToken
  )
  const projectLibraryRealizations = registry.optional(
    projectLibraryRealizationsService
  )
  const homeProjectActions = registry.required(homeProjectActionsService)
  const visibleProjectLibraries = homeLibraries(
    projectLibraries,
    projectLibraryTypes
  )
  const librarySections = [...projectLibraryTypes.values()]
    .toSorted((a, b) => (a.order ?? 0) - (b.order ?? 0))
    .flatMap(({ type, homeSection }) => {
      if (!homeSection || type === DIRECTORY_PROJECT_LIBRARY_TYPE) return []
      const { title, CreateButton } = homeSection
      return [
        {
          type,
          title,
          createAction: CreateButton && (
            <CreateButton key={type} registry={registry} />
          ),
        },
      ]
    })
  const LibraryDetails =
    selectedProjectLibrary &&
    projectLibraryTypes.get(selectedProjectLibrary.type)?.homeDetails
  const loadingLibraryIds = registry.observe(
    homeProjectLoadingLibraryIdsFacet
  ).value
  const settledLibraryIds = registry.observe(
    homeProjectSettledLibraryIdsFacet
  ).value
  const visibleLibraries = selectedProjectLibrary
    ? [selectedProjectLibrary]
    : visibleProjectLibraries
  const projectsInitiallyLoaded = visibleLibraries.every((library) =>
    settledLibraryIds.includes(library.id)
  )
  const projectsLoaded =
    app.projectOperations.pending.value === 0 &&
    projectsInitiallyLoaded &&
    !visibleLibraries.some(({ id }) => loadingLibraryIds.includes(id))
  const refreshProjectList = () => {
    if (!projectsLoaded) return
    return refreshProjectLibraries(registry, visibleLibraries)
  }
  const scopedHomeProjectEntries =
    libraryId && !selectedProjectLibrary
      ? []
      : projectsInLibraries(
          homeProjectEntries,
          new Set(visibleLibraries.map(({ id }) => id))
        )
  const tabs = registry.optional(workspaceTabsService)
  const currentTab = tabs?.items.value.find(
    (tab) => tab.id === tabs.activeId.value
  )
  const { searchResults, query, setQuery } = useProjectSearch(
    scopedHomeProjectEntries,
    !docked && currentTab?.scope === 'global' ? currentTab.query : undefined
  )
  const list = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (tabs && list.current) list.current.scrollTop = 0
  }, [tabs, query, sort, libraryId])
  const projectSearchKeybinding = keymapKeystrokesDisplay(
    keymap
      ? findKeymapItemForCommand(
          keymap.keymap.value,
          APP_COMMAND_IDS.search.focusProjects,
          [HOME_COMMAND_SCOPE],
          registry.observe(keymapScopesFacet).value
        )?.keystrokes
      : undefined,
    platform()
  )
  const duplicateProjectToLibrary = useCallback(
    (project: HomeProjectEntry, libraryId?: string) => {
      if (!homeProjectActions.canDuplicateToLibrary(project)) {
        return
      }
      selectCommand(commands, {
        groupId: 'projects',
        name: 'Duplicate project',
        argDefaultValues: {
          project: project.id,
          ...(libraryId
            ? {
                library: libraryId,
              }
            : {}),
        },
      })
    },
    [commands, homeProjectActions]
  )
  const importDroppedProject = useCallback(
    (transfer: DataTransfer, libraryId: string) => {
      const source = projectImportSourceFromDrop(transfer)
      if (trap(source)) return
      selectCommand(commands, {
        ...IMPORT_PROJECT_COMMAND,
        argDefaultValues: { source, libraryId },
      })
    },
    [commands]
  )
  const projectLibraryDrag = useProjectLibraryDrag({
    projects: homeProjectEntries,
    projectActions: homeProjectActions,
    onDuplicateToLibrary: duplicateProjectToLibrary,
    canImportToLibrary: canCreateInLibrary,
    onImportToLibrary: importDroppedProject,
  })

  const directoryLibraryIds = useMemo(
    () =>
      projectLibrariesFromSettings(librarySettings)
        .filter(({ type }) => type === DIRECTORY_PROJECT_LIBRARY_TYPE)
        .map(({ id }) => id),
    [librarySettings]
  )
  useEffect(() => {
    for (const id of directoryLibraryIds) {
      if (!libraryId || id === libraryId) {
        projectLibraryRealizations?.invalidate({ libraryId: id })
      }
    }
  }, [directoryLibraryIds, libraryId, projectLibraryRealizations])

  return (
    <>
      <HomeHeader
        data-testid="home-header"
        onCreateProject={
          docked || (tabs && !legacyHomeSelected)
            ? selection.openCreateProjectCommand
            : undefined
        }
        onRefresh={refreshProjectList}
        isRefreshing={!projectsLoaded}
        title={
          selectedProjectLibrary
            ? selectedProjectLibrary.title
            : libraryId
              ? 'Library not found'
              : 'Project Libraries'
        }
        library={selectedProjectLibrary}
        isOverview={!libraryId}
        showLibraryBackLink={Boolean(selectedProjectLibrary)}
        allLibrariesHref={
          tabs
            ? `${PATHS.HOME}?workspace=${legacyHomeSelected ? legacyHome.id : libraryView.id}`
            : PATHS.HOME
        }
        libraryMenu={
          selectedProjectLibrary && (
            <ProjectLibraryMenuSlot
              library={selectedProjectLibrary}
              projectLibraryTypes={projectLibraryTypes}
            />
          )
        }
        query={query}
        setQuery={setQuery}
        sort={sort}
        setSearchParams={setSearchParams}
        readWriteProjectDir={readWriteProjectDir}
        projectSearchKeybinding={docked ? undefined : projectSearchKeybinding}
        libraryDetails={
          selectedProjectLibrary && LibraryDetails ? (
            <LibraryDetails
              library={selectedProjectLibrary}
              registry={registry}
            />
          ) : undefined
        }
        className={tabs ? '' : 'lg:col-start-2 lg:-col-end-1'}
      />
      <div
        ref={list}
        data-library-list
        className={`home-project-list min-h-0 ${tabs ? '' : 'lg:col-start-2 lg:-col-end-1'} ${
          selectedProjectLibrary &&
          projectLibraryDrag.isLibraryDragOver(selectedProjectLibrary)
            ? 'rounded-sm ring-2 ring-inset ring-primary/30'
            : ''
        }`}
        {...(selectedProjectLibrary &&
          projectLibraryDrag.getLibraryDropTargetProps(selectedProjectLibrary))}
      >
        {libraryId ? (
          <ProjectGrid
            projectShellEnabled={projectShellEnabled}
            searchResults={searchResults ?? []}
            projects={scopedHomeProjectEntries}
            projectsLoaded={projectsInitiallyLoaded}
            query={query}
            sort={sort}
            projectStatuses={projectStatuses}
            projectActions={homeProjectActions}
            fileOperations={app.fileOperations}
            onDuplicateToLibrary={duplicateProjectToLibrary}
            projectLibraryEmptyTestId="project-library-empty"
          />
        ) : (
          <ProjectLibraryOverview
            legacyHomeSelected={legacyHomeSelected}
            projectShellEnabled={projectShellEnabled}
            libraries={visibleLibraries}
            searchResults={searchResults ?? []}
            projects={scopedHomeProjectEntries}
            projectsLoaded={projectsInitiallyLoaded}
            settledLibraryIds={settledLibraryIds}
            query={query}
            sort={sort}
            projectStatuses={projectStatuses}
            projectActions={homeProjectActions}
            fileOperations={app.fileOperations}
            onDuplicateToLibrary={duplicateProjectToLibrary}
            projectLibraryDrag={projectLibraryDrag}
            projectLibraryTypes={projectLibraryTypes}
            librarySections={librarySections}
          />
        )}
      </div>
    </>
  )
}

// This route only opens in the desktop context for now,
// as defined in Router.tsx, so we can use the desktop APIs and types.
const Home = () => {
  useSignals()
  const app = useApp()
  const projectShellEnabled = app.userFeatures.useHas(
    PROJECT_SHELL_FEATURE,
    false
  )
  const { auth, billing, commands, settings, registry } = app
  const keymap = registry.optional(keymapService)
  const { kclManager } = useSingletons()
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
  const location = useLocation()
  const [nativeFileMenuCreated, setNativeFileMenuCreated] = useState(false)
  const apiToken = auth.useToken()
  const networkMachineStatus = useNetworkMachineStatus()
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
  const tabs = registry.optional(workspaceTabsService)
  const sort = searchParams.get('sort_by') ?? 'modified:desc'
  const sidebarButtonClasses = '!justify-start text-left'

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
      location,
      '',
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
  }, [navigate, location, commands])

  // Only create the native file menus on desktop
  useEffect(() => {
    if (window.electron) {
      window.electron
        .createHomePageMenu(projectShellEnabled)
        .then(() => {
          setNativeFileMenuCreated(true)
        })
        .catch(reportRejection)
    }
  }, [projectShellEnabled])
  useEffect(() => {
    billing.send({
      type: BillingTransition.Update,
      apiToken,
    })
  }, [apiToken, billing])
  const autoUpdateDownloadProgress = autoUpdateDownloadProgressSignal.value
  const autoUpdateReady = autoUpdateReadySignal.value
  const machineApiEnabled = settingsValues.app.machineApi.current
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
      const currentProject = settingsActor.getSnapshot().context.currentProject
      selectCommand(commands, {
        groupId: 'projects',
        name: 'Rename project',
        argDefaultValues: {
          oldName: currentProject?.name,
          newName: currentProject?.name,
        },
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

  // Cancel all KCL executions while on the home page
  useEffect(() => {
    markOnce('code/didLoadHome')
    kclManager.cancelAllExecutions()
  }, [kclManager])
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
        registry={registry}
        location={location}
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
            <ul className="flex flex-col gap-1">
              {needsToOnboard(onboardingStatus) && (
                <li className="flex group">
                  <ActionButton
                    variant="secondary"
                    size="md"
                    Element="button"
                    onClick={() => {
                      void acceptOnboarding({
                        app,
                        onboardingStatus,
                        navigate,
                      }).catch(reportOnboardingStartFailure)
                    }}
                    className={`${sidebarButtonClasses} flex-1`}
                    iconStart={{ icon: 'play' }}
                    data-testid="home-tutorial-button"
                  >
                    {onboardingStatus === '' ? 'Start' : 'Continue'} tutorial
                  </ActionButton>
                  <ActionButton
                    variant="secondary"
                    size="sm"
                    iconOnly
                    Element="button"
                    onClick={() => onDismissOnboardingInvite(settingsActor)}
                    aria-label="Dismiss tutorial"
                    className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
                    iconStart={{ icon: 'close' }}
                    data-testid="onboarding-dismiss"
                  >
                    <Tooltip>Dismiss tutorial</Tooltip>
                  </ActionButton>
                </li>
              )}
              <li className="contents">
                <ActionButton
                  variant="primary"
                  size="md"
                  Element="button"
                  onClick={openCreateProjectCommand}
                  className={sidebarButtonClasses}
                  iconStart={{ icon: 'plus' }}
                  data-testid="home-new-file"
                >
                  Create project
                </ActionButton>
              </li>
              {projectLibraries.some(canCreateInLibrary) && (
                <li className="contents">
                  <ActionButton
                    variant="secondary"
                    size="md"
                    Element="button"
                    tabIndex={0}
                    onClick={openImportProjectCommand}
                    className={sidebarButtonClasses}
                    iconStart={{ icon: 'importFolder' }}
                  >
                    Import project
                  </ActionButton>
                </li>
              )}
              <li className="contents">
                <ActionButton
                  variant="secondary"
                  size="md"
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
                  iconStart={{ icon: 'importFile' }}
                  data-testid="home-create-from-sample"
                >
                  Create from a sample
                </ActionButton>
              </li>
            </ul>
            <ul className="flex flex-col gap-1">
              <li className="contents">
                <Announcements token={apiToken} />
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
                  variant="ghost"
                  size="md"
                  Element="externalLink"
                  to={withSiteBaseURL('/account')}
                  onClick={openExternalBrowserIfDesktop(
                    withSiteBaseURL('/account')
                  )}
                  className={sidebarButtonClasses}
                  iconStart={{ icon: 'person' }}
                  data-testid="home-account"
                >
                  View your account
                </ActionButton>
              </li>
              <li className="contents">
                <ActionButton
                  variant="ghost"
                  size="md"
                  Element="externalLink"
                  to={withSiteBaseURL('/blog')}
                  onClick={openExternalBrowserIfDesktop(
                    withSiteBaseURL('/blog')
                  )}
                  className={sidebarButtonClasses}
                  iconStart={{ icon: 'glasses' }}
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
          legacyHomeSelected={
            !!tabs && searchParams.get('workspace') === legacyHome.id
          }
          sort={sort}
          setSearchParams={({ sort_by }) =>
            setSearchParams((current) => {
              const next = new URLSearchParams(current)
              next.set('sort_by', sort_by)
              return next
            })
          }
        />
      </HomeWorkspace>
      <StatusBar
        workspace={tabs ? { library: tabs.library } : undefined}
        visible={settingsValues.layout.alwaysShowStatusBar.current}
        globalItems={[
          ...(isDesktop() && machineApiEnabled ? [networkMachineStatus] : []),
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
function ProjectsLoading() {
  return (
    <div
      role="status"
      aria-label="Loading projects"
      className="flex items-center justify-center gap-2 py-4"
    >
      <Spinner aria-hidden="true" className="h-5 w-5" />
      <span>Loading projects...</span>
    </div>
  )
}
interface ProjectLibraryOverviewProps extends HTMLProps<HTMLDivElement> {
  legacyHomeSelected: boolean
  projectShellEnabled: boolean
  libraries: ProjectLibrary[]
  searchResults: HomeProjectEntry[]
  projects: HomeProjectEntry[]
  projectsLoaded: boolean
  settledLibraryIds: readonly string[]
  query: string
  sort: string
  projectStatuses: Map<string, ProjectStatus>
  projectActions: HomeProjectActionsService
  fileOperations: FileOperationsRegistryService
  onDuplicateToLibrary: (project: HomeProjectEntry) => void
  projectLibraryDrag?: ProjectLibraryDragController
  projectLibraryTypes: ReadonlyMap<string, ProjectLibraryTypeContribution>
  librarySections: readonly {
    type: ProjectLibrary['type']
    title: string
    createAction?: ReactNode
  }[]
}
function ProjectLibraryOverview({
  legacyHomeSelected,
  projectShellEnabled,
  libraries,
  searchResults,
  projects,
  projectsLoaded,
  settledLibraryIds,
  query,
  sort,
  projectStatuses,
  projectActions,
  fileOperations,
  onDuplicateToLibrary,
  projectLibraryDrag,
  projectLibraryTypes,
  librarySections,
  ...rest
}: ProjectLibraryOverviewProps) {
  if (!projectsLoaded && projects.length === 0) {
    return (
      <section data-testid="home-section" {...rest}>
        <ProjectsLoading />
      </section>
    )
  }

  const displayedProjects = query.length > 0 ? searchResults : projects
  const sortProjects = getSortFunction(sort)
  const libraryRows = libraries
    .map((library) => ({
      library,
      projects: getHomeProjectEntriesForLibrary(
        displayedProjects,
        library.id
      ).toSorted(sortProjects),
    }))
    .filter(
      ({ library, projects }) =>
        projects.length > 0 ||
        (query.length === 0 && settledLibraryIds.includes(library.id))
    )
  const renderLibraryRow = ({
    library,
    projects,
  }: (typeof libraryRows)[number]) => (
    <ProjectLibraryPreviewRow
      legacyHomeSelected={legacyHomeSelected}
      projectShellEnabled={projectShellEnabled}
      key={library.id}
      library={library}
      projects={projects}
      query={query}
      projectStatuses={projectStatuses}
      projectActions={projectActions}
      fileOperations={fileOperations}
      onDuplicateToLibrary={onDuplicateToLibrary}
      projectLibraryDrag={projectLibraryDrag}
      projectLibraryTypes={projectLibraryTypes}
    />
  )
  const renderSection = (
    type: ProjectLibrary['type'],
    title: string,
    actions?: ReactNode
  ) => {
    const rows = libraryRows.filter(({ library }) => library.type === type)
    return (
      <section
        key={type}
        aria-label={title}
        className="border-t b-4 pt-3 first-of-type:border-t-0"
      >
        <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
          <h2 className="text-2xl font-bold">{title}</h2>
          {actions && (
            <div
              data-library-actions
              role="group"
              aria-label="Library actions"
              className="ml-auto flex flex-wrap items-center justify-end gap-2"
            >
              {actions}
            </div>
          )}
        </div>
        {rows.length > 0 && (
          <div className="flex flex-col gap-8">
            {rows.map(renderLibraryRow)}
          </div>
        )}
      </section>
    )
  }
  const sections = librarySections.map(({ type, title, createAction }) =>
    renderSection(type, title, createAction)
  )
  return (
    <section data-testid="home-section" {...rest}>
      <div className="flex flex-col gap-8">
        {projectsLoaded && libraryRows.length === 0 && (
          <p
            data-library-empty
            data-testid="projects-none"
            className="p-4 my-8 border border-dashed rounded border-chalkboard-30 dark:border-chalkboard-70"
          >
            No projects found
            {projects.length === 0
              ? ', ready to make your first one?'
              : ` with the search term "${query}"`}
          </p>
        )}
        {libraries.some(
          ({ type }) => type === DIRECTORY_PROJECT_LIBRARY_TYPE
        ) &&
          renderSection(
            DIRECTORY_PROJECT_LIBRARY_TYPE,
            'Local Libraries',
            isDesktop() && (
              <ActionButton
                variant="secondary"
                size="sm"
                Element="link"
                to={`${PATHS.HOME + PATHS.SETTINGS_USER}#libraries`}
                aria-label="Manage in Settings"
                iconStart={{ icon: 'settings' }}
              >
                Manage in Settings
              </ActionButton>
            )
          )}
        {sections}
        {!projectsLoaded && <ProjectsLoading />}
      </div>
    </section>
  )
}
interface ProjectGridProps extends HTMLProps<HTMLDivElement> {
  projectShellEnabled: boolean
  searchResults: HomeProjectEntry[]
  projects: HomeProjectEntry[]
  projectsLoaded: boolean
  query: string
  sort: string
  projectStatuses: Map<string, ProjectStatus>
  projectActions: HomeProjectActionsService
  fileOperations: FileOperationsRegistryService
  onDuplicateToLibrary: (project: HomeProjectEntry) => void
  projectLibraryEmptyTestId?: string
}
function ProjectGrid({
  projectShellEnabled,
  searchResults,
  projects,
  projectsLoaded,
  query,
  sort,
  projectStatuses,
  projectActions,
  fileOperations,
  onDuplicateToLibrary,
  projectLibraryEmptyTestId,
  ...rest
}: ProjectGridProps) {
  const sortedSearchResults = searchResults.toSorted(getSortFunction(sort))
  const loadingMore = !projectsLoaded ? (
    <div className="py-4">
      <ProjectsLoading />
    </div>
  ) : null
  return (
    <section data-testid="home-section" {...rest}>
      {!projectsLoaded && projects.length === 0 ? (
        <ProjectsLoading />
      ) : (
        <>
          {searchResults.length > 0 ? (
            <ProjectCardList
              projectShellEnabled={projectShellEnabled}
              projects={sortedSearchResults}
              projectStatuses={projectStatuses}
              projectActions={projectActions}
              fileOperations={fileOperations}
              onDuplicateToLibrary={onDuplicateToLibrary}
            />
          ) : projectsLoaded ? (
            <p
              data-library-empty
              data-testid="projects-none"
              className="p-4 my-8 border border-dashed rounded border-chalkboard-30 dark:border-chalkboard-70"
            >
              <span data-testid={projectLibraryEmptyTestId}>
                No projects found
              </span>
              {projects.length === 0
                ? ', ready to make your first one?'
                : ` with the search term "${query}"`}
            </p>
          ) : null}
          {loadingMore}
        </>
      )}
    </section>
  )
}
export default Home
