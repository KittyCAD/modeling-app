import { useSignals } from '@preact/signals-react/runtime'
import { CustomIcon } from '@src/components/CustomIcon'
import { useProjectThumbnailUrl } from '@src/hooks/useProjectThumbnailUrl'
import { getHomeProjectDisplayName } from '@src/lib/homeProjects'
import { getSortFunction } from '@src/lib/sorting'
import { reportRejection } from '@src/lib/trap'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import type {
  HomeProjectActionsService,
  HomeProjectEntry,
} from '@src/registry/contracts/homeProjects'
import { type ReactNode, useId, useState } from 'react'

const byRecentModification = getSortFunction<HomeProjectEntry>('modified:desc')

function ProjectDrawerButton({
  project,
  active,
  expanded,
  disabled,
  fileOperations,
  onOpen,
}: {
  project: HomeProjectEntry
  active: boolean
  expanded: boolean
  disabled: boolean
  fileOperations: FileOperationsRegistryService
  onOpen: () => void
}) {
  const title = getHomeProjectDisplayName(project)
  const thumbnail = useProjectThumbnailUrl(project.thumbnail, fileOperations)
  return (
    <button
      type="button"
      className={`m-0 flex w-full min-w-0 items-center rounded border border-transparent p-1 text-xs aria-[current=true]:border-primary aria-[current=true]:bg-primary/10 ${expanded ? 'gap-2 text-left' : 'flex-col gap-1'}`}
      aria-label={`Open ${title}`}
      aria-current={active || undefined}
      disabled={disabled}
      title={title}
      onClick={onOpen}
    >
      <span className="grid size-12 shrink-0 place-items-center overflow-hidden rounded-sm bg-3">
        {thumbnail ? (
          <img src={thumbnail} alt="" className="size-full object-cover" />
        ) : (
          <CustomIcon name="folder" className="size-6" />
        )}
      </span>
      <span className="max-w-full truncate">{title}</span>
    </button>
  )
}

export function ZookeeperProjectDrawer({
  paneToggle,
  activeProjectPath,
  projects,
  actions,
  fileOperations,
  onOpenProject,
}: {
  paneToggle: ReactNode
  activeProjectPath: string | undefined
  projects: readonly HomeProjectEntry[]
  actions: HomeProjectActionsService
  fileOperations: FileOperationsRegistryService
  onOpenProject: (project: HomeProjectEntry, active: boolean) => Promise<void>
}) {
  useSignals()
  const [expanded, setExpanded] = useState(false)
  const [openingProject, setOpeningProject] = useState(false)
  const listId = useId()

  async function openProject(project: HomeProjectEntry, active: boolean) {
    if (openingProject) return
    setOpeningProject(true)
    try {
      await onOpenProject(project, active)
      setExpanded(false)
    } finally {
      setOpeningProject(false)
    }
  }

  return (
    <aside
      aria-label="Project drawer"
      className={`flex shrink-0 flex-col border-l b-4 bg-1 ${expanded ? 'w-[min(14rem,18vw)]' : 'w-[4.5rem]'}`}
    >
      <div className="flex min-w-0 items-center justify-between border-b b-4">
        {paneToggle}
        {expanded && <h2 className="truncate text-xs">Projects</h2>}
        <button
          type="button"
          className="m-0 shrink-0 rounded p-1"
          aria-label={
            expanded ? 'Collapse project drawer' : 'Expand project drawer'
          }
          aria-expanded={expanded}
          aria-controls={listId}
          onClick={() => setExpanded(!expanded)}
        >
          <CustomIcon
            name="arrowRight"
            className={`size-4 ${expanded ? '' : 'rotate-180'}`}
          />
        </button>
      </div>
      <ul
        id={listId}
        aria-label="Projects"
        className="min-h-0 space-y-1 overflow-y-auto px-1 py-2"
      >
        {projects
          .filter((project) => actions.canOpen(project))
          .toSorted(byRecentModification)
          .map((project) => {
            const path = project.localProjectPath ?? project.projectPath
            const active = path !== undefined && path === activeProjectPath
            return (
              <li key={project.id}>
                <ProjectDrawerButton
                  project={project}
                  active={active}
                  expanded={expanded}
                  disabled={
                    openingProject ||
                    actions.pendingActions.value.has(project.id)
                  }
                  fileOperations={fileOperations}
                  onOpen={() =>
                    void openProject(project, active).catch(reportRejection)
                  }
                />
              </li>
            )
          })}
      </ul>
    </aside>
  )
}
