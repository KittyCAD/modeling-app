import { useConvertIntoProject } from '@src/lib/zookeeper/components/useConvertIntoProject'
import { libraryLink } from '@src/lib/home/libraryLink'
import AppProjectCard from '@src/components/AppProjectCard/AppProjectCard'
import { CustomIcon } from '@src/components/CustomIcon'
import { MarkdownText } from '@src/components/MarkdownText'
import Tooltip from '@src/components/Tooltip'
import type { ProjectStatus } from '@src/hooks/useProjectStatus'
import { libraryHref } from '@src/lib/projectLibraries/navigation'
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
import { type HTMLProps, useRef, useEffect } from 'react'
import { Link } from '@src/lib/navigation/NavigationView'

const PROJECT_LIBRARY_PREVIEW_LIMIT = 6

export type ProjectCardDragProps = Pick<
  HTMLProps<HTMLLIElement>,
  'draggable' | 'onDragStart' | 'onDragEnd'
>

export type ProjectLibraryDropTargetProps = Pick<
  HTMLProps<HTMLElement>,
  'onDragOver' | 'onDragLeave' | 'onDrop'
> & { 'data-project-drag-target'?: boolean }

export interface ProjectLibraryDragController {
  getProjectCardDragProps: (project: HomeProjectEntry) => ProjectCardDragProps
  getLibraryDropTargetProps: (
    library: ProjectLibrary
  ) => ProjectLibraryDropTargetProps
  isLibraryDragOver: (library: ProjectLibrary) => boolean
}

interface ProjectLibraryPreviewRowProps {
  selectLibrary?: (id?: string) => void
  library: ProjectLibrary
  projects: HomeProjectEntry[]
  query: string
  projectStatuses: Map<string, ProjectStatus>
  projectActions: HomeProjectActionsService
  fileOperations: Pick<FileOperationsRegistryService, 'stat' | 'readFile'>
  onDuplicateToLibrary: (project: HomeProjectEntry) => void
  projectLibraryDrag?: ProjectLibraryDragController
  projectLibraryTypes?: ReadonlyMap<string, ProjectLibraryTypeContribution>
}

function projectCountLabel(count: number) {
  return `${count} project${count === 1 ? '' : 's'}`
}

export function ProjectLibraryMenuSlot({
  library,
  projectLibraryTypes,
}: {
  library: ProjectLibrary
  projectLibraryTypes?: ReadonlyMap<string, ProjectLibraryTypeContribution>
}) {
  const Menu = projectLibraryTypes?.get(library.type)?.homeMenu
  return Menu ? <Menu library={library} /> : null
}

