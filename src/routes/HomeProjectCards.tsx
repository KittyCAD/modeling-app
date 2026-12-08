import { Menu } from '@headlessui/react'
import AppProjectCard from '@src/components/AppProjectCard/AppProjectCard'
import { CustomIcon } from '@src/components/CustomIcon'
import { MarkdownText } from '@src/components/MarkdownText'
import Tooltip from '@src/components/Tooltip'
import { HeaderMenu } from '@src/components/layout/Panel/HeaderMenu'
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
import type { HTMLProps } from 'react'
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
  library: ProjectLibrary
  projects: HomeProjectEntry[]
  query: string
  projectStatuses: Map<string, ProjectStatus>
  projectActions: HomeProjectActionsService
  fileOperations: Pick<FileOperationsRegistryService, 'stat' | 'readFile'>
  projectShellEnabled?: boolean
  onDuplicateToLibrary: (project: HomeProjectEntry) => void
  onImportProject?: () => void
  projectLibraryDrag?: ProjectLibraryDragController
  projectLibraryTypes?: ReadonlyMap<string, ProjectLibraryTypeContribution>
}

function getProjectLibraryRoute(library: ProjectLibrary) {
  return `${PATHS.LIBRARY}/${encodeURIComponent(library.id)}`
}

function projectCountLabel(count: number) {
  return `${count} project${count === 1 ? '' : 's'}`
}

export function ProjectLibraryMenuSlot({
  library,
  projectLibraryTypes,
  onImportProject,
}: {
  library: ProjectLibrary
  projectLibraryTypes?: ReadonlyMap<string, ProjectLibraryTypeContribution>
  onImportProject?: () => void
}) {
  const LibraryMenuItems = projectLibraryTypes?.get(library.type)?.homeMenuItems
  if (!onImportProject && !LibraryMenuItems) return null

  return (
    <HeaderMenu buttonLabel={`Actions for ${library.title}`}>
      {onImportProject && (
        <Menu.Item>
          <button
            type="button"
            className="menuButton w-full !justify-start"
            onClick={onImportProject}
          >
            <CustomIcon name="importFolder" className="h-4 w-4" aria-hidden />
            Import project
          </button>
        </Menu.Item>
      )}
      {LibraryMenuItems && <LibraryMenuItems library={library} />}
    </HeaderMenu>
  )
}

export function ProjectLibraryPreviewRow({
  library,
  projects,
  query,
  projectStatuses,
  projectActions,
  fileOperations,
  projectShellEnabled = false,
  onDuplicateToLibrary,
  onImportProject,
  projectLibraryDrag,
  projectLibraryTypes,
}: ProjectLibraryPreviewRowProps) {
  const previewProjects =
    query.length > 0
      ? projects
      : projects.slice(0, PROJECT_LIBRARY_PREVIEW_LIMIT)
  const libraryDropTargetProps =
    projectLibraryDrag?.getLibraryDropTargetProps(library)
  const isActiveDropTarget =
    projectLibraryDrag?.isLibraryDragOver(library) ?? false
  const descriptionMarkdown = library.presentation?.descriptionMarkdown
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
      <div className="group flex items-center gap-3 rounded-sm border border-transparent py-1 hover:border-primary/30 hover:bg-primary/5">
        <Link
          to={getProjectLibraryRoute(library)}
          className="flex min-w-0 flex-1 items-center gap-3 !no-underline"
          data-testid="project-library-link"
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
        <Link
          to={getProjectLibraryRoute(library)}
          className="hidden flex-none select-none text-xs text-chalkboard-70 !no-underline dark:text-chalkboard-30 sm:block"
        >
          {projectCountLabel(projects.length)}
        </Link>
        <ProjectLibraryMenuSlot
          library={library}
          projectLibraryTypes={projectLibraryTypes}
          onImportProject={onImportProject}
        />
        <Link
          to={getProjectLibraryRoute(library)}
          aria-label={`Open ${library.title} library`}
          className="flex flex-none !no-underline"
        >
          <CustomIcon
            name="arrowRight"
            className="h-5 w-5 text-chalkboard-60 group-hover:text-primary"
          />
        </Link>
      </div>
      {descriptionMarkdown && (
        <MarkdownText
          as="div"
          text={descriptionMarkdown}
          allowImages={false}
          className="overflow-x-auto break-words text-xs text-2 [&_p+p]:mt-2"
        />
      )}
      {previewProjects.length > 0 ? (
        <ProjectCardList
          projects={previewProjects}
          projectStatuses={projectStatuses}
          projectActions={projectActions}
          fileOperations={fileOperations}
          projectShellEnabled={projectShellEnabled}
          onDuplicateToLibrary={onDuplicateToLibrary}
          projectLibraryDrag={projectLibraryDrag}
          density="compact"
          className="grid w-full grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6"
        />
      ) : (
        <p
          className="rounded-sm border border-dashed border-chalkboard-30 p-4 text-sm text-chalkboard-70 dark:border-chalkboard-70 dark:text-chalkboard-30"
          data-testid="project-library-empty"
        >
          No projects
        </p>
      )}
    </section>
  )
}

interface ProjectCardListProps {
  projects: HomeProjectEntry[]
  projectStatuses: Map<string, ProjectStatus>
  projectActions: HomeProjectActionsService
  fileOperations: Pick<FileOperationsRegistryService, 'stat' | 'readFile'>
  projectShellEnabled?: boolean
  onDuplicateToLibrary: (project: HomeProjectEntry) => void
  projectLibraryDrag?: ProjectLibraryDragController
  density?: 'default' | 'compact'
  className?: string
}

export function ProjectCardList({
  projects,
  projectStatuses,
  projectActions,
  fileOperations,
  projectShellEnabled = false,
  onDuplicateToLibrary,
  projectLibraryDrag,
  density = 'default',
  className = 'grid w-full sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4',
}: ProjectCardListProps) {
  return (
    <ul className={className}>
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
            projectShellEnabled={projectShellEnabled}
            onDuplicateToLibrary={onDuplicateToLibrary}
            {...projectDragProps}
          />
        )
      })}
    </ul>
  )
}
