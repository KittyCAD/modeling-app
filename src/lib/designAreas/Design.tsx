import { ActionButton } from '@src/components/ActionButton'
import { useEffect, useRef, useState } from 'react'
import { useSignals } from '@preact/signals-react/runtime'
import { Link } from 'react-router-dom'
import { CustomIcon } from '@src/components/CustomIcon'
import { useProjectThumbnailUrl } from '@src/hooks/useProjectThumbnailUrl'
import { useApp } from '@src/lib/boot'
import { selectCommand } from '@src/lib/commandUtils'
import { IMPORT_PROJECT_COMMAND } from '@src/lib/homeProjects/importProject'
import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import { ListSearch } from '@src/lib/designAreas/ListSearch'
import { useListSort } from '@src/lib/designAreas/ListSort'
import {
  recentProjectHref,
  newWorkspaceTabHistory,
} from '@src/lib/workspaces/tabs'
import {
  type HomeProjectEntry,
  homeProjectActionsService,
  homeProjectEntriesFacet,
  homeProjectLoadingLibraryIdsFacet,
} from '@src/registry/contracts/homeProjects'
import styles from './DesignAreas.module.css'

const projectActions = [
  [
    'Create Project',
    'folderPlus',
    { groupId: 'projects', name: 'Create project' },
  ],
  ['Import Project', 'importFolder', IMPORT_PROJECT_COMMAND],
  [
    'Duplicate Project',
    'clone',
    { groupId: 'projects', name: 'Duplicate project' },
  ],
] as const

const syncDetails = {
  local: '',
  'cloud-only': '',
  synced: 'Synced',
  syncing: 'Syncing',
  conflicted: 'Sync conflict',
}

const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })

const editedLabel = 'Last Edited'

function projectDetails(project: HomeProjectEntry) {
  const count = project.kclFileCount
  return {
    name: project.title || project.name,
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

function ProjectRow({ project }: { project: HomeProjectEntry }) {
  useSignals()
  const { registry, fileOperations } = useApp()
  const watch = registry.required(
    homeProjectActionsService
  ).watchRemoteThumbnail
  const row = useRef<HTMLLIElement>(null)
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
  const href = recentProjectHref(project)
  const content = (
    <>
      <span className={`${styles.thumbnail} bg-2 text-2`}>
        {image ? (
          <img src={image} alt="" />
        ) : (
          <CustomIcon name="model" aria-hidden="true" className="w-6" />
        )}
      </span>
      <span className={`${styles.name} truncate font-medium`} title={name}>
        {name}
      </span>
      <span className={`${styles.count} text-xs text-2`}>{files}</span>
      <span className={`${styles.location} text-xs text-2`}>
        {location}
        {sync && <span className="block">{sync}</span>}
      </span>
      <dl className={`${styles.edited} text-xs tabular-nums`}>
        <dt className="text-2">{editedLabel}</dt>
        <dd>
          {project.modified == null ? (
            edited
          ) : (
            <time dateTime={new Date(project.modified).toISOString()}>
              {edited}
            </time>
          )}
        </dd>
      </dl>
    </>
  )
  return (
    <li ref={row}>
      {href ? (
        <Link
          className={`${styles.row} hover:bg-2`}
          to={href}
          state={newWorkspaceTabHistory}
        >
          {content}
        </Link>
      ) : (
        <div className={styles.row}>{content}</div>
      )}
    </li>
  )
}

export default function Design() {
  useSignals()
  const { registry, commands } = useApp()
  const [previewEmpty, setPreviewEmpty] = useState(false)
  const [query, setQuery] = useState('')
  const search = query.trim().toLocaleLowerCase()
  const entries = previewEmpty
    ? []
    : registry.observe(homeProjectEntriesFacet).value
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
  const loading =
    !previewEmpty &&
    registry.observe(homeProjectLoadingLibraryIdsFacet).value.length > 0
  const empty = !loading && entries.length === 0
  const buttons = projectActions
    .filter(([, , command]) => !empty || command.name !== 'Duplicate project')
    .map(([label, icon, command]) => (
      <ActionButton
        Element="button"
        key={label}
        type="button"
        aria-label={label}
        title={label}
        onClick={() => selectCommand(commands, command)}
        variant={command.name === 'Create project' ? 'primary' : 'secondary'}
        size={empty ? 'md' : 'sm'}
        className="whitespace-nowrap"
      >
        <CustomIcon name={icon} aria-hidden="true" className="w-4 shrink-0" />
        <span>{label}</span>
      </ActionButton>
    ))
  return (
    <section
      aria-label="Design"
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
          <div className="flex flex-wrap justify-center gap-3">{buttons}</div>
        </div>
      ) : (
        <div
          className={`${styles.content} ${styles.compact} ${styles.listArea}`}
        >
          <div className={`${styles.heading} ${styles.toolbar}`}>
            {controls}
            <ListSearch
              label="Search projects"
              query={query}
              onChange={(value) => {
                setQuery(value)
                resetScroll()
              }}
            />
            <div className={styles.projectActions}>{buttons.toReversed()}</div>
          </div>
          {projects.length ? (
            <ul ref={list} className="overflow-y-auto">
              {projects.map((project) => (
                <ProjectRow key={project.id} project={project} />
              ))}
            </ul>
          ) : (
            <p className="text-2" role="status">
              {loading ? 'Loading projects…' : 'No matching projects'}
            </p>
          )}
        </div>
      )}
    </section>
  )
}
