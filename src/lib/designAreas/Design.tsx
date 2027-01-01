import { CONVERT_TO_KCL_LABEL } from '@src/lib/constants'
import { useConvertIntoProject } from '@src/lib/zookeeper/components/useConvertIntoProject'
import { activeProjectEntry } from '@src/lib/homeProjects/projectRowState'
import { getHomeProjectOpenState } from '@src/lib/homeProjectActions'
import {
  projectDetails,
  editedLabel,
} from '@src/lib/designAreas/projectDetails'
import { ActionButton } from '@src/components/ActionButton'
import { useEffect, useId, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useReducedMotion } from '@src/lib/settings/ReduceMotionContext'
import { Menu, Portal } from '@headlessui/react'
import { getActionButtonClasses } from '@src/components/actionButtonStyles'
import { ProjectCardRenameForm } from '@src/components/AppProjectCard/ProjectCardRenameForm'
import { useSignals } from '@preact/signals-react/runtime'
import { CustomIcon } from '@src/components/CustomIcon'
import { useProjectThumbnailUrl } from '@src/hooks/useProjectThumbnailUrl'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import {
  headerMenuItemClassName,
  headerMenuPanelClassName,
} from '@src/lib/appHeader/HeaderMenu'
import { reportRejection, trap } from '@src/lib/trap'
import { useApp } from '@src/lib/boot'
import { selectCommand } from '@src/lib/commandUtils'
import { WorkspaceIntro } from '@src/lib/workspaces/WorkspaceIntro'
import { IMPORT_PROJECT_COMMAND } from '@src/lib/homeProjects/importProject'
import { useProjectSearchFocus } from '@src/lib/homeProjects/useProjectSearchFocus'
import { ProjectDeleteDialog } from '@src/lib/homeProjects/ProjectDeleteDialog'
import {
  RefreshProjectsButton,
  refreshProjectLibraries,
} from '@src/lib/homeProjects/RefreshProjectsButton'
import { projectOperationsService } from '@src/registry/contracts/fileOperations'
import { LibraryFilter } from '@src/lib/designAreas/LibraryFilter'
import {
  projectsInLibraries,
  visibleHomeProjects,
} from '@src/lib/homeProjects/visibility'
import { ListSearch } from '@src/lib/designAreas/ListSearch'
import { useListSort } from '@src/lib/designAreas/ListSort'
import {
  findOpenProjectTab,
  recentProjectRef,
  selectedProject,
} from '@src/lib/workspaces/tabs'
import {
  type HomeProjectEntry,
  homeProjectActionsService,
  homeProjectLoadingLibraryIdsFacet,
  homeProjectSettledLibraryIdsFacet,
} from '@src/registry/contracts/homeProjects'
import turbofan from '@src/lib/homeProjects/turbofan.png'
import styles from './DesignAreas.module.css'

const createFromSample = {
  groupId: 'application',
  name: 'create-a-sample',
  argDefaultValues: { source: 'kcl-samples' },
} as const