export function ProjectLibraryPreviewRow({
  selectLibrary,
  library,
  projects,
  query,
  projectStatuses,
  projectActions,
  fileOperations,
  onDuplicateToLibrary,
  projectLibraryDrag,
  projectLibraryTypes,
}: ProjectLibraryPreviewRowProps) {
  const libraryRoute = libraryHref(library.id)
  const openLibrary = libraryLink(selectLibrary, library.id)
  const previewProjects =
    query.length > 0
      ? projects
      : projects.slice(0, PROJECT_LIBRARY_PREVIEW_LIMIT)
  const previewCount =
    previewProjects.length < projects.length
      ? `Showing ${previewProjects.length} of ${projects.length}`
      : null
  const libraryDropTargetProps =
    projectLibraryDrag?.getLibraryDropTargetProps(library)
  const isActiveDropTarget =
    projectLibraryDrag?.isLibraryDragOver(library) ?? false
  const descriptionMarkdown = library.presentation?.descriptionMarkdown
  const sectionClassName = `-me-1 flex flex-col gap-3 rounded-sm py-2 ${
    isActiveDropTarget
      ? 'outline outline-1 outline-primary bg-primary/5 ring-2 ring-inset ring-primary/30 dark:bg-primary/10'
      : ''
  }`

  return (
    <section
      className={sectionClassName}
      data-testid="project-library-drop-target"
      aria-label={`${library.title} library`}
      {...libraryDropTargetProps}
    >
      <div
        data-library-summary
        className="group flex items-center gap-3 rounded-sm p-1 hover:outline hover:outline-1 hover:outline-primary/30 hover:bg-primary/5"
      >
        <Link
          to={libraryRoute}
          onClick={openLibrary}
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
              data-library-description
              data-testid="project-library-summary-description"
            >
              {getProjectLibrarySummaryDescription(library)}
            </span>
          </span>
        </Link>
        <Link
          to={libraryRoute}
          onClick={openLibrary}
          data-library-count
          className="flex-none select-none text-xs text-2 !no-underline"
        >
          {previewCount
            ? `${previewCount} projects`
            : projectCountLabel(projects.length)}
        </Link>
        <ProjectLibraryMenuSlot
          library={library}
          projectLibraryTypes={projectLibraryTypes}
        />
        <Link
          to={libraryRoute}
          onClick={openLibrary}
          aria-label={`Open ${library.title} library`}
          className="-col-end-1 -me-0.5 flex flex-none !no-underline"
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
          className="overflow-x-auto break-words px-1 text-xs text-2 [&_p+p]:mt-2"
        />
      )}
      {previewProjects.length > 0 ? (
        <ProjectCardList
          projects={previewProjects}
          projectStatuses={projectStatuses}
          projectActions={projectActions}
          fileOperations={fileOperations}
          onDuplicateToLibrary={onDuplicateToLibrary}
          projectLibraryDrag={projectLibraryDrag}
          density="compact"
          className="grid w-full grid-cols-2 gap-3 pe-1 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6"
        />
      ) : (
        <p
          className="rounded-sm border border-dashed border-chalkboard-30 p-4 text-sm text-chalkboard-70 dark:border-chalkboard-70 dark:text-chalkboard-30"
          data-library-empty
          data-testid="project-library-empty"
        >
          No projects
        </p>
      )}
      {previewCount && (
        <p className="m-0 px-1 text-xs text-2">
          {previewCount} &middot;{' '}
          <Link
            to={libraryRoute}
            onClick={openLibrary}
            className="font-medium text-link underline underline-offset-2"
          >
            View all {projectCountLabel(projects.length)}
          </Link>
        </p>
      )}
    </section>
  )
}

interface ProjectCardListProps {
  focusProjectId?: string
  projects: HomeProjectEntry[]
  projectStatuses: Map<string, ProjectStatus>
  projectActions: HomeProjectActionsService
  fileOperations: Pick<FileOperationsRegistryService, 'stat' | 'readFile'>
  onDuplicateToLibrary: (project: HomeProjectEntry) => void
  projectLibraryDrag?: ProjectLibraryDragController
  density?: 'default' | 'compact'
  className?: string
}

export function ProjectCardList({
  focusProjectId,
  projects,
  projectStatuses,
  projectActions,
  fileOperations,
  onDuplicateToLibrary,
  projectLibraryDrag,
  density = 'default',
  className = 'grid sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4',
}: ProjectCardListProps) {
  const convert = useConvertIntoProject()
  const list = useRef<HTMLUListElement>(null)
  const focused = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (!focusProjectId || focused.current === focusProjectId) return
    const link = list.current?.querySelector<HTMLAnchorElement>(
      '[data-focus-project] > a'
    )
    if (!link) return
    focused.current = focusProjectId
    link.focus({ preventScroll: true })
    link.scrollIntoView({ block: 'center' })
  }, [focusProjectId, projects])
  return (
    <ul ref={list} data-project-cards={density} className={className}>
      {projects.map((project) => {
        const projectDragProps =
          projectLibraryDrag?.getProjectCardDragProps(project)

        return (
          <AppProjectCard
            onConvert={convert}
            list
            key={project.id}
            data-focus-project={project.id === focusProjectId || undefined}
            project={project}
            projectActions={projectActions}
            fileOperations={fileOperations}
            projectStatus={
              project.remoteProjectId
                ? projectStatuses.get(project.remoteProjectId)
                : undefined
            }
            density={density}
            onDuplicateToLibrary={onDuplicateToLibrary}
            {...projectDragProps}
          />
        )
      })}
    </ul>
  )
}
