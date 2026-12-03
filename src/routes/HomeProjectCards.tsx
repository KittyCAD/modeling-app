import AppProjectCard from '@src/components/AppProjectCard/AppProjectCard'
import { CustomIcon } from '@src/components/CustomIcon'
import Tooltip from '@src/components/Tooltip'
import type { ProjectStatus } from '@src/hooks/useProjectStatus'
import { PATHS } from '@src/lib/paths'
import {
  getProjectLibrarySummaryDescription,
  getProjectLibrarySummaryTooltip,
  type ProjectLibrary,
} from '@src/lib/projectLibraries'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import type {
  HomeProjectActionsService,
  HomeProjectEntry,
} from '@src/registry/contracts/homeProjects'
import { getProjectLibraryIconName } from '@src/routes/projectLibraryIcons'
import type { ProjectLibraryTypeContribution } from '@src/registry/contracts/projectLibraries'
import {
  useRef,
  useState,
  useId,
  type ReactNode,
  type HTMLProps,
  type RefObject,
} from 'react'
import { Link } from 'react-router-dom'

const PROJECT_LIBRARY_PREVIEW_LIMIT = 6

export type ProjectCardDragProps = Pick<
  HTMLProps<HTMLLIElement>,
  'draggable' | 'onDragStart' | 'onDragEnd'
>

export type ProjectLibraryDropTargetProps = Pick<
  HTMLProps<HTMLElement>,
  'onDragOver' | 'onDragLeave' | 'onDrop'
>

export interface ProjectLibraryDragController {
  getProjectCardDragProps: (project: HomeProjectEntry) => ProjectCardDragProps
  getLibraryDropTargetProps: (
    library: ProjectLibrary
  ) => ProjectLibraryDropTargetProps
  isLibraryDragOver: (library: ProjectLibrary) => boolean
}

interface ProjectLibraryPreviewRowProps {
  createActions?: ReactNode
  library: ProjectLibrary
  projects: HomeProjectEntry[]
  query: string
  projectStatuses: Map<string, ProjectStatus>
  projectActions: HomeProjectActionsService
  fileOperations: Pick<FileOperationsRegistryService, 'stat' | 'readFile'>
  projectShellEnabled?: boolean
  showCloudSyncUi: boolean
  onDuplicateToLibrary: (project: HomeProjectEntry) => void
  projectLibraryDrag?: ProjectLibraryDragController
  projectLibraryTypes?: ReadonlyMap<string, ProjectLibraryTypeContribution>
}

function getProjectLibraryRoute(library: ProjectLibrary) {
  return `${PATHS.LIBRARY}/${encodeURIComponent(library.id)}`
}

export function ProjectLibraryHomeContextMenuSlot({
  library,
  projects,
  menuTargetElement,
  projectLibraryTypes,
}: {
  library: ProjectLibrary
  projects: readonly HomeProjectEntry[]
  menuTargetElement: RefObject<HTMLElement | null>
  projectLibraryTypes?: ReadonlyMap<string, ProjectLibraryTypeContribution>
}) {
  const Menu = projectLibraryTypes?.get(library.type)?.homeContextMenu
  return Menu ? (
    <Menu
      library={library}
      projects={projects}
      menuTargetElement={menuTargetElement}
    />
  ) : null
}