function CreateProjectButton({ empty }: { empty: boolean }) {
  const { commands } = useApp()
  const anchorName = `--create-project-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  const label = empty ? 'Create CAD Project' : 'Create Project'
  const create = (
    <ActionButton
      Element="button"
      type="button"
      variant="primary"
      size={empty ? 'md' : 'sm'}
      aria-label={label}
      title={label}
      className={empty ? '' : '!rounded-r-none whitespace-nowrap'}
      onClick={() =>
        selectCommand(commands, {
          groupId: 'projects',
          name: 'Create project',
        })
      }
    >
      <CustomIcon name="folderPlus" aria-hidden="true" />
      <span>{label}</span>
    </ActionButton>
  )
  if (empty) return create

  return (
    <Menu as="div" className="inline-flex">
      {create}
      <Menu.Button
        type="button"
        aria-label="More project creation options"
        title="More project creation options"
        className={getActionButtonClasses({
          variant: 'primary',
          size: 'sm',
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
          className="studio-menu fixed z-50 flex w-max max-w-[calc(100vw-1rem)] flex-col p-1 text-sm"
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
              onClick={() => selectCommand(commands, createFromSample)}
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
  ].some((field) => field.normalize().toLocaleLowerCase().includes(search))
}

const expansionId = 'project-expansion'

// Keep a moving row under the pointer until the click completes.
function pauseProjectRows(list: HTMLUListElement) {
  const moving = list
    .getAnimations?.({ subtree: true })
    .filter(
      (animation) =>
        animation.id === expansionId && animation.playState === 'running'
    )
  if (!moving?.length) return
  for (const animation of moving) {
    const time = animation.currentTime
    animation.pause()
    animation.currentTime = time
  }
  const controller = new AbortController()
  const resume = () => {
    controller.abort()
    for (const animation of moving) {
      if (animation.playState === 'paused') animation.play()
    }
  }
  for (const type of ['pointerup', 'pointercancel', 'blur']) {
    window.addEventListener(type, resume, {
      capture: type !== 'blur',
      signal: controller.signal,
    })
  }
}

function transitionProjectList(
  row: HTMLLIElement,
  update: () => void,
  reducedMotion: boolean
) {
  const reveal = () => {
    const actions = row.querySelector(`.${styles.projectActionBar}`)
    const target = actions?.querySelector('[data-open-instead]') ?? actions
    target?.scrollIntoView?.({ block: 'nearest' })
  }
  if (reducedMotion || !row.animate) {
    flushSync(update)
    reveal()
    return
  }
  const previous = row.parentElement?.querySelector<HTMLLIElement>(
    '[data-expanded="true"]'
  )
  const rows = previous && previous !== row ? [previous, row] : [row]
  const heights = rows.map((item) => item.getBoundingClientRect().height)
  for (const item of rows) {
    for (const animation of item.getAnimations()) {
      if (animation.id === expansionId) animation.cancel()
    }
  }

  flushSync(update)

  const targets = rows.map((item) => item.getBoundingClientRect().height)
  rows.forEach((item, index) => {
    const animation = item.animate(
      [{ height: `${heights[index]}px` }, { height: `${targets[index]}px` }],
      { id: expansionId, duration: 140, easing: 'ease-out' }
    )
    if (item === row) animation.onfinish = reveal
  })
}

function ProjectRow({
  project,
  convert,
  nameCounts,
  active,
  libraryId,
  expanded,
  openInTab,
  showOpenWarning,
  onToggle,
}: {
  project: HomeProjectEntry
  convert: ((project: HomeProjectEntry) => void) | undefined
  nameCounts: ReadonlyMap<string, number>
  active: boolean
  libraryId: string | undefined
  expanded: boolean
  openInTab: () => Promise<void>
  showOpenWarning?: (row: HTMLLIElement) => void
  onToggle: (open: () => void, row: HTMLLIElement | null) => void
}) {
  useSignals()
  const { registry, fileOperations, commands } = useApp()
  const actions = registry.required(homeProjectActionsService)
  const watch = actions.watchRemoteThumbnail
  const row = useRef<HTMLLIElement>(null)
  const labelId = useId()
  const anchorName =
    '--project-actions-' + labelId.replace(/[^a-zA-Z0-9_-]/g, '')
  const [renameFrom, setRenameFrom] = useState<string>()
  const editing = renameFrom !== undefined
  const renameInput = useRef<HTMLInputElement>(null)
  const menuButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!expanded) setRenameFrom(undefined)
    else if (editing) {
      queueMicrotask(() => {
        renameInput.current?.focus()
        renameInput.current?.select()
      })
    }
  }, [expanded, editing])
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    if (!row.current) return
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
  const rowLabel =
    project.remoteProjectId && (nameCounts.get(name.normalize()) ?? 0) > 1
      ? `${project.remoteProjectId.slice(-8)} · ${name}`
      : name
  const address = recentProjectRef(project)
  const [opening, setOpening] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const state = getHomeProjectOpenState(project, actions, !!address, opening)
  const openDisabledReason =
    state.openDisabledReason ??
    (!address ? 'No project location available.' : undefined)
  const status = [
    state.pendingAction ?? (openDisabledReason && 'Unavailable'),
    state.readOnlyProjectDescription && 'View-only',
    state.hasCloudSyncFailure
      ? 'Cloud sync blocked'
      : state.hasCloudConflict
        ? 'Sync conflict'
        : sync,
    state.hasDuplicateProjectId && 'Shared history',
    state.hasDuplicateRealizations && 'Duplicate copies',
  ]
    .filter(Boolean)
    .join(' · ')
  const description =
    [
      openDisabledReason,
      state.readOnlyProjectDescription,
      project.syncFailure?.message,
      state.hasDuplicateProjectId &&
        'Project copies share Zookeeper history. Use Libraries to separate copies.',
    ]
      .filter(Boolean)
      .join(' ') || undefined
  const renameUnavailable = 'This project cannot be renamed from this library.'
  const renameDisabledReason =
    state.busyReason ??
    (expanded && !actions.canRename(project) ? renameUnavailable : undefined)
  const deleteDisabledReason =
    state.busyReason ??
    (expanded && !actions.canDelete(project)
      ? 'This project cannot be deleted from this library.'
      : undefined)
  const duplicateDisabledReason =
    state.busyReason ??
    (expanded && !actions.canDuplicateToLibrary(project)
      ? 'No destination library is available.'
      : undefined)

  function dismissRename() {
    setRenameFrom(undefined)
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) menuButton.current?.focus()
    })
  }

  async function saveName() {
    const input = renameInput.current
    if (!input || state.isBusy || actions.pendingActions.peek().has(project.id))
      return
    const next = input.value.trim()
    if (!next || !actions.canRename(project)) {
      input.setCustomValidity(
        next ? renameUnavailable : 'Enter a project name.'
      )
      input.reportValidity()
      return
    }
    if (next !== name && next !== renameFrom?.trim()) {
      await actions.rename(project, next)
    }
    dismissRename()
  }

  function duplicateProject() {
    if (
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
    void tabs
      .openLibraries({ libraryId, projectId: project.id })
      .catch(reportRejection)
  }

  const warn = showOpenWarning && !openDisabledReason
  function handleShortcut() {
    if (warn && row.current) showOpenWarning(row.current)
    else handleOpen()
  }

  function handleOpen() {
    if (row.current) void openProject().catch(reportRejection)
  }

  const tabs = registry.required(workspaceTabsService)
  const canSelect = tabs.projectDestination
  async function openProject(select = false) {
    if (
      opening ||
      !address ||
      actions.pendingActions.peek().has(project.id) ||
      !actions.canOpen(project)
    )
      return
    setOpening(true)
    try {
      if (select) await tabs.selectProject(project)
      else await openInTab()
    } finally {
      setOpening(false)
    }
  }

  return (
    <li
      ref={row}
      aria-busy={state.isBusy}
      className={`${styles.entry} ${styles.projectEntry}`}
      data-expanded={expanded}
      onContextMenu={(event) => {
        if (editing) return
        event.preventDefault()
        if (!expanded) onToggle(handleOpen, row.current)
        menuButton.current?.click()
      }}
    >
      <div className={styles.row}>
        <span className={`${styles.thumbnail} bg-2 text-2`}>
          {image ? (
            <img src={image} alt="" />
          ) : (
            <CustomIcon name="model" aria-hidden="true" className="w-6" />
          )}
        </span>
        <div className={styles.projectSummary}>
          {editing && expanded ? (
            <fieldset className="min-w-0" disabled={state.isBusy}>
              <ProjectCardRenameForm
                className={styles.renameForm}
                ref={renameInput}
                projectName={renameFrom}
                onDismiss={dismissRename}
                onInput={() => renameInput.current?.setCustomValidity('')}
                onSubmit={(event) => {
                  event.preventDefault()
                  void saveName().catch((error) => trap(error))
                }}
              />
            </fieldset>
          ) : (
            <div className="flex min-w-0 items-center gap-1">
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
                aria-labelledby={`${labelId} ${labelId}-details ${labelId}-edited`}
                aria-expanded={expanded}
                title={description ?? rowLabel}
                onClick={(event) => {
                  if (event.metaKey || event.ctrlKey) {
                    handleShortcut()
                    return
                  }
                  onToggle(handleShortcut, row.current)
                  if (canSelect && !active && !openDisabledReason)
                    void openProject(true).catch(reportRejection)
                }}
                className={`${styles.rowToggle} truncate text-sm font-medium`}
              >
                {rowLabel}
              </button>
            </div>
          )}
          <div id={`${labelId}-details`} className={styles.projectMetadata}>
            <span>{files}</span>
            <span>{location}</span>
            {status && <span>{status}</span>}
          </div>
        </div>
        <span
          id={`${labelId}-edited`}
          className={`${styles.projectEnd} gap-3 tabular-nums`}
        >
          <span className="sr-only">{editedLabel}</span>
          {project.modified == null ? (
            edited
          ) : (
            <time
              dateTime={new Date(project.modified).toISOString()}
              title={`${editedLabel} ${edited}`}
            >
              {edited}
            </time>
          )}
          <CustomIcon
            name={expanded ? 'caretUp' : 'caretDown'}
            aria-hidden="true"
            className="size-4 shrink-0"
          />
        </span>
      </div>
      {expanded && (
        <div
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
                    ...(convert
                      ? [
                          {
                            label: CONVERT_TO_KCL_LABEL,
                            icon: 'file' as const,
                            reason: state.editDisabledReason,
                            run: () => convert(project),
                          },
                        ]
                      : []),
                    {
                      label: 'Rename Project',
                      icon: 'sketch',
                      reason: renameDisabledReason,
                      run: () => setRenameFrom(name),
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
              projectName={name}
              actions={actions}
              busy={state.isBusy}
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
          <span
            title={openDisabledReason}
            data-open-instead={warn || undefined}
            className={
              warn
                ? 'flex flex-wrap items-center justify-end gap-x-2 text-xs'
                : undefined
            }
          >
            {warn && (
              <span id={`${labelId}-warning`} role="status">
                Only the last project will open.
              </span>
            )}
            <ActionButton
              Element="button"
              type="button"
              variant="primary"
              size="sm"
              aria-describedby={warn ? `${labelId}-warning` : undefined}
              disabled={!!openDisabledReason}
              title={openDisabledReason}
              onClick={handleOpen}
            >
              {findOpenProjectTab(tabs.items.value, project)
                ? 'Switch to tab'
                : 'Open in new tab'}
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
  const convert = useConvertIntoProject()
  const projectSearchRef = useProjectSearchFocus()
  const reducedMotion = useReducedMotion()
  const [expandedId, setExpandedId] = useState<string>()
  const [pendingOpen, setPendingOpen] = useState<Promise<void>>()
  const openOnSecondClick = useRef<(() => void) | undefined>(undefined)
  const [query, setQuery] = useState('')
  const search = query.trim().normalize().toLocaleLowerCase()
  const visible = visibleHomeProjects(registry)
  const nameCounts = new Map<string, number>()
  for (const { title, name } of visible.projects) {
    const key = (title || name).normalize()
    nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1)
  }
  const tabs = registry.required(workspaceTabsService)
  const current = selectedProject(tabs)
  const activeProject = activeProjectEntry(visible.projects, current)

  async function openInTab(project: HomeProjectEntry) {
    const request = tabs.openProject(project)
    setPendingOpen(request)
    try {
      await request
    } finally {
      setPendingOpen((pending) => (pending === request ? undefined : pending))
    }
  }
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(() => new Set())
  const selected = new Set([...visible.ids].filter((id) => !excluded.has(id)))
  const entries =
    selected.size === visible.ids.size
      ? visible.projects
      : projectsInLibraries(visible.projects, selected)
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
  const loading = registry
    .observe(homeProjectLoadingLibraryIdsFacet)
    .value.some((id) => visible.ids.has(id))
  const settled = registry.observe(homeProjectSettledLibraryIdsFacet).value
  const refreshing =
    loading ||
    registry.required(projectOperationsService).pending.value > 0 ||
    visible.libraries.some(({ id }) => !settled.includes(id))
  const empty = !loading && visible.projects.length === 0
  const create = <CreateProjectButton empty={empty} />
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
      size={empty ? 'md' : 'sm'}
      className="whitespace-nowrap"
    >
      <CustomIcon
        name="importFolder"
        aria-hidden="true"
        className="w-4 shrink-0"
      />
      <span>Import</span>
    </ActionButton>
  )
  return (
    <section
      aria-label="Projects"
      className={`${styles.body} bg-default text-default`}
    >
      {empty ? (
        <WorkspaceIntro
          heading="Sketch, code, or use Zookeeper AI."
          artwork={
            <img
              src={turbofan}
              alt=""
              className="h-20 max-w-full object-contain"
            />
          }
        >
          {create}
          {importProject}
          <ActionButton
            Element="button"
            type="button"
            variant="secondary"
            size="md"
            onClick={() => selectCommand(commands, createFromSample)}
          >
            <CustomIcon name="library" aria-hidden="true" />
            Samples
          </ActionButton>
          {libraryFilter}
        </WorkspaceIntro>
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
                setExpandedId(undefined)
                setQuery(value)
                resetScroll()
              }}
            />
            <RefreshProjectsButton
              refreshing={refreshing}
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
              onPointerDownCapture={(event) => {
                if (event.isPrimary && event.button === 0)
                  pauseProjectRows(event.currentTarget)
              }}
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
                  convert={convert}
                  project={project}
                  nameCounts={nameCounts}
                  libraryId={project.libraryIds?.find((id) => selected.has(id))}
                  active={project === activeProject}
                  expanded={expandedId === project.id}
                  openInTab={() => openInTab(project)}
                  showOpenWarning={
                    pendingOpen && !tabs.projectDestination
                      ? (row) =>
                          transitionProjectList(
                            row,
                            () => setExpandedId(project.id),
                            reducedMotion
                          )
                      : undefined
                  }
                  onToggle={(open, row) => {
                    openOnSecondClick.current = open
                    const toggle = () =>
                      setExpandedId(
                        expandedId === project.id ? undefined : project.id
                      )
                    if (!row) return toggle()
                    transitionProjectList(row, toggle, reducedMotion)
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
