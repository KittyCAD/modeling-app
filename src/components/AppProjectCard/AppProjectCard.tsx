import { CONVERT_TO_KCL_LABEL } from '@src/lib/constants'
import { recentProjectHref, selectedProject } from '@src/lib/workspaces/tabs'
import { projectRoute } from '@src/lib/navigation/paths'
import { openNewTab } from '@src/lib/workspaces/tabTransition'
import {
  libraryListStyles,
  listProjectCardClassNames,
} from '@src/lib/designAreas/libraryListStyles'
import {
  editedLabel,
  projectDetails,
} from '@src/lib/designAreas/projectDetails'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { useSignals } from '@preact/signals-react/runtime'
import { workspaceTabHistory } from '@src/lib/workspaces/tabs'
import {
  type ProjectCardClassNames,
  ProjectCard as UiProjectCard,
} from '@kittycad/ui-components'
import { ProjectCardRenameForm } from '@src/components/AppProjectCard/ProjectCardRenameForm'
import { ProjectCopyDialog } from '@src/components/AppProjectCard/ProjectCopyDialog'
import {
  AquariumStatusBadge,
  getAquariumStatusBadge,
} from '@src/components/AquariumStatusBadge'
import { ContextMenu, ContextMenuItem } from '@src/components/ContextMenu'
import { CustomIcon } from '@src/components/CustomIcon'
import { DeleteConfirmationDialog } from '@src/components/DeleteProjectDialog'
import Tooltip from '@src/components/Tooltip'
import { Spinner } from '@src/components/Spinner'
import type { ProjectStatus } from '@src/hooks/useProjectStatus'
import { useProjectThumbnailUrl } from '@src/hooks/useProjectThumbnailUrl'
import { ProjectThumbnailProgress } from '@src/components/ProjectThumbnailProgress'
import { activeProjectEntry } from '@src/lib/homeProjects/projectRowState'
import { getHomeProjectOpenState } from '@src/lib/homeProjectActions'
import { useApp } from '@src/lib/boot'
import { getHomeProjectDisplayName } from '@src/lib/homeProjects'
import { getProjectDisplayName } from '@src/lib/projectDisplayName'
import { ProjectDeleteDialog } from '@src/lib/homeProjects/ProjectDeleteDialog'
import { reportRejection, trap } from '@src/lib/trap'
import { toSync } from '@src/lib/utils'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import type {
  HomeProjectActionsService,
  HomeProjectEntry,
} from '@src/registry/contracts/homeProjects'
import type { FormEvent, HTMLAttributes } from 'react'
import { useEffect, useRef, useState } from 'react'
import { useHotkeys } from 'react-hotkeys-hook'
import { Link, useNavigation } from '@src/lib/navigation/NavigationView'

type AppProjectCardProps = HTMLAttributes<HTMLLIElement> & {
  list?: boolean
  projectLabel?: string
  projectWorkspace?: string
  project: HomeProjectEntry
  projectActions: HomeProjectActionsService
  fileOperations: Pick<FileOperationsRegistryService, 'readFile'>
  projectStatus?: ProjectStatus
  density?: 'default' | 'compact'
  onConvert?: (project: HomeProjectEntry) => void
  onDuplicateToLibrary?: (project: HomeProjectEntry) => void
}

const compactProjectCardClassNames: ProjectCardClassNames = {
  thumbnailFrame:
    'h-24 relative overflow-hidden bg-gradient-to-b from-transparent to-primary/10 rounded-t-sm',
  body: 'pb-2 flex flex-col flex-grow flex-auto gap-1 rounded-b-sm',
  title: 'font-sans relative z-0 p-2 text-sm truncate',
}

function getCloudSyncFailureTooltip(project: HomeProjectEntry) {
  return (
    project.syncFailure?.message ||
    'Cloud sync cannot upload local changes right now.'
  )
}

function getDisplayedTime(dateTimeMs: number) {
  const date = new Date(dateTimeMs)
  const startOfToday = new Date()
  startOfToday.setHours(0, 0, 0, 0)
  return date.getTime() < startOfToday.getTime()
    ? date.toLocaleDateString()
    : date.toLocaleTimeString()
}

