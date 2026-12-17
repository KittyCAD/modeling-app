import { useEffect, useRef, useState } from 'react'
import { useSignals } from '@preact/signals-react/runtime'
import { Link } from 'react-router-dom'
import { CustomIcon } from '@src/components/CustomIcon'
import { useProjectThumbnailUrl } from '@src/hooks/useProjectThumbnailUrl'
import { useApp } from '@src/lib/boot'
import { getSortFunction } from '@src/lib/sorting'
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

const syncDetails = {
  local: '',
  'cloud-only': '',
  synced: 'Synced',
  syncing: 'Syncing',
  conflicted: 'Sync conflict',
}

const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })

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
  const count = project.kclFileCount
  const name = project.title || project.name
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
      <span className={`${styles.count} text-xs text-2`}>
        {count == null
          ? 'Files unknown'
          : `${count} file${count === 1 ? '' : 's'}`}
      </span>
      <span className={`${styles.location} text-xs text-2`}>
        {project.source === 'remote' ? 'Cloud' : 'Local'}
        {syncDetails[project.status] && (
          <span className="block">{syncDetails[project.status]}</span>
        )}
      </span>
      <span className={`${styles.edited} text-xs text-2`}>
        {project.modified == null
          ? 'Date unknown'
          : 'Edited ' + date.format(project.modified)}
      </span>
    </>
  )
  return (
    <li ref={row} className="border-b b-4/50 last:border-0">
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

export default function Cad() {
  useSignals()
  const { registry } = useApp()
  const [query, setQuery] = useState<string | null>(null)
  const list = useRef<HTMLUListElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const search = query?.trim().toLocaleLowerCase()
  const entries = registry.observe(homeProjectEntriesFacet).value
  const projects = (
    search
      ? entries.filter(({ title, name }) =>
          [title, name].some((value) =>
            value?.toLocaleLowerCase().includes(search)
          )
        )
      : entries
  ).toSorted(getSortFunction('modified:desc'))
  function closeSearch() {
    setQuery(null)
    if (list.current) list.current.scrollTop = 0
    toggle.current?.focus()
  }
  const loading =
    registry.observe(homeProjectLoadingLibraryIdsFacet).value.length > 0
  return (
    <section
      aria-label="CAD"
      className={`${styles.body} bg-default text-default`}
    >
      <div className={`${styles.content} ${styles.compact} ${styles.cad}`}>
        <div className={styles.heading}>
          <h2 className="truncate text-sm font-semibold">Recent projects</h2>
          {query !== null && (
            <input
              type="search"
              autoFocus
              aria-label="Search projects by name"
              placeholder="Search projects…"
              className="min-w-0 flex-1 rounded border b-4 bg-2 px-2 h-7 text-sm text-default"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value)
                if (list.current) list.current.scrollTop = 0
              }}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault()
                  event.stopPropagation()
                  closeSearch()
                }
              }}
            />
          )}
          <button
            type="button"
            ref={toggle}
            className={`${styles.searchToggle} hover:bg-2`}
            aria-expanded={query !== null}
            aria-label={query === null ? 'Search projects' : 'Close search'}
            onClick={() => (query === null ? setQuery('') : closeSearch())}
          >
            <CustomIcon
              aria-hidden="true"
              className="w-5"
              name={query === null ? 'search' : 'close'}
            />
          </button>
        </div>
        {projects.length ? (
          <ul ref={list} className="overflow-y-auto">
            {projects.map((project) => (
              <ProjectRow key={project.id} project={project} />
            ))}
          </ul>
        ) : (
          <p className="text-2" role="status">
            {loading
              ? 'Loading projects…'
              : search
                ? 'No matching projects'
                : 'No recent projects'}
          </p>
        )}
      </div>
    </section>
  )
}