export function ProjectLibraryPreviewRow({
  library,
  projects,
  query,
  projectStatuses,
  projectActions,
  fileOperations,
  projectShellEnabled = false,
  showCloudSyncUi,
  onDuplicateToLibrary,
  projectLibraryDrag,
  projectLibraryTypes,
  createActions,
}: ProjectLibraryPreviewRowProps) {
  const menuTargetElement = useRef<HTMLDivElement>(null)
  const [expanded, setExpanded] = useState(true)
  const projectsId = useId()
  const previewProjects =
    query.length > 0
      ? projects
      : projects.slice(0, PROJECT_LIBRARY_PREVIEW_LIMIT)
  const libraryDropTargetProps =
    projectLibraryDrag?.getLibraryDropTargetProps(library)
  const isActiveDropTarget =
    projectLibraryDrag?.isLibraryDragOver(library) ?? false
  const sectionClassName = `flex flex-col gap-3 rounded-sm border py-2 ${
    isActiveDropTarget
      ? 'border-primary bg-primary/5 ring-2 ring-inset ring-primary/30 dark:bg-primary/10'
      : 'border-transparent'
  }`

  return (
    <section
      className={sectionClassName}
      data-testid="project-library-drop-target"
      aria-label={`${library.title} library`}
      {...libraryDropTargetProps}
    >
      <div
        ref={menuTargetElement}
        className="group flex items-center gap-3 rounded-sm border border-transparent py-1 hover:border-primary/30 hover:bg-primary/5"
      >
        <button
          type="button"
          aria-label={`${expanded ? 'Collapse' : 'Expand'} ${library.title}`}
          aria-expanded={expanded}
          aria-controls={projectsId}
          onClick={() => setExpanded(!expanded)}
          className="rounded p-1 text-2 hover:bg-3 focus-visible:outline focus-visible:outline-primary"
        >
          <CustomIcon
            name="caretDown"
            className={`h-4 w-4 ${expanded ? '' : '-rotate-90'}`}
          />
        </button>
        <Link
          to={getProjectLibraryRoute(library)}
          className="flex min-w-0 flex-1 items-center gap-3 !no-underline"
          data-testid="project-library-link"
          aria-label={`Open ${library.title} library`}
        >
          <div className="grid h-8 w-8 flex-none place-content-center rounded-sm bg-primary/10 text-primary dark:bg-chalkboard-90 dark:text-chalkboard-20">
            <CustomIcon
              name={getProjectLibraryIconName(library)}
              className="h-5 w-5"
            />
            <Tooltip position="right" contentClassName="max-w-xs text-xs">
              {getProjectLibrarySummaryTooltip(library)}
            </Tooltip>
          </div>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-base font-semibold text-chalkboard-100 dark:text-chalkboard-10">
              {library.title}
            </span>
            <span
              className="block truncate text-xs text-chalkboard-70 dark:text-chalkboard-30"
              data-testid="project-library-summary-description"
            >
              {getProjectLibrarySummaryDescription(library)}
            </span>
          </span>
        </Link>
        <ProjectLibraryHomeContextMenuSlot
          library={library}
          projects={projects}
          menuTargetElement={menuTargetElement}
          projectLibraryTypes={projectLibraryTypes}
        />
      </div>
      <div id={projectsId}>
        {expanded && (previewProjects.length > 0 || createActions) && (
          <ProjectCardList
            projects={previewProjects}
            createActions={createActions}
            projectStatuses={projectStatuses}
            projectActions={projectActions}
            fileOperations={fileOperations}
            projectShellEnabled={projectShellEnabled}
            showCloudSyncUi={showCloudSyncUi}
            showSourceStatusBadges={false}
            onDuplicateToLibrary={onDuplicateToLibrary}
            projectLibraryDrag={projectLibraryDrag}
            moreProjects={
              query.length === 0 && projects.length > previewProjects.length
                ? {
                    count: projects.length - previewProjects.length,
                    library,
                  }
                : undefined
            }
            density="compact"
          />
        )}
        {expanded && previewProjects.length === 0 && (
          <p
            className="rounded-sm border border-dashed border-chalkboard-30 p-4 text-sm text-chalkboard-70 dark:border-chalkboard-70 dark:text-chalkboard-30"
            data-testid="project-library-empty"
          >
            No projects
          </p>
        )}
      </div>
    </section>
  )
}

interface ProjectCardListProps {
  moreProjects?: { count: number; library: ProjectLibrary }
  createActions?: ReactNode
  projects: HomeProjectEntry[]
  projectStatuses: Map<string, ProjectStatus>
  projectActions: HomeProjectActionsService
  fileOperations: Pick<FileOperationsRegistryService, 'stat' | 'readFile'>
  projectShellEnabled?: boolean
  showCloudSyncUi: boolean
  onDuplicateToLibrary: (project: HomeProjectEntry) => void
  projectLibraryDrag?: ProjectLibraryDragController
  density?: 'default' | 'compact'
  showDetails?: boolean
  showSourceStatusBadges?: boolean
  className?: string
}

export function ProjectCardList({
  moreProjects,
  projects,
  projectStatuses,
  projectActions,
  fileOperations,
  projectShellEnabled = false,
  showCloudSyncUi,
  onDuplicateToLibrary,
  projectLibraryDrag,
  density = 'default',
  showDetails = true,
  showSourceStatusBadges = true,
  className = 'grid w-full grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4',
  createActions,
}: ProjectCardListProps) {
  return (
    <ul className={className}>
      {createActions && <li className="min-w-0">{createActions}</li>}
      {projects.map((project) => {
        const projectDragProps =
          projectLibraryDrag?.getProjectCardDragProps(project)

        return (
          <AppProjectCard
            key={project.id}
            project={project}
            projectActions={projectActions}
            fileOperations={fileOperations}
            projectStatus={
              project.remoteProjectId
                ? projectStatuses.get(project.remoteProjectId)
                : undefined
            }
            density={density}
            showDetails={showDetails}
            projectShellEnabled={projectShellEnabled}
            showCloudSyncUi={showCloudSyncUi}
            showSourceStatusBadges={showSourceStatusBadges}
            onDuplicateToLibrary={onDuplicateToLibrary}
            {...projectDragProps}
          />
        )
      })}
      {moreProjects && (
        <li className="min-w-0">
          <Link
            to={getProjectLibraryRoute(moreProjects.library)}
            data-testid="home-more-projects"
            aria-label={`${moreProjects.count} more project${moreProjects.count === 1 ? '' : 's'} in ${moreProjects.library.title}`}
            className="flex h-full min-h-48 items-center justify-center gap-2 rounded-sm border b-4 text-sm text-primary !no-underline hover:bg-3"
          >
            {moreProjects.count} more
            <CustomIcon name="arrowRight" className="h-5 w-5" />
          </Link>
        </li>
      )}
    </ul>
  )
}
