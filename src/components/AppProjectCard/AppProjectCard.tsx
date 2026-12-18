import {
  libraryListStyles,
  listProjectCardClassNames,
} from '@src/lib/designAreas/libraryListStyles'
import {
  editedLabel,
  projectDetails,
} from '@src/lib/designAreas/projectDetails'
import {
  LibraryListContext,
  LibraryNavigation,
} from '@src/lib/home/LibraryNavigation'
import { CustomIcon } from '@src/components/CustomIcon'
import { projectRoute } from '@src/lib/routePaths'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { useSignals } from '@preact/signals-react/runtime'
import { homeProjectOpenTarget } from '@src/lib/homeProjects/openTarget'
import {
  workspaceTabHistory,
  newWorkspaceTabHistory,
} from '@src/lib/workspaces/tabs'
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
import { DeleteConfirmationDialog } from '@src/components/DeleteProjectDialog'
import Tooltip from '@src/components/Tooltip'
import { Spinner } from '@src/components/Spinner'
import type { ProjectStatus } from '@src/hooks/useProjectStatus'
import { useProjectThumbnailUrl } from '@src/hooks/useProjectThumbnailUrl'
import { ProjectThumbnailProgress } from '@src/components/ProjectThumbnailProgress'
import { useApp } from '@src/lib/boot'
import {
  getHomeProjectDeleteWarningMessage,
  getHomeProjectDisplayName,
  shouldPreserveRemoteOnHomeProjectDelete,
} from '@src/lib/homeProjects'
import { reportRejection, trap } from '@src/lib/trap'
import { toSync } from '@src/lib/utils'
import { HomeProjectConversations } from '@src/lib/zookeeper/components/HomeProjectConversations'
import {
  zookeeperHomeService,
  zookeeperQuickPromptService,
} from '@src/lib/zookeeper/registry/contract'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import type {
  HomeProjectActionsService,
  HomeProjectEntry,
} from '@src/registry/contracts/homeProjects'
import type { FormEvent, HTMLAttributes } from 'react'
import { useContext, useEffect, useRef, useState } from 'react'
import { useHotkeys } from 'react-hotkeys-hook'
// eslint-disable-next-line zds/no-react-router-hooks -- URL-state migration: project-card opening and creation (useNavigate).
import { Link, NavLink, useNavigate } from 'react-router-dom'

