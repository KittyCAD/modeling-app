import { useSignals } from '@preact/signals-react/runtime'
import { useEffect, useState } from 'react'
import { authService } from '@src/lib/auth/registry/contract'
import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import { reportRejection } from '@src/lib/trap'
import { CustomIcon } from '@src/components/CustomIcon'
import { useApp } from '@src/lib/boot'
import { RecentProject } from '@src/lib/home/Widgets'
import { getHomeProjectDisplayName } from '@src/lib/homeProjects'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import {
  recentProjectHref,
  workspaceTabHistory,
  newWorkspaceTabHistory,
} from '@src/lib/workspaces/tabs'
import {
  homeProjectActionsService,
  homeProjectEntriesFacet,
  homeProjectLoadingLibraryIdsFacet,
} from '@src/registry/contracts/homeProjects'
import { routerService } from '@src/registry/contracts/router'
import styles from './Factory.module.css'

export function Projects() {
  useSignals()
  const { registry } = useApp()
  const [query, search] = useState('')
  const cloud = registry.optional(cloudStorageService)
  const signedIn = registry.optional(authService)?.isLoggedIn.value
  const listing = signedIn && cloud?.projectListStatus.value
  // Direct project links bypass Home, where cloud libraries normally load.
  useEffect(() => {
    if (cloud && listing === 'unloaded' && !cloud.projectsLoading.peek())
      void cloud.listProjects().catch(reportRejection)
  }, [cloud, listing])
  const entries = registry.observe(homeProjectEntriesFacet).value
  const actions = registry.optional(homeProjectActionsService)
  const loading =
    registry.observe(homeProjectLoadingLibraryIdsFacet).value.length > 0
  const { pathname } = registry.required(routerService).location.value
  const tabId = registry.optional(workspaceTabsService)?.activeId.value
  const state = tabId ? workspaceTabHistory(tabId) : newWorkspaceTabHistory
  const filter = query.trim().toLowerCase()
  const projects = entries
    .toSorted((a, b) => (b.modified ?? 0) - (a.modified ?? 0))
    .flatMap((project) => {
      const href = recentProjectHref(project)
      if (
        !href ||
        !actions?.canOpen(project, true) ||
        actions.pendingActions.value.has(project.id) ||
        !getHomeProjectDisplayName(project).toLowerCase().includes(filter)
      )
        return []
      return [
        <RecentProject
          key={project.id}
          project={project}
          href={href + '?workspace=manufacture-project'}
          state={state}
          current={pathname === href}
        />,
      ]
    })
  return (
    <div className={styles.area}>
      <div className="flex h-full flex-col gap-2 p-2">
        <input
          type="search"
          aria-label="Search projects"
          value={query}
          onChange={(event) => search(event.target.value)}
          placeholder="Search projects"
        />
        {cloud && listing === 'failed' && (
          <button
            type="button"
            className={styles.secondary}
            disabled={cloud.projectsLoading.value}
            onClick={() => void cloud.listProjects().catch(reportRejection)}
          >
            Retry loading cloud projects
          </button>
        )}
        <nav className={styles.projectList} aria-label="Projects">
          {projects.length ? (
            projects
          ) : (
            <span className="p-2 text-2" role="status">
              {loading
                ? 'Loading projects…'
                : query
                  ? 'No matching projects.'
                  : 'No projects available.'}
            </span>
          )}
        </nav>
      </div>
    </div>
  )
}

export function EmptyFiles() {
  return (
    <div className={styles.empty}>
      <CustomIcon name="folder" className="h-7 w-7" aria-hidden />
      Select a project to browse its files.
    </div>
  )
}

export function EmptyViewer() {
  useSignals()
  const location = useApp().registry.required(routerService).location.value
  const file = new URLSearchParams(location.search).get('file')
  return (
    <div className={styles.empty}>
      <CustomIcon name="model" className="h-12 w-12" aria-hidden />
      {file && <strong className="break-all text-default">{file}</strong>}
      {file && /\.ste?p$/i.test(file)
        ? 'STEP files can be quoted without a preview.'
        : 'Select a KCL file to preview the model.'}
    </div>
  )
}
