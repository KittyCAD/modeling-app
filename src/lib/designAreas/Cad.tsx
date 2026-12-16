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

const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })

function ProjectRow({ project }: { project: HomeProjectEntry }) {
  useSignals()
  const { registry, fileOperations } = useApp()
  const watch = registry.required(
    homeProjectActionsService
  ).watchRemoteThumbnail
  const image = useProjectThumbnailUrl(
    project.thumbnail,
    project.localProjectPath ?? project.projectPath,
    fileOperations,
    project.remoteProjectId && project.thumbnail?.type !== 'local'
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
      <span className="truncate font-medium" title={name}>
        {name}
      </span>
      <span className="text-xs text-2">
        {count == null
          ? 'Files unknown'
          : `${count} file${count === 1 ? '' : 's'}`}
      </span>
      <span className="text-xs text-2">
        {project.modified == null
          ? 'Date unknown'
          : 'Edited ' + date.format(project.modified)}
      </span>
    </>
  )
  return (
    <li className="border-b b-4/50 last:border-0">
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
  const projects = registry
    .observe(homeProjectEntriesFacet)
    .value.toSorted(getSortFunction('modified:desc'))
    .slice(0, 10)
  const loading =
    registry.observe(homeProjectLoadingLibraryIdsFacet).value.length > 0
  return (
    <section
      aria-label="CAD"
      className={`${styles.body} bg-default text-default`}
    >
      <div className={styles.content}>
        <h2 className="text-sm font-semibold">Recent projects</h2>
        {projects.length ? (
          <ul>
            {projects.map((project) => (
              <ProjectRow key={project.id} project={project} />
            ))}
          </ul>
        ) : (
          <p className="text-2" role="status">
            {loading ? 'Loading projects…' : 'No recent projects'}
          </p>
        )}
      </div>
    </section>
  )
}
