import styles from './LibrariesArea.module.css'
import { libraryView } from '@src/lib/workspaces/presets'
import {
  refreshProjectLibraries,
  visibleLibraries as filterVisibleLibraries,
} from '@src/lib/homeProjects/libraries'
import { useSignals } from '@preact/signals-react/runtime'
import { ActionButton } from '@src/components/ActionButton'
import { useProjectSearch } from '@src/components/ProjectSearchBar'
import { Spinner } from '@src/components/Spinner'
import {
  type ProjectStatus,
  useProjectStatuses,
} from '@src/hooks/useProjectStatus'
import { useApp } from '@src/lib/boot'
import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import { selectCommand } from '@src/lib/commandUtils'
import { canReadWriteDirectory } from '@src/lib/desktop'
import { removeDragPreviewElement, setDragPreview } from '@src/lib/dragPreview'
import { getHomeProjectDisplayName } from '@src/lib/homeProjects'
import {
  IMPORT_PROJECT_COMMAND,
  projectImportSourceFromDrop,
} from '@src/lib/homeProjects/importProject'
import { isDesktop } from '@src/lib/isDesktop'
import { PATHS } from '@src/lib/paths'
import {
  DIRECTORY_PROJECT_LIBRARY_TYPE,
  type ProjectLibrary,
  projectLibrariesFromSettings,
} from '@src/lib/projectLibraries'
import { getSortFunction } from '@src/lib/sorting'
import { reportRejection, trap } from '@src/lib/trap'
import { platform } from '@src/lib/utils'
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
import {
  findKeymapItemForCommand,
  keymapKeystrokesDisplay,
  keymapScopesFacet,
  keymapService,
} from '@src/registry/contracts/keymap'
import {
  getHomeProjectEntriesForLibrary,
  type ProjectLibraryTypeContribution,
  projectLibraryRealizationsService,
} from '@src/registry/contracts/projectLibraries'
import { APP_COMMAND_IDS } from '@src/registry/extensions/commands/appCommands'
import { HomeHeader } from '@src/routes/HomeHeader'
import {
  type ProjectCardDragProps,
  ProjectCardList,
  type ProjectLibraryDragController,
  type ProjectLibraryDropTargetProps,
  ProjectLibraryMenuSlot,
  ProjectLibraryPreviewRow,
} from '@src/routes/HomeProjectCards'
import type { HTMLProps, ReactNode } from 'react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useHomeLibraries } from '@src/lib/home/useHomeLibraries'
import { librarySearch } from '@src/lib/home/librarySearch'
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

// This route only opens in the desktop context for now,
// as defined in Router.tsx, so we can use the desktop APIs and types.
export default function Libraries() {
  useSignals()
  const app = useApp()
  const { auth, commands, registry } = app
  const {
    librarySettings,
    projectLibraryTypes,
    projectLibraries,
    libraryId,
    selectedProjectLibrary,
    canCreateInLibrary,
    location,
    router,
    onHome,
    selectLibrary,
    openCreateProjectCommand,
  } = useHomeLibraries()
  const keymap = registry.optional(keymapService)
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
  const visibleProjectLibraries = filterVisibleLibraries(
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
    void refreshProjectLibraries(registry, visibleLibraries).catch(
      reportRejection
    )
  }
  const scopedHomeProjectEntries =
    libraryId && !selectedProjectLibrary
      ? []
      : homeProjectEntries.filter((project) =>
          project.libraryIds?.some((id) =>
            visibleLibraries.some((library) => library.id === id)
          )
        )
  const { query, setQuery } = useMemo(() => librarySearch(registry), [registry])
  const searchResults = useProjectSearch(scopedHomeProjectEntries, query)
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

  const [localSort, setLocalSort] = useState('modified:desc')
  const searchParams = new URLSearchParams(location.search)
  const sort = onHome
    ? (searchParams.get('sort_by') ?? 'modified:desc')
    : localSort
  function setSearchParams(params: Record<string, string>) {
    if (!onHome) return setLocalSort(params.sort_by)
    searchParams.set('sort_by', params.sort_by)
    void router.navigate(
      {
        pathname: location.pathname,
        search: searchParams.toString(),
        hash: location.hash,
      },
      { state: location.state }
    )
  }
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
    <div className={styles.frame}>
      <div className={styles.libraries}>
        <HomeHeader
          compact
          onCreateProject={openCreateProjectCommand}
          allLibrariesHref={PATHS.HOME + '?workspace=' + libraryView.id}
          selectLibrary={selectLibrary}
          data-testid="home-header"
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
          projectSearchKeybinding={projectSearchKeybinding}
          libraryDetails={
            selectedProjectLibrary && LibraryDetails ? (
              <LibraryDetails
                library={selectedProjectLibrary}
                registry={registry}
              />
            ) : undefined
          }
        />
        <div
          data-library-list
          className={`home-project-list min-h-0 ${
            selectedProjectLibrary &&
            projectLibraryDrag.isLibraryDragOver(selectedProjectLibrary)
              ? 'rounded-sm ring-2 ring-inset ring-primary/30'
              : ''
          }`}
          {...(selectedProjectLibrary &&
            projectLibraryDrag.getLibraryDropTargetProps(
              selectedProjectLibrary
            ))}
        >
          {libraryId ? (
            <ProjectGrid
              focusProjectId={
                !onHome || query ? undefined : location.state?.focusProjectId
              }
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
              selectLibrary={selectLibrary}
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
      </div>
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
  selectLibrary?: (id?: string) => void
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
  selectLibrary,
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
      selectLibrary={selectLibrary}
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
                Element="link"
                to={`${PATHS.HOME + PATHS.SETTINGS_USER}#libraries`}
                aria-label="Manage in Settings"
                className="text-xs border-primary/10 dark:border-chalkboard-70"
                iconStart={{ icon: 'settings', bgClassName: '!bg-transparent' }}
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
  focusProjectId?: string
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
  focusProjectId,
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
              focusProjectId={focusProjectId}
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
