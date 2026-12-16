import { useSignals } from '@preact/signals-react/runtime'
import { useLayoutEffect, useRef, type ReactNode } from 'react'
import toast from 'react-hot-toast'
import { Link } from 'react-router-dom'
import { CustomIcon, type CustomIconName } from '@src/components/CustomIcon'
import { useProjectThumbnailUrl } from '@src/hooks/useProjectThumbnailUrl'
import { useApp } from '@src/lib/boot'
import { selectCommand } from '@src/lib/commandUtils'
import {
  factoryJobsFacet,
  factoryJobsNoticeFacet,
  personalPluginsFacet,
} from '@src/lib/home/registry/contract'
import { getHomeProjectDisplayName } from '@src/lib/homeProjects'
import { openExternalBrowserIfDesktop } from '@src/lib/openWindow'
import { PATHS } from '@src/lib/routePaths'
import { reportRejection } from '@src/lib/trap'
import { matchesWorkspace } from '@src/lib/workspaces/matching'
import { workspaceDefinitionsFacet } from '@src/lib/workspaces/registry/contract'
import {
  newWorkspaceTabHistory,
  recentProjectHref,
  workspaceTabHistory,
} from '@src/lib/workspaces/tabs'
import {
  type HomeProjectEntry,
  homeProjectActionsService,
  homeProjectEntriesFacet,
  homeProjectLoadingLibraryIdsFacet,
} from '@src/registry/contracts/homeProjects'
import { routerService } from '@src/registry/contracts/router'
import styles from './Widgets.module.css'

const destinations = {
  Design: ['design', 'home'],
  Manufacture: ['manufacture'],
  Extend: ['extend'],
  Interface: ['interface', 'api'],
}

type Section = keyof typeof destinations

type Target =
  | { action: 'new-job' | 'new-plugin' | 'new-token' }
  | { job: string }
  | { plugin: string }

function useOpenWorkspace(section: Section) {
  const { registry } = useApp()
  return (params?: Target) => {
    const candidates = registry.get(workspaceDefinitionsFacet)
    const workspace = destinations[section].find((id) =>
      candidates.some(
        (candidate) =>
          candidate.workspace.id === id &&
          matchesWorkspace(candidate, { tab: { scope: 'global' } })
      )
    )
    // An unknown workspace would silently fall back to Home.
    if (!workspace) {
      toast.error(`The ${section} workspace isn't available yet.`)
      return
    }
    const search = new URLSearchParams({ workspace, ...params })
    void Promise.resolve(
      registry.required(routerService).navigate(
        { pathname: PATHS.HOME, search: search.toString() },
        {
          state: workspaceTabHistory('home:' + crypto.randomUUID()),
        }
      )
    ).catch(reportRejection)
  }
}

export function WelcomeArea() {
  return (
    <div className={styles.welcomeArea}>
      <div className={styles.widgetGrid}>
        <DesignWidget />
        <ManufactureWidget />
        <ExtendWidget />
        <InterfaceWidget />
      </div>
    </div>
  )
}

function Widget({
  section,
  icon,
  children,
}: {
  section: Section
  icon: CustomIconName
  children: ReactNode
}) {
  const open = useOpenWorkspace(section)
  const label = `Open ${section} workspace`
  return (
    <div role="group" aria-label={section} className={styles.card}>
      <button
        type="button"
        onClick={() => open()}
        title={label}
        aria-label={label}
        className={styles.heading}
      >
        <CustomIcon
          name={icon}
          className="h-5 w-5 shrink-0 text-primary"
          aria-hidden
        />
        <span className="truncate">{section}</span>
        <CustomIcon
          name="arrowRight"
          className="ml-auto h-4 w-4 shrink-0 -rotate-45 text-2"
          aria-hidden
        />
      </button>
      <div className={styles.widget}>{children}</div>
    </div>
  )
}

function RecentWork({
  children,
  startLabel,
  start,
  browseLabel,
  browse,
}: {
  children: ReactNode
  startLabel: string
  start: () => void
  browseLabel: string
  browse: () => void
}) {
  return (
    <div className={styles.body}>
      <div className={styles.list}>{children}</div>
      <div className={styles.footer}>
        <button type="button" className={styles.action} onClick={start}>
          {startLabel}
        </button>
        <button type="button" className={styles.action} onClick={browse}>
          {browseLabel}
        </button>
      </div>
    </div>
  )
}

export function RecentProject({
  project,
  href,
  state = newWorkspaceTabHistory,
  current,
}: {
  state?: typeof newWorkspaceTabHistory | ReturnType<typeof workspaceTabHistory>
  current?: boolean
  project: HomeProjectEntry
  href: string
}) {
  useSignals()
  const { fileOperations, registry } = useApp()
  const actions = registry.required(homeProjectActionsService)
  const url = useProjectThumbnailUrl(
    project.thumbnail,
    project.localProjectPath ?? project.projectPath,
    fileOperations,
    project.remoteProjectId && project.thumbnail?.type !== 'local'
      ? { id: project.remoteProjectId, watch: actions.watchRemoteThumbnail }
      : undefined
  )
  const title = getHomeProjectDisplayName(project)
  const link = useRef<HTMLAnchorElement>(null)
  useLayoutEffect(() => {
    if (current) link.current?.scrollIntoView?.({ block: 'nearest' })
  }, [current])
  return (
    <Link
      ref={link}
      to={href}
      state={state}
      aria-current={current ? 'page' : undefined}
      title={title}
      className={`${styles.action} flex shrink-0 items-center gap-2 !py-1 font-medium`}
    >
      <span className="grid h-8 w-10 shrink-0 place-items-center overflow-hidden rounded bg-default">
        {url ? (
          <img src={url} alt="" className="h-8 w-10 object-cover" />
        ) : (
          <CustomIcon name="folder" className="h-4 w-4 text-2" aria-hidden />
        )}
      </span>
      <span className="truncate">{title}</span>
    </Link>
  )
}