type AppProjectCardProps = HTMLAttributes<HTMLLIElement> & {
  project: HomeProjectEntry
  projectActions: HomeProjectActionsService
  fileOperations: Pick<FileOperationsRegistryService, 'readFile'>
  projectStatus?: ProjectStatus
  density?: 'default' | 'compact'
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
  project,
  projectActions,
  fileOperations,
  projectStatus,
  density = 'default',
  onDuplicateToLibrary,
  ...props
}: AppProjectCardProps) {
  useSignals()
  const app = useApp()
  const quickPrompt = app.registry.optional(zookeeperQuickPromptService)
  const homeConversations = app.registry.optional(zookeeperHomeService)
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

  const navigate = useNavigate()
  useHotkeys('esc', () => setIsEditing(false))
  const [isEditing, setIsEditing] = useState(false)
  const [isOpening, setIsOpening] = useState(false)
  const pendingAction =
    projectActions.pendingActions.value.get(project.id) ??
    (isOpening ? 'Opening' : undefined)
  const isBusy = pendingAction !== undefined
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false)
  const [isReviewingDuplicates, setIsReviewingDuplicates] = useState(false)
  const [isSeparatingProjectCopies, setIsSeparatingProjectCopies] =
    useState(false)
  const [selectedDuplicatePaths, setSelectedDuplicatePaths] = useState<
    Set<string>
  >(new Set())
  const aquariumStatusBadge = getAquariumStatusBadge(projectStatus)
  const hasCloudConflict = Boolean(project.conflict && project.localProjectPath)
  const hasCloudSyncFailure = Boolean(project.syncFailure)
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
  const projectDisplayName = getHomeProjectDisplayName(project)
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
    const newProjectName = new FormData(e.currentTarget).get('newProjectName')

    if (
      typeof newProjectName === 'string' &&
      newProjectName !== projectDisplayName
    ) {
      setOptimisticProjectName({
        projectId: project.id,
        name: newProjectName,
        modified: Date.now(),
      })
    } else {
      setOptimisticProjectName(null)
    }

    setIsEditing(false)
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
        optimisticName.name === projectDisplayName
      ) {
        return null
      }
      return optimisticName
    })
  }, [project.id, projectDisplayName])

  const projectName = getHomeProjectDisplayName(displayedProject)
  const canRename = projectActions.canRename(project)
  const canDelete = projectActions.canDelete(project)
  const list = useContext(LibraryListContext)
  const navigation = useContext(LibraryNavigation)
  const ProjectLink = navigation ? NavLink : Link
  const tabs = app.registry.optional(workspaceTabsService)
  const tabId = tabs?.activeId.value
  const libraryTarget = homeProjectOpenTarget(project, projectActions)
  const destination = tabId
    ? homeProjectOpenTarget(project, projectActions, (href, newTab) =>
        navigation?.projectWorkspace && !newTab && tabs
          ? tabs.openProject(project, navigation.projectWorkspace)
          : navigate(href, {
              state:
                newTab || navigation
                  ? newWorkspaceTabHistory
                  : workspaceTabHistory(tabId),
            })
      )
    : libraryTarget
  const canOpen = !!destination
  const canReviewDuplicateRealizations =
    projectActions.canReviewDuplicateRealizations(project)
  const canSeparateProjectCopies =
    projectActions.canSeparateProjectCopies(project)
  const duplicateRealizations = project.duplicateRealizations ?? []
  const hasDuplicateRealizations = duplicateRealizations.length > 0
  const hasDuplicateProjectId = Boolean(project.duplicateProjectIdPaths?.length)
  const projectCopyPaths = project.localProjectPath
    ? [project.localProjectPath, ...(project.duplicateProjectIdPaths ?? [])]
    : []
  const canDuplicateToLibrary = Boolean(
    onDuplicateToLibrary && projectActions.canDuplicateToLibrary(project)
  )
  const deleteProjectDisplayName = projectName || 'this file'
  const deleteWarningMessage = getHomeProjectDeleteWarningMessage(
    project,
    deleteProjectDisplayName
  )
  const deleteConfirmationMessage = shouldPreserveRemoteOnHomeProjectDelete(
    project
  )
    ? `Are you sure you want to delete the local copy of "${deleteProjectDisplayName}"? This action cannot be undone.`
    : `Are you sure you want to delete "${deleteProjectDisplayName}"? This action cannot be undone.`
  const openHref = project.localProjectPath
    ? projectRoute({ type: 'local', path: project.localProjectPath })
    : remoteProjectId
      ? projectRoute({ type: 'cloud', projectId: remoteProjectId })
      : projectPath
        ? projectRoute({ type: 'local', path: projectPath })
        : ''
  const readOnlyProjectDescription =
    project.source === 'remote' && !project.readWriteAccess
      ? 'You have view-only access to this project since you are not the author. Duplicate as your own to get edit access.'
      : undefined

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
          className="rounded bg-warn-20 px-1.5 py-0.5 text-[10px] font-medium text-warn-90 dark:bg-warn-80 dark:text-warn-10"
          data-testid="cloud-conflict-badge"
        >
          Cloud conflict
        </span>
      )}
      {hasCloudSyncFailure && (
        <span
          className="rounded bg-destroy-10 px-1.5 py-0.5 text-[10px] font-medium text-destroy-80 dark:bg-destroy-80 dark:text-destroy-10"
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
          className="pointer-events-auto rounded bg-warn-20 px-1.5 py-0.5 text-[10px] font-medium text-warn-90 dark:bg-warn-80 dark:text-warn-10"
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

  const summary = list ? projectDetails(displayedProject) : undefined
  const details = (
    <>
      {project.kclFileCount !== undefined && (
        <span
          className={
            list ? libraryListStyles.count : 'px-2 text-chalkboard-60 text-xs'
          }
        >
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
        <span className={libraryListStyles.edited}>
          <span className="block text-2">{editedLabel}</span>
          <span
            data-testid="project-edit-date"
            title={
              displayedProject.modified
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
            {displayedProject.modified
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
        <DeleteConfirmationDialog
          title="Delete Project"
          onConfirm={toSync(
            async () => {
              if (isBusy) return
              setIsConfirmingDelete(false)
              await projectActions.delete(project)
            },
            (error) => {
              trap(error)
            }
          )}
          onDismiss={() => setIsConfirmingDelete(false)}
        >
          <p className="my-4 text-wrap break-words">{deleteWarningMessage}</p>
          <p className="my-4 text-wrap break-words">
            {deleteConfirmationMessage}
          </p>
        </DeleteConfirmationDialog>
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

  function openProject({
    newTab,
    message,
    conversationId,
  }: {
    newTab?: boolean
    message?: string
    conversationId?: string
  }) {
    if (!canOpen || isBusy) return
    setIsOpening(true)
    void (async () => {
      const target = message || conversationId ? libraryTarget : destination
      if (!target) {
        setIsOpening(false)
        return
      }
      if (target.kind === 'workspace') {
        await target.open(newTab)
        if (navigation) setIsOpening(false)
        return
      }
      const result = await projectActions.open(project)
      if (result?.defaultFile) {
        // Navigation can finish before React commits the next view. Keep
        // this card busy until it unmounts after a successful handoff.
        const path = result.localProjectPath ?? projectPath
        if (quickPrompt && message && path) {
          await quickPrompt.openWithPrompt(path, message, result.address)
        } else {
          if (conversationId && path) {
            homeConversations?.selectConversation(path, conversationId)
          }
          await navigate(projectRoute(result.address))
        }
      } else {
        setIsOpening(false)
      }
    })().catch((error: unknown) => {
      setIsOpening(false)
      if (message) trap(error)
      else reportRejection(error)
    })
  }

  const busyReason = isBusy
    ? 'Wait for the current project action to finish.'
    : undefined

  const openDisabledReason =
    busyReason ??
    (!canOpen
      ? !project.readWriteAccess
        ? 'You need access to open this project.'
        : !project.defaultFile && !project.remoteProjectId
          ? 'This project has no file to open.'
          : 'This project cannot be opened from this library.'
      : undefined)

  return (
    <UiProjectCard
      {...props}
      rootRef={cardRef}
      title={
        <>
          {' '}
          <span className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate">{projectName}</span>
            <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center text-chalkboard-60 dark:text-chalkboard-30">
              {pendingAction && (
                <span
                  role="status"
                  aria-label={`${pendingAction} project ${projectName}`}
                >
                  <Spinner aria-hidden="true" className="h-4 w-4" />
                  <span className="sr-only">{pendingAction} project...</span>
                </span>
              )}
            </span>
          </span>
          {list && badges && (
            <span className="mt-1 flex flex-wrap gap-1">{badges}</span>
          )}
        </>
      }
      titleText={projectName}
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
      details={details}
      footer={
        !list &&
        app.auth.isLoggedIn.value &&
        homeConversations && (
          <HomeProjectConversations
            project={project}
            service={homeConversations}
            getEditor={() => app.singletons.kclManager}
            onOpen={(conversationId) => openProject({ conversationId })}
            onStart={
              quickPrompt && project.readWriteAccess && libraryTarget
                ? (message) => openProject({ message })
                : undefined
            }
            disabled={isBusy}
          />
        )
      }
      renderContextMenu={({ menuTargetElement }) => (
        <ContextMenu
          menuTargetElement={menuTargetElement}
          items={[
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
              onClick={() => setIsEditing(true)}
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
          className={
            list ? libraryListStyles.rename : 'flex items-center gap-2 p-2'
          }
          onClick={(e) => e.stopPropagation()}
          projectName={projectName}
          onDismiss={() => setIsEditing(false)}
          ref={inputRef}
        />
      }
      dialogs={dialogs}
      onOpen={(event) => {
        event.preventDefault()
        openProject({ newTab: event.metaKey || event.ctrlKey })
      }}
      renderOpenLink={({ href: _href, children, ...linkProps }) => (
        <ProjectLink
          {...linkProps}
          to={openHref}
          aria-description={openDisabledReason ?? readOnlyProjectDescription}
          aria-disabled={!canOpen || isBusy}
        >
          {children}
          {openDisabledReason && (
            <Tooltip position="bottom" aria-hidden="true">
              {openDisabledReason}
            </Tooltip>
          )}
        </ProjectLink>
      )}
    />
  )
}

export default AppProjectCard