function AppProjectCard({
  list = false,
  projectLabel,
  projectWorkspace,
  project,
  projectActions,
  fileOperations,
  projectStatus,
  density = 'default',
  onConvert,
  onDuplicateToLibrary,
  ...props
}: AppProjectCardProps) {
  useSignals()
  const app = useApp()
  const cardRef = useRef<HTMLLIElement>(null)
  const [isInView, setIsInView] = useState(false)
  const remoteProjectId = project.remoteProjectId
  const hasLocalThumbnail = project.thumbnail?.type === 'local'

  useEffect(() => {
    const card = cardRef.current
    if (!card) {
      return
    }

    const observer = new IntersectionObserver(([entry]) => {
      setIsInView(entry.isIntersecting)
    })
    observer.observe(card)
    return () => observer.disconnect()
  }, [])

  const { navigate, entry } = useNavigation()
  const [initialRenameValue, setInitialRenameValue] = useState<string>()
  const isEditing = initialRenameValue !== undefined
  useHotkeys('esc', () => setInitialRenameValue(undefined))
  const [isOpening, setIsOpening] = useState(false)
  const tabs = app.registry.optional(workspaceTabsService)
  const activeTab = tabs?.items.value.find(
    (item) => item.id === tabs.activeId.value
  )
  const isCurrent =
    list && tabs && activeProjectEntry([project], selectedProject(tabs))
  const requestedWorkspace = projectWorkspace ?? tabs?.projectDestination
  const workspaceHref =
    activeTab || requestedWorkspace
      ? recentProjectHref(project, requestedWorkspace)
      : undefined
  const {
    canOpen,
    isBusy,
    pendingAction,
    busyReason,
    openDisabledReason,
    readOnlyProjectDescription,
    editDisabledReason,
    hasCloudConflict,
    hasCloudSyncFailure,
    hasDuplicateProjectId,
    hasDuplicateRealizations,
  } = getHomeProjectOpenState(
    project,
    projectActions,
    !!(workspaceHref || project.defaultFile || project.remoteProjectId),
    isOpening
  )
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false)
  const [isReviewingDuplicates, setIsReviewingDuplicates] = useState(false)
  const [isSeparatingProjectCopies, setIsSeparatingProjectCopies] =
    useState(false)
  const [selectedDuplicatePaths, setSelectedDuplicatePaths] = useState<
    Set<string>
  >(new Set())
  const aquariumStatusBadge = getAquariumStatusBadge(projectStatus)
  const projectPath = project.localProjectPath ?? project.projectPath
  const imageUrl = useProjectThumbnailUrl(
    hasLocalThumbnail || isInView ? project.thumbnail : undefined,
    projectPath,
    fileOperations,
    isInView && remoteProjectId && !hasLocalThumbnail
      ? { id: remoteProjectId, watch: projectActions.watchRemoteThumbnail }
      : undefined
  )
  /** "Optimistic" in that it updates before any remote/cloud sync completes, and may be rolled back on failure to sync. */
  const [optimisticProjectName, setOptimisticProjectName] = useState<{
    projectId: string
    name: string
    modified: number
  } | null>(null)

  const inputRef = useRef<HTMLInputElement>(null)
  const savedTitle = project.title || project.name
  const displayedProject =
    optimisticProjectName?.projectId === project.id
      ? {
          ...project,
          title: optimisticProjectName.name,
          modified: Math.max(
            project.modified ?? Number.NEGATIVE_INFINITY,
            optimisticProjectName.modified
          ),
        }
      : project

  function handleSave(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (isBusy) return
    setInitialRenameValue(undefined)
    if (inputRef.current?.value === initialRenameValue) {
      return
    }
    const newProjectName = new FormData(e.currentTarget).get('newProjectName')
    const nextTitle =
      project.source === 'local' && typeof newProjectName === 'string'
        ? getProjectDisplayName({ name: project.name, title: newProjectName })
        : newProjectName

    if (typeof nextTitle === 'string' && nextTitle !== savedTitle) {
      setOptimisticProjectName({
        projectId: project.id,
        name: nextTitle,
        modified: Date.now(),
      })
    } else {
      setOptimisticProjectName(null)
    }

    projectActions.rename(project, String(newProjectName)).catch((error) => {
      setOptimisticProjectName(null)
      trap(error)
    })
  }

  useEffect(() => {
    if (!isEditing) {
      return
    }

    // Headless UI restores focus in an unmount microtask. This effect runs
    // after that cleanup has queued, so select the committed rename input
    // after the old focus owner releases it, without a timer or extra frame.
    let cancelled = false
    queueMicrotask(() => {
      if (cancelled || !inputRef.current) {
        return
      }

      inputRef.current.focus()
      inputRef.current.select()
    })

    return () => {
      cancelled = true
    }
  }, [isEditing])

  useEffect(() => {
    setOptimisticProjectName((optimisticName) => {
      if (!optimisticName) {
        return null
      }
      if (
        optimisticName.projectId !== project.id ||
        optimisticName.name === savedTitle
      ) {
        return null
      }
      return optimisticName
    })
  }, [project.id, savedTitle])

  const projectName = getHomeProjectDisplayName(displayedProject)
  const canRename = projectActions.canRename(project)
  const canDelete = projectActions.canDelete(project)
  const canReviewDuplicateRealizations =
    projectActions.canReviewDuplicateRealizations(project)
  const canSeparateProjectCopies =
    projectActions.canSeparateProjectCopies(project)
  const duplicateRealizations = project.duplicateRealizations ?? []
  const projectCopyPaths = project.localProjectPath
    ? [project.localProjectPath, ...(project.duplicateProjectIdPaths ?? [])]
    : []
  const canDuplicateToLibrary = Boolean(
    onDuplicateToLibrary && projectActions.canDuplicateToLibrary(project)
  )
  const openHref = canOpen
    ? (workspaceHref ?? recentProjectHref(project) ?? '')
    : ''
  const badges = (readOnlyProjectDescription ||
    hasCloudConflict ||
    hasCloudSyncFailure ||
    aquariumStatusBadge ||
    hasDuplicateRealizations ||
    hasDuplicateProjectId) && (
    <>
      {readOnlyProjectDescription && (
        <span
          className="pointer-events-auto rounded bg-chalkboard-20 px-1.5 py-0.5 text-[10px] font-medium text-chalkboard-90 dark:bg-chalkboard-80 dark:text-chalkboard-10"
          data-project-view-only-badge
          data-testid="project-status-badge"
        >
          View-only
          <Tooltip
            position="top-right"
            contentClassName="max-w-[min(20rem,30vw)]"
          >
            {readOnlyProjectDescription}
          </Tooltip>
        </span>
      )}
      {hasCloudConflict && (
        <span
          className="status-iris rounded px-1.5 py-0.5 text-[10px] font-medium"
          data-testid="cloud-conflict-badge"
        >
          Cloud conflict
        </span>
      )}
      {hasCloudSyncFailure && (
        <span
          className="status-rose rounded px-1.5 py-0.5 text-[10px] font-medium"
          data-testid="cloud-sync-blocked-badge"
        >
          Cloud sync blocked
          <Tooltip>{getCloudSyncFailureTooltip(project)}</Tooltip>
        </span>
      )}
      {aquariumStatusBadge && projectStatus && (
        <AquariumStatusBadge
          projectStatus={projectStatus}
          className="whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] font-medium leading-none shadow-sm ring-1 ring-inset"
        />
      )}
      {hasDuplicateRealizations && (
        <span
          className="rounded bg-chalkboard-20 px-1.5 py-0.5 text-[10px] font-medium text-chalkboard-90 dark:bg-chalkboard-80 dark:text-chalkboard-10"
          data-testid="project-duplicate-copies-badge"
        >
          Duplicate copies
        </span>
      )}
      {hasDuplicateProjectId && (
        <span
          className="pointer-events-auto status-iris rounded px-1.5 py-0.5 text-[10px] font-medium"
          data-testid="project-duplicate-id-badge"
        >
          Shared history
          <span className="sr-only">
            . Project copies share Zookeeper history. Separate them by
            right-clicking and selecting "Separate project copies".
          </span>
          <Tooltip>
            Project copies share Zookeeper history. <br />
            Separate them by right-clicking and selecting "Separate project
            copies".
          </Tooltip>
        </span>
      )}
    </>
  )

  const cardLabel =
    displayedProject === project ? (projectLabel ?? projectName) : projectName
  const summary = list ? projectDetails(displayedProject) : undefined
  const details = (
    <>
      {project.kclFileCount !== undefined && (
        <span className={list ? undefined : 'px-2 text-chalkboard-60 text-xs'}>
          {project.source === 'local' &&
          project.status === 'local' &&
          !remoteProjectId &&
          !project.cloudRelationshipId &&
          !project.readWriteAccess &&
          project.defaultFile === '' &&
          project.kclFileCount === 0 &&
          project.directoryCount === 0 ? (
            'Check folder access'
          ) : (
            <>
              <span data-testid="project-file-count">
                {project.kclFileCount}
              </span>{' '}
              file{project.kclFileCount === 1 ? '' : 's'}{' '}
            </>
          )}
          {(project.directoryCount ?? 0) > 0 && (
            <>
              {'/ '}
              <span data-testid="project-folder-count">
                {project.directoryCount}
              </span>{' '}
              folder{project.directoryCount === 1 ? '' : 's'}
            </>
          )}
        </span>
      )}
      {summary ? (
        <span>
          <span className="sr-only">{editedLabel}</span>
          <span
            data-testid="project-edit-date"
            title={
              displayedProject.modified != null
                ? new Date(displayedProject.modified).toLocaleString()
                : undefined
            }
          >
            {summary.edited}
          </span>
        </span>
      ) : (
        <span className="px-2 text-chalkboard-60 text-xs">
          Edited{' '}
          <span data-testid="project-edit-date">
            {displayedProject.modified != null
              ? getDisplayedTime(displayedProject.modified)
              : 'never'}
          </span>
        </span>
      )}
    </>
  )

  const dialogs = (
    <>
      {isConfirmingDelete && (
        <ProjectDeleteDialog
          project={project}
          projectName={projectName}
          actions={projectActions}
          busy={isBusy}
          onDismiss={() => setIsConfirmingDelete(false)}
        />
      )}
      {isReviewingDuplicates && (
        <DeleteConfirmationDialog
          title="Review Duplicate Copies"
          onConfirm={toSync(
            async () => {
              if (isBusy) return
              setIsReviewingDuplicates(false)
              await projectActions.deleteDuplicateRealizations(
                project,
                Array.from(selectedDuplicatePaths)
              )
            },
            (error) => {
              trap(error)
            }
          )}
          onDismiss={() => setIsReviewingDuplicates(false)}
        >
          <p className="my-4 text-wrap break-words">
            Select duplicate local project folders to permanently delete. The
            canonical folder will be kept.
          </p>
          <ul className="my-4 flex max-h-72 flex-col gap-2 overflow-y-auto text-sm">
            {duplicateRealizations.map((duplicate) => (
              <li key={duplicate.localProjectPath}>
                <label className="flex items-start gap-2 rounded border border-chalkboard-30 p-2 dark:border-chalkboard-80">
                  <span className="sr-only">Select duplicate copy</span>
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={selectedDuplicatePaths.has(
                      duplicate.localProjectPath
                    )}
                    onChange={(event) => {
                      const checked = event.currentTarget.checked
                      const duplicatePath = duplicate.localProjectPath
                      setSelectedDuplicatePaths((paths) => {
                        const nextPaths = new Set(paths)
                        if (checked) {
                          nextPaths.add(duplicatePath)
                        } else {
                          nextPaths.delete(duplicatePath)
                        }
                        return nextPaths
                      })
                    }}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block break-words font-medium">
                      {duplicate.title ||
                        duplicate.localProjectName ||
                        duplicate.localProjectPath}
                    </span>
                    <span className="block break-all text-chalkboard-60 text-xs">
                      {duplicate.localProjectPath}
                    </span>
                    <span className="block text-chalkboard-60 text-xs">
                      {duplicate.duplicateRisk}
                      {duplicate.libraryTitles.length > 0
                        ? ` in ${duplicate.libraryTitles.join(', ')}`
                        : ''}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </DeleteConfirmationDialog>
      )}
      {isSeparatingProjectCopies && project.localProjectPath && (
        <ProjectCopyDialog
          projectPaths={projectCopyPaths}
          initialKeepProjectPath={project.localProjectPath}
          onConfirm={(keepProjectPath) => {
            if (isBusy) return
            setIsSeparatingProjectCopies(false)
            void projectActions
              .separateProjectCopies(project, keepProjectPath)
              .catch(trap)
          }}
          onDismiss={() => setIsSeparatingProjectCopies(false)}
        />
      )}
    </>
  )

  function openProject(newTab: boolean) {
    if (!canOpen || isBusy) return
    setIsOpening(true)
    void (async () => {
      if (workspaceHref) {
        if (!newTab && !projectWorkspace && tabs?.projectDestination) {
          await tabs.selectProject(project)
          setIsOpening(false)
          return
        }
        if (
          newTab ||
          (activeTab && activeTab.scope !== 'global' && !requestedWorkspace)
        ) {
          await openNewTab(tabs, navigate, workspaceHref)
          setIsOpening(false)
          return
        }
        const id = tabs?.activeId.peek()
        await navigate(workspaceHref, {
          state: id ? workspaceTabHistory(id) : undefined,
        })
        // Libraries can stay mounted after navigation.
        if (requestedWorkspace) setIsOpening(false)
        return
      }
      const result = await projectActions.open(project)
      if (result?.defaultFile) {
        // Navigation can finish before React commits the next view. Keep
        // this card busy until it unmounts after a successful handoff.
        await navigate(projectRoute(result.address))
      } else {
        setIsOpening(false)
      }
    })().catch((error: unknown) => {
      setIsOpening(false)
      reportRejection(error)
    })
  }

  return (
    <UiProjectCard
      {...props}
      rootRef={cardRef}
      title={
        <>
          <span className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate">{cardLabel}</span>
            {(!list || pendingAction) && (
              <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center text-chalkboard-60 dark:text-chalkboard-30">
                {readOnlyProjectDescription && !pendingAction && (
                  <span data-project-view-only-icon className="hidden" title="">
                    <CustomIcon
                      name="lockClosed"
                      role="img"
                      aria-label="View-only"
                      className="h-5 w-5 shrink-0"
                    />
                    <Tooltip
                      position="right"
                      keepInViewport
                      contentClassName="max-w-[min(18rem,80vw)] whitespace-normal text-left text-xs"
                    >
                      {readOnlyProjectDescription}
                    </Tooltip>
                  </span>
                )}
                {pendingAction && (
                  <span
                    role="status"
                    aria-label={`${pendingAction} project ${cardLabel}`}
                  >
                    <Spinner aria-hidden="true" className="h-4 w-4" />
                    <span className="sr-only">{pendingAction} project...</span>
                  </span>
                )}
              </span>
            )}
          </span>
          {list && badges && (
            <span className="mt-1 flex flex-wrap gap-1 *:flex *:items-center">
              {badges}
            </span>
          )}
        </>
      }
      titleText={cardLabel}
      canOpen={canOpen && !isBusy}
      aria-busy={isBusy}
      isEditing={isEditing}
      thumbnailUrl={imageUrl}
      thumbnailOverlay={<ProjectThumbnailProgress path={projectPath} />}
      thumbnailFallback={
        list ? (
          <CustomIcon name="model" aria-hidden="true" className="w-6" />
        ) : undefined
      }
      badges={list ? undefined : badges}
      details={
        list ? (
          <div className={libraryListStyles.metadata}>{details}</div>
        ) : (
          details
        )
      }
      renderContextMenu={({ menuTargetElement }) => (
        <ContextMenu
          className="studio-menu"
          menuTargetElement={menuTargetElement}
          items={[
            ...(onConvert
              ? [
                  <ContextMenuItem
                    key="convert"
                    icon="file"
                    disabled={!!editDisabledReason}
                    disabledReason={editDisabledReason}
                    onClick={() => onConvert(project)}
                  >
                    {CONVERT_TO_KCL_LABEL}
                  </ContextMenuItem>,
                ]
              : []),
            <ContextMenuItem
              key="duplicate"
              icon="clone"
              disabled={!canDuplicateToLibrary || isBusy}
              disabledReason={
                busyReason ?? 'No destination library is available.'
              }
              data-testid="project-card-context-duplicate"
              onClick={() => onDuplicateToLibrary?.(project)}
            >
              Duplicate project
            </ContextMenuItem>,
            <ContextMenuItem
              key="change-library"
              icon="cloud"
              disabled={!project.changeLibrary || isBusy}
              disabledReason={
                project.source === 'local' && !project.changeLibrary
                  ? 'Only available for Cloud projects.'
                  : (busyReason ??
                    (project.readWriteAccess
                      ? 'This project needs an available Cloud library and up-to-date project details.'
                      : 'You need edit access to move this project.'))
              }
              onClick={project.changeLibrary}
            >
              Move project
            </ContextMenuItem>,
            <ContextMenuItem
              key="rename"
              icon="sketch"
              disabled={!canRename || isBusy}
              disabledReason={
                busyReason ??
                'This project cannot be renamed from this library.'
              }
              data-testid="project-card-context-rename"
              onClick={() => setInitialRenameValue(projectName)}
            >
              Rename project
            </ContextMenuItem>,
            ...(hasDuplicateRealizations
              ? [
                  <ContextMenuItem
                    key="review-duplicate-copies"
                    icon="glasses"
                    disabled={!canReviewDuplicateRealizations || isBusy}
                    disabledReason={
                      busyReason ??
                      'Duplicate copies cannot be reviewed from this library.'
                    }
                    data-testid="project-card-context-review-duplicate-copies"
                    onClick={() => {
                      setSelectedDuplicatePaths(
                        new Set(
                          duplicateRealizations.map(
                            (duplicate) => duplicate.localProjectPath
                          )
                        )
                      )
                      setIsReviewingDuplicates(true)
                    }}
                  >
                    Review duplicate copies
                  </ContextMenuItem>,
                ]
              : []),
            ...(hasDuplicateProjectId
              ? [
                  <ContextMenuItem
                    key="separate-project-copies"
                    icon="split"
                    disabled={!canSeparateProjectCopies || isBusy}
                    disabledReason={
                      busyReason ??
                      'This project needs write access and a local copy.'
                    }
                    data-testid="project-card-context-separate-project-copies"
                    onClick={() => setIsSeparatingProjectCopies(true)}
                  >
                    Separate project copies
                  </ContextMenuItem>,
                ]
              : []),
            <ContextMenuItem
              key="delete"
              icon="trash"
              disabled={!canDelete || isBusy}
              disabledReason={
                busyReason ??
                'This project cannot be deleted from this library.'
              }
              data-testid="project-card-context-delete"
              onClick={() => setIsConfirmingDelete(true)}
            >
              Delete project
            </ContextMenuItem>,
          ]}
        />
      )}
      classNames={
        list
          ? listProjectCardClassNames
          : density === 'compact'
            ? compactProjectCardClassNames
            : undefined
      }
      renameForm={
        <ProjectCardRenameForm
          onSubmit={handleSave}
          onInput={() => {
            const input = inputRef.current
            input?.setCustomValidity(
              input.value.trim() ? '' : 'Enter a project name.'
            )
          }}
          className={
            list ? libraryListStyles.rename : 'flex items-center gap-2 p-2'
          }
          onClick={(e) => e.stopPropagation()}
          projectName={projectName}
          onDismiss={() => setInitialRenameValue(undefined)}
          ref={inputRef}
        />
      }
      dialogs={dialogs}
      onOpen={(event) => {
        event.preventDefault()
        openProject(event.metaKey || event.ctrlKey)
      }}
      renderOpenLink={({ href: _href, children, ...linkProps }) => (
        <Link
          {...linkProps}
          to={openHref}
          aria-current={
            isCurrent ||
            (requestedWorkspace && openHref.split('?')[0] === entry.pathname)
              ? 'page'
              : undefined
          }
          aria-description={openDisabledReason ?? readOnlyProjectDescription}
          aria-disabled={!canOpen || isBusy}
        >
          {children}
          {list && (
            <span className={libraryListStyles.current} aria-hidden="true">
              <span className="size-1.5 shrink-0 rounded-full bg-primary" />
              Current
            </span>
          )}
          {openDisabledReason && (
            <Tooltip position="bottom" aria-hidden="true">
              {openDisabledReason}
            </Tooltip>
          )}
        </Link>
      )}
    />
  )
}

export default AppProjectCard
