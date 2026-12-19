import { Menu, Portal } from '@headlessui/react'
import { useSignalEffect } from '@preact/signals-react'
import { useSignals } from '@preact/signals-react/runtime'
import { useEffect, useId, useRef, useState } from 'react'
import { ActionButton } from '@src/components/ActionButton'
import { getActionButtonClasses } from '@src/components/actionButtonStyles'
import { ProjectCardRenameForm } from '@src/components/AppProjectCard/ProjectCardRenameForm'
import { CustomIcon } from '@src/components/CustomIcon'
import { DeleteConfirmationDialog } from '@src/components/DeleteProjectDialog'
import { useProjectThumbnailUrl } from '@src/hooks/useProjectThumbnailUrl'
import {
  headerMenuItemClassName,
  headerMenuPanelClassName,
} from '@src/lib/appHeader/HeaderMenu'
import { useApp } from '@src/lib/boot'
import { selectCommand } from '@src/lib/commandUtils'
import {
  findHomeProjectByPath,
  getHomeProjectDeleteWarningMessage,
  getHomeProjectDisplayName,
  getHomeProjectDeleteConfirmationMessage,
} from '@src/lib/homeProjects'
import { IMPORT_PROJECT_COMMAND } from '@src/lib/homeProjects/importProject'
import {
  LibraryFilter,
  openLibraries,
  RefreshProjectsButton,
  useManufacturingProjectLibraries,
} from '@src/lib/manufacturing/ProjectLibraryControls'
import { refreshProjectLibraries } from '@src/lib/homeProjects/libraries'
import { ListSearch } from '@src/lib/manufacturing/ListSearch'
import { useListSort } from '@src/lib/manufacturing/ListSort'
import { projectSearchFocusRequest } from '@src/lib/searchFocusRequests'
import { reportRejection, trap } from '@src/lib/trap'
import { toSync } from '@src/lib/utils'
import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { recentProjectHref } from '@src/lib/homeProjects/openTarget'
import {
  type HomeProjectActionsService,
  type HomeProjectEntry,
  homeProjectActionsService,
} from '@src/registry/contracts/homeProjects'
import styles from './Lists.module.css'

const syncDetails = {
  local: '',
  'cloud-only': '',
  synced: 'Synced',
  syncing: 'Syncing',
  conflicted: 'Sync conflict',
}

const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })

const editedLabel = 'Edited'

function projectDetails(project: HomeProjectEntry) {
  const count = project.kclFileCount
  return {
    name: getHomeProjectDisplayName(project),
    files:
      count == null
        ? 'Files unknown'
        : `${count} file${count === 1 ? '' : 's'}`,
    location: project.source === 'remote' ? 'Cloud' : 'Local',
    sync: syncDetails[project.status],
    edited:
      project.modified == null ? 'Date unknown' : date.format(project.modified),
  }
}

function ProjectDeleteDialog({
  project,
  actions,
  busy,
  onDismiss,
}: {
  project: HomeProjectEntry
  actions: HomeProjectActionsService
  busy: boolean
  onDismiss: () => void
}) {
  const deleteProjectDisplayName = getHomeProjectDisplayName(project)
  const deleteWarningMessage = getHomeProjectDeleteWarningMessage(
    project,
    deleteProjectDisplayName
  )
  const deleteConfirmationMessage = getHomeProjectDeleteConfirmationMessage(
    project,
    deleteProjectDisplayName
  )
  return (
    <DeleteConfirmationDialog
      title="Delete Project"
      confirmDisabled={busy || !actions.canDelete(project)}
      onConfirm={toSync(
        async () => {
          if (
            busy ||
            actions.pendingActions.peek().has(project.id) ||
            !actions.canDelete(project)
          )
            return
          onDismiss()
          await actions.delete(project)
        },
        (error) => {
          trap(error)
        }
      )}
      onDismiss={onDismiss}
    >
      <p className="my-4 text-wrap break-words">{deleteWarningMessage}</p>
      <p className="my-4 text-wrap break-words">{deleteConfirmationMessage}</p>
    </DeleteConfirmationDialog>
  )
}