function DesignWidget() {
  useSignals()
  const { registry, commands } = useApp()
  const open = useOpenWorkspace('Design')
  const actions = registry.required(homeProjectActionsService)
  const loading =
    registry.observe(homeProjectLoadingLibraryIdsFacet).value.length > 0
  const entries = registry.observe(homeProjectEntriesFacet).value
  const recent = []
  for (const project of entries.toSorted(
    (a, b) => (b.modified ?? 0) - (a.modified ?? 0)
  )) {
    const href = recentProjectHref(project)
    if (
      !href ||
      actions.pendingActions.value.has(project.id) ||
      !actions.canOpen(project, true)
    )
      continue
    recent.push({ project, href })
    if (recent.length === 6) break
  }
  return (
    <Widget section="Design" icon="folder">
      <RecentWork
        startLabel="New Design"
        start={() =>
          selectCommand(commands, {
            groupId: 'projects',
            name: 'Create project',
          })
        }
        browseLabel="All Projects"
        browse={() => open()}
      >
        {recent.length ? (
          recent.map(({ project, href }) => (
            <RecentProject key={project.id} project={project} href={href} />
          ))
        ) : (
          <p className="p-2 text-2" role="status">
            {loading ? 'Loading projects...' : 'No recent projects.'}
          </p>
        )}
      </RecentWork>
    </Widget>
  )
}

const tones = {
  active: 'text-river-80 dark:text-river-30',
  pending: 'text-warn-80 dark:text-warn-30',
  complete: 'text-succeed-80 dark:text-succeed-30',
}

function ManufactureWidget() {
  useSignals()
  const open = useOpenWorkspace('Manufacture')
  const { registry } = useApp()
  const jobs = registry.observe(factoryJobsFacet).value
  const notice = registry.observe(factoryJobsNoticeFacet).value
  return (
    <Widget section="Manufacture" icon="clipboardCheckmark">
      <RecentWork
        startLabel="Submit Factory Job"
        start={() => open({ action: 'new-job' })}
        browseLabel="Factory Portal"
        browse={() => open()}
      >
        {jobs.length ? (
          jobs.map((job) => (
            <button
              type="button"
              key={job.id}
              title={job.title}
              className={`${styles.action} ${styles.job} flex shrink-0 items-center justify-between gap-2`}
              onClick={() => open({ job: job.id })}
            >
              <span className="max-w-full truncate">{job.title}</span>
              <span
                className={`max-w-full shrink-0 ${job.tone ? tones[job.tone] : 'text-2'}`}
              >
                {job.status}
              </span>
            </button>
          ))
        ) : (
          <p className="p-2 text-2">{notice ?? 'No active quotes.'}</p>
        )}
      </RecentWork>
    </Widget>
  )
}

function ExtendWidget() {
  useSignals()
  const open = useOpenWorkspace('Extend')
  const plugins = useApp().registry.observe(personalPluginsFacet).value
  return (
    <Widget section="Extend" icon="code">
      <RecentWork
        startLabel="Create a Plugin"
        start={() => open({ action: 'new-plugin' })}
        browseLabel="Manage Plugins"
        browse={() => open()}
      >
        {plugins.length ? (
          plugins.map((plugin) => (
            <button
              type="button"
              key={plugin.id}
              title={plugin.title}
              className={`${styles.action} flex shrink-0 flex-wrap items-center justify-between gap-2`}
              onClick={() => open({ plugin: plugin.id })}
            >
              <span className="max-w-full truncate font-semibold">
                {plugin.title}
              </span>
              <span className="rounded bg-default px-2 py-1">Edit Plugin</span>
            </button>
          ))
        ) : (
          <p className="p-2 text-2">Create a personal plugin with Zookeeper.</p>
        )}
      </RecentWork>
    </Widget>
  )
}

const guides = [
  { title: 'API Docs', url: 'https://zoo.dev/docs/developer-tools/api' },
  {
    title: 'Connect an AI Assistant (MCP)',
    url: 'https://zoo.dev/docs/developer-tools/mcp',
  },
  {
    title: 'Use the Zoo CLI',
    url: 'https://zoo.dev/docs/developer-tools/cli/manual',
  },
  {
    title: 'Set Up an Editor (LSP)',
    url: 'https://github.com/KittyCAD/modeling-app/tree/main/rust/kcl-language-server#vscode',
  },
]

function InterfaceWidget() {
  const open = useOpenWorkspace('Interface')
  return (
    <Widget section="Interface" icon="layout">
      <div className={styles.tiles}>
        <button
          type="button"
          className={styles.action}
          onClick={() => open({ action: 'new-token' })}
        >
          Create API Token
        </button>
        <button type="button" className={styles.action} onClick={() => open()}>
          Manage API Tokens
        </button>
        {guides.map(({ title, url }) => (
          <a
            key={url}
            className={styles.action}
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            onClick={openExternalBrowserIfDesktop(url)}
          >
            {title}
          </a>
        ))}
      </div>
    </Widget>
  )
}