function CreateProjectButton({ size }: { size: 'sm' | 'md' }) {
  const { commands } = useApp()
  const anchorName = `--create-project-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  return (
    <Menu as="div" className="inline-flex">
      <ActionButton
        Element="button"
        type="button"
        variant="primary"
        size={size}
        aria-label="Create Project"
        title="Create Project"
        className="!rounded-r-none whitespace-nowrap"
        onClick={() =>
          selectCommand(commands, {
            groupId: 'projects',
            name: 'Create project',
          })
        }
      >
        <CustomIcon
          name="folderPlus"
          aria-hidden="true"
          className="w-4 shrink-0"
        />
        <span>Create Project</span>
      </ActionButton>
      <Menu.Button
        type="button"
        aria-label="More project creation options"
        title="More project creation options"
        className={getActionButtonClasses({
          variant: 'primary',
          size,
          iconOnly: true,
          className:
            'relative !rounded-l-none before:absolute before:inset-y-0 before:left-0 before:w-px before:bg-default/40',
        })}
        style={{ anchorName }}
      >
        <CustomIcon name="caretDown" aria-hidden="true" />
      </Menu.Button>
      <Portal>
        <Menu.Items
          className="fixed z-50 flex w-max max-w-[calc(100vw-1rem)] flex-col rounded-lg border b-4 bg-default p-1 text-sm text-default shadow-lg"
          style={{
            positionAnchor: anchorName,
            right: 'anchor(right)',
            top: 'anchor(bottom)',
            marginTop: 4,
            positionTryFallbacks:
              'flip-block, flip-inline, flip-block flip-inline',
          }}
        >
          <Menu.Item>
            <button
              type="button"
              className="menuButton ui-active:bg-primary/15"
              onClick={() =>
                selectCommand(commands, {
                  groupId: 'application',
                  name: 'create-a-sample',
                  argDefaultValues: { source: 'kcl-samples' },
                })
              }
            >
              Create Project from Sample
            </button>
          </Menu.Item>
        </Menu.Items>
      </Portal>
    </Menu>
  )
}

function matchesProject(project: HomeProjectEntry, search: string) {
  const { name, files, location, sync, edited } = projectDetails(project)
  return [
    name,
    project.name,
    files,
    `${location} ${sync}`,
    `${editedLabel} ${edited}`,
  ].some((field) => field.toLocaleLowerCase().includes(search))
}

function ProjectRow({
  project,
  active,
  libraryId,
  expanded,
  onToggle,
}: {
  project: HomeProjectEntry
  active: boolean
  libraryId: string | undefined
  expanded: boolean
  onToggle: (open: () => void) => void
}) {
  useSignals()
  const { registry, fileOperations, commands } = useApp()
  const actions = registry.required(homeProjectActionsService)
  const watch = actions.watchRemoteThumbnail
  const row = useRef<HTMLLIElement>(null)
  const actionBar = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (expanded) actionBar.current?.scrollIntoView?.({ block: 'nearest' })
  }, [expanded])
  const labelId = useId()
  const anchorName =
    '--project-actions-' + labelId.replace(/[^a-zA-Z0-9_-]/g, '')
  const [editing, setEditing] = useState(false)
  const renameInput = useRef<HTMLInputElement>(null)
  const menuButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!expanded) setEditing(false)
    else if (editing) {
      queueMicrotask(() => {
        renameInput.current?.focus()
        renameInput.current?.select()
      })
    }
  }, [expanded, editing])
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    if (!row.current || typeof IntersectionObserver !== 'function') return
    const observer = new IntersectionObserver(
      ([entry]) => {
        setVisible(entry.isIntersecting)
      },
      { rootMargin: '120px' }
    )
    observer.observe(row.current)
    return () => observer.disconnect()
  }, [])
  const image = useProjectThumbnailUrl(
    visible ? project.thumbnail : undefined,
    visible ? (project.localProjectPath ?? project.projectPath) : undefined,
    fileOperations,
    visible && project.remoteProjectId && project.thumbnail?.type !== 'local'
      ? { id: project.remoteProjectId, watch }
      : undefined
  )
  const { name, files, location, sync, edited } = projectDetails(project)
  const href = recentProjectHref(project, 'manufacture-project')
  const opening = useRef(false)
  const [navigating, setNavigating] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const pending =
    actions.pendingActions.value.get(project.id) ??
    (navigating ? 'Opening' : undefined)
  const busyReason = pending
    ? 'Wait for the current project action to finish.'
    : undefined
  const openDisabledReason =
    busyReason ??
    (!href
      ? 'No project location available.'
      : !actions.canOpen(project)
        ? 'This project cannot be opened from this library.'
        : undefined)
  const viewOnly = project.source === 'remote' && !project.readWriteAccess
  const status = [
    pending ?? (openDisabledReason && 'Unavailable'),
    viewOnly && 'View-only',
    project.syncFailure ? 'Cloud sync blocked' : sync,
    project.duplicateProjectIdPaths?.length && 'Shared history',
    project.duplicateRealizations?.length && 'Duplicate copies',
  ]
    .filter(Boolean)
    .join(' · ')
  const description =
    [
      openDisabledReason,
      viewOnly && 'You have view-only access to this project.',
      project.syncFailure?.message,
    ]
      .filter(Boolean)
      .join(' ') || undefined
  const renameUnavailable = 'This project cannot be renamed from this library.'
  const renameDisabledReason =
    busyReason ??
    (expanded && !actions.canRename(project) ? renameUnavailable : undefined)
  const deleteDisabledReason =
    busyReason ??
    (expanded && !actions.canDelete(project)
      ? 'This project cannot be deleted from this library.'
      : undefined)
  const duplicateDisabledReason =
    busyReason ??
    (expanded && !actions.canDuplicateToLibrary(project)
      ? 'No destination library is available.'
      : undefined)

  function dismissRename() {
    setEditing(false)
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) menuButton.current?.focus()
    })
  }

  async function saveName() {
    const input = renameInput.current
    if (
      !input ||
      opening.current ||
      actions.pendingActions.peek().has(project.id)
    )
      return
    const next = input.value.trim()
    if (!next || !actions.canRename(project)) {
      input.setCustomValidity(
        next ? renameUnavailable : 'Enter a project name.'
      )
      input.reportValidity()
      return
    }
    if (next !== name) await actions.rename(project, next)
    dismissRename()
  }

  function duplicateProject() {
    if (
      opening.current ||
      actions.pendingActions.peek().has(project.id) ||
      !actions.canDuplicateToLibrary(project)
    )
      return
    selectCommand(commands, {
      groupId: 'projects',
      name: 'Duplicate project',
      argDefaultValues: { project: project.id },
    })
  }

  function manageInLibraries() {
    if (!libraryId) return
    openLibraries(registry, libraryId, project.id)
  }

  function handleOpen() {
    void openProject().catch(reportRejection)
  }

  async function openProject() {
    if (
      opening.current ||
      !href ||
      actions.pendingActions.peek().has(project.id) ||
      !actions.canOpen(project)
    )
      return
    opening.current = true
    setNavigating(true)
    try {
      await registry.required(workspaceTabsService).openProject(href)
    } finally {
      opening.current = false
      setNavigating(false)
    }
  }

  return (
    <li
      ref={row}
      aria-busy={!!pending}
      className={`${styles.entry} ${styles.projectEntry}`}
      data-expanded={expanded}
    >
      <div className={styles.row}>
        <span className={`${styles.thumbnail} bg-2 text-2`}>
          {image ? (
            <img src={image} alt="" />
          ) : (
            <CustomIcon name="model" aria-hidden="true" className="w-6" />
          )}
        </span>
        {editing && expanded ? (
          <fieldset className={`${styles.name} min-w-0`} disabled={!!pending}>
            <ProjectCardRenameForm
              className={styles.renameForm}
              ref={renameInput}
              projectName={name}
              onDismiss={dismissRename}
              onInput={() => renameInput.current?.setCustomValidity('')}
              onSubmit={(event) => {
                event.preventDefault()
                void saveName().catch((error) => trap(error))
              }}
            />
          </fieldset>
        ) : (
          <div className={`${styles.name} flex min-w-0 items-center gap-1`}>
            {active && (
              <span
                aria-hidden="true"
                className="size-[6px] shrink-0 rounded-full bg-primary"
              />
            )}
            <button
              type="button"
              aria-current={active || undefined}
              id={labelId}
              aria-labelledby={`${labelId} ${labelId}-files ${labelId}-location ${labelId}-edited`}
              aria-expanded={expanded}
              title={description ?? name}
              onClick={() => onToggle(handleOpen)}
              className={`${styles.rowToggle} truncate text-sm font-medium`}
            >
              {name}
            </button>
          </div>
        )}
        <span
          id={`${labelId}-files`}
          className={`${styles.count} text-xs text-2`}
        >
          {files}
        </span>
        <span
          id={`${labelId}-location`}
          className={`${styles.location} text-xs text-2`}
        >
          {location}
          {status && <span className="block">{status}</span>}
        </span>
        <span
          id={`${labelId}-edited`}
          className={`${styles.edited} text-xs tabular-nums`}
        >
          <span className="block text-2">{editedLabel}</span>
          {project.modified == null ? (
            edited
          ) : (
            <time dateTime={new Date(project.modified).toISOString()}>
              {edited}
            </time>
          )}
        </span>
      </div>
      {expanded && (
        <div
          ref={actionBar}
          className={`${styles.projectActionBar} flex flex-wrap items-center justify-end gap-2 p-2 pt-1`}
        >
          <Menu as="div" className="flex">
            <Menu.Button
              ref={menuButton}
              type="button"
              aria-label="More project actions"
              title="More project actions"
              className={getActionButtonClasses({
                variant: 'secondary',
                size: 'sm',
                iconOnly: true,
                className: 'ui-open:!bg-3',
              })}
              style={{ anchorName }}
            >
              <CustomIcon name="three-dots" aria-hidden />
            </Menu.Button>
            <Portal>
              <Menu.Items
                className={
                  headerMenuPanelClassName +
                  ' !fixed !z-50 max-w-[calc(100vw-1rem)]'
                }
                style={{
                  positionAnchor: anchorName,
                  left: 'clamp(0.5rem, anchor(left), 100vw - 14.5rem)',
                  top: 'anchor(bottom)',
                  positionTryFallbacks: 'flip-block',
                }}
              >
                {(
                  [
                    {
                      label: 'Rename Project',
                      icon: 'sketch',
                      reason: renameDisabledReason,
                      run: () => setEditing(true),
                    },
                    {
                      label: 'Manage in Libraries...',
                      icon: 'library',
                      reason: libraryId ? undefined : 'No library available.',
                      run: manageInLibraries,
                    },
                    {
                      label: 'Delete Project',
                      icon: 'trash',
                      reason: deleteDisabledReason,
                      run: () => setConfirmingDelete(true),
                    },
                  ] as const
                ).map(({ label, icon, reason, run }) => (
                  <Menu.Item key={label} disabled={!!reason}>
                    <button
                      type="button"
                      className={
                        headerMenuItemClassName +
                        ' m-0 ui-active:bg-3 disabled:opacity-50'
                      }
                      title={reason}
                      disabled={!!reason}
                      onClick={run}
                    >
                      <CustomIcon
                        name={icon}
                        aria-hidden
                        className={
                          icon === 'trash'
                            ? 'size-4 shrink-0 text-destroy-80 dark:text-destroy-40'
                            : 'size-4 shrink-0'
                        }
                      />
                      {label}
                    </button>
                  </Menu.Item>
                ))}
              </Menu.Items>
            </Portal>
          </Menu>
          {confirmingDelete && (
            <ProjectDeleteDialog
              project={project}
              actions={actions}
              busy={!!pending}
              onDismiss={() => setConfirmingDelete(false)}
            />
          )}
          <span title={duplicateDisabledReason}>
            <ActionButton
              Element="button"
              type="button"
              variant="secondary"
              size="sm"
              disabled={!!duplicateDisabledReason}
              title={duplicateDisabledReason}
              onClick={duplicateProject}
            >
              <CustomIcon
                name="clone"
                aria-hidden="true"
                className="w-4 shrink-0"
              />
              Duplicate Project
            </ActionButton>
          </span>
          <span title={openDisabledReason}>
            <ActionButton
              Element="button"
              type="button"
              variant="primary"
              size="sm"
              disabled={!!openDisabledReason}
              title={openDisabledReason}
              onClick={handleOpen}
            >
              Open Project
            </ActionButton>
          </span>
        </div>
      )}
    </li>
  )
}

export default function Projects() {
  useSignals()
  const { registry, commands } = useApp()
  const projectSearchRef = useRef<HTMLInputElement>(null)
  const lastFocusRequest = useRef(projectSearchFocusRequest.peek())
  useSignalEffect(() => {
    const request = projectSearchFocusRequest.value
    if (request === lastFocusRequest.current) return
    lastFocusRequest.current = request
    const field = projectSearchRef.current
    if (!field?.isConnected) return
    const doc = field.ownerDocument
    const area = doc.activeElement?.closest('[data-area-id]')
    const target =
      area?.querySelector('[data-project-search]') ??
      doc.querySelector('[data-project-search]')
    if (target === field) field.focus()
  })
  const [previewEmpty, setPreviewEmpty] = useState(false)
  const [expandedId, setExpandedId] = useState<string>()
  const openOnSecondClick = useRef<(() => void) | undefined>(undefined)
  const [query, setQuery] = useState('')
  const search = query.trim().toLocaleLowerCase()
  const visible = useManufacturingProjectLibraries()
  const tabs = registry.optional(workspaceTabsService)
  const activeTab = tabs?.items.value.find(
    (tab) => tab.id === tabs.activeId.value
  )
  const current =
    activeTab && activeTab.scope !== 'global'
      ? activeTab.opening.project.value
      : undefined
  const activeProject = current?.storage
    ? visible.projects.find(
        (entry) => entry.remoteProjectId === current.storage?.projectId
      )
    : current && findHomeProjectByPath(visible.projects, current.contents.path)
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(() => new Set())
  const selected = new Set([...visible.ids].filter((id) => !excluded.has(id)))
  const entries =
    selected.size === visible.ids.size
      ? visible.projects
      : visible.projects.filter((project) =>
          project.libraryIds?.some((id) => selected.has(id))
        )
  const {
    sorted: projects,
    list,
    controls,
    resetScroll,
  } = useListSort(
    search
      ? entries.filter((project) => matchesProject(project, search))
      : entries
  )
  const loading = !previewEmpty && visible.loading
  const empty = previewEmpty || (!loading && visible.projects.length === 0)
  const size = empty ? 'md' : 'sm'
  const create = <CreateProjectButton size={size} />
  const libraryFilter = (
    <LibraryFilter
      libraries={visible.libraries}
      selected={selected}
      onToggle={(id) => {
        setExcluded((previous) => {
          const next = new Set(previous)
          if (next.has(id)) next.delete(id)
          else next.add(id)
          return next
        })
        openOnSecondClick.current = undefined
        setExpandedId(undefined)
        resetScroll()
      }}
    />
  )
  const importProject = (
    <ActionButton
      Element="button"
      type="button"
      aria-label="Import Project"
      title="Import Project"
      onClick={() => selectCommand(commands, IMPORT_PROJECT_COMMAND)}
      variant="secondary"
      size={size}
      className="whitespace-nowrap"
    >
      <CustomIcon
        name="importFolder"
        aria-hidden="true"
        className="w-4 shrink-0"
      />
      <span>Import Project</span>
    </ActionButton>
  )
  return (
    <section
      aria-label="Projects"
      className={`${styles.body} bg-default text-default`}
    >
      <AreaMenu>
        <ActionButton
          Element="button"
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => {
            setQuery('')
            setExpandedId(undefined)
            setPreviewEmpty(!previewEmpty)
          }}
        >
          {previewEmpty ? 'Show projects' : 'Show empty state'}
        </ActionButton>
      </AreaMenu>
      {empty ? (
        <div className="flex min-h-full flex-col items-center justify-center gap-3 p-3 text-center">
          <CustomIcon name="model" aria-hidden="true" className="w-10 text-2" />
          <h2 className="text-sm font-medium">Start designing with CAD.</h2>
          <div className="flex flex-wrap justify-center gap-3">
            {create}
            {importProject}
            {!previewEmpty && libraryFilter}
          </div>
        </div>
      ) : (
        <div
          className={`${styles.content} ${styles.compact} ${styles.listArea}`}
        >
          <div className={`${styles.heading} ${styles.toolbar}`}>
            {controls}
            <ListSearch
              label="Search projects"
              projectSearchRef={projectSearchRef}
              query={query}
              onChange={(value) => {
                openOnSecondClick.current = undefined
                setExpandedId(undefined)
                setQuery(value)
                resetScroll()
              }}
            />
            <RefreshProjectsButton
              refreshing={loading}
              onRefresh={() =>
                refreshProjectLibraries(registry, visible.libraries)
              }
            />
            {libraryFilter}
            <div className={styles.projectActions}>
              {importProject}
              {create}
            </div>
          </div>
          {projects.length ? (
            <ul
              ref={list}
              className="overflow-y-auto"
              onClickCapture={(event) => {
                // Expanding a row can scroll an action button under the pointer.
                const open = openOnSecondClick.current
                openOnSecondClick.current = undefined
                if (event.detail !== 2 || !open) return
                event.preventDefault()
                event.stopPropagation()
                open()
              }}
            >
              {projects.map((project) => (
                <ProjectRow
                  key={project.id}
                  project={project}
                  libraryId={project.libraryIds?.find((id) => selected.has(id))}
                  active={project === activeProject}
                  expanded={expandedId === project.id}
                  onToggle={(open) => {
                    openOnSecondClick.current = open
                    setExpandedId(
                      expandedId === project.id ? undefined : project.id
                    )
                  }}
                />
              ))}
            </ul>
          ) : (
            <p className="text-2" role="status">
              {selected.size === 0
                ? 'No libraries selected'
                : loading
                  ? 'Loading projects…'
                  : 'No matching projects'}
            </p>
          )}
        </div>
      )}
    </section>
  )
}
