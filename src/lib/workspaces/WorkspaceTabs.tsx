import { posix } from '@chainner/node-path'
import { useSignals } from '@preact/signals-react/runtime'
import { CustomIcon } from '@src/components/CustomIcon'
import { showsWorkspaceTabs } from '@src/lib/workspaces/tabActions'
import { reportRejection } from '@src/lib/trap'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import {
  historyForTab,
  versionLabel,
  type WorkspaceTab,
} from '@src/lib/workspaces/tabs'
import { useApp } from '@src/lib/boot'
import { routerService } from '@src/registry/contracts/router'
import { Link } from 'react-router-dom'

const tabIcons = {
  global: 'layout',
  project: 'folder',
  file: 'file',
} as const

function tabLabel(tab: WorkspaceTab, showProject: boolean) {
  if (tab.scope === 'global') return tab.label
  const { metadata, version } = tab.opening.project.value
  const prefix = version ? versionLabel(version.versionId) + ' ' : ''
  const project = prefix + metadata.title
  if (tab.scope !== 'file' || !tab.file) return project
  const name = posix.basename(tab.file)
  if (!showProject) return prefix + name
  const nested = posix.dirname(tab.file) === '.' ? '' : '../'
  return `${project}/${nested}${name}`
}

export function WorkspaceTabs() {
  const app = useApp()
  useSignals()
  const store = app.registry.optional(workspaceTabsService)
  const router = app.registry.optional(routerService)
  const path = router?.location.value.pathname
  if (!store || !showsWorkspaceTabs(path)) return null

  const items = store.items.value
  const active = store.activeId.value
  const showProject =
    new Set(
      items.flatMap((tab) => (tab.scope === 'global' ? [] : [tab.opening]))
    ).size > 1

  return (
    <nav
      aria-label="Workspace tabs"
      className="flex min-w-0 items-center gap-1 [-webkit-app-region:no-drag]"
    >
      <div className="flex min-w-0 gap-1 overflow-x-auto py-1">
        {items.map((tab) => {
          const label = tabLabel(tab, showProject)
          const selected = active === tab.id
          return (
            <div
              key={tab.id}
              className={`flex h-7 max-w-48 shrink-0 items-center rounded-md border pr-1 ${selected ? 'b-4 bg-default text-default shadow-sm' : 'border-transparent text-2 hover:bg-3/50 hover:text-default'}`}
            >
              <Link
                to={tab.href}
                state={historyForTab(tab)}
                aria-current={selected ? 'page' : undefined}
                title={tab.scope === 'file' ? tab.file : label}
                className="flex h-full min-w-0 items-center gap-1.5 rounded px-2 text-sm font-medium !text-inherit no-underline focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-primary"
              >
                <CustomIcon
                  name={tabIcons[tab.scope]}
                  aria-hidden
                  className={`h-4 w-4 shrink-0 ${selected ? 'text-primary' : 'text-2'}`}
                />
                <span className="truncate">{label}</span>
              </Link>

              <button
                type="button"
                aria-label={`Close ${label} tab`}
                className="m-0 grid h-5 w-5 shrink-0 place-items-center rounded border-0 bg-transparent p-0 text-2 hover:bg-3 hover:text-default focus-visible:outline focus-visible:outline-primary"
                onClick={() =>
                  void store.closeTab(tab.id).catch(reportRejection)
                }
              >
                <CustomIcon name="close" aria-hidden className="h-4 w-4" />
              </button>
            </div>
          )
        })}
      </div>
      <button
        type="button"
        aria-label="New Home tab"
        title="New Home tab"
        className="m-0 grid h-7 w-7 shrink-0 place-items-center rounded-md border-0 bg-transparent p-0 text-2 hover:bg-3 hover:text-default focus-visible:outline focus-visible:outline-primary"
        onClick={() => void store.newTab().catch(reportRejection)}
      >
        <CustomIcon name="plus" aria-hidden className="h-5 w-5" />
      </button>
    </nav>
  )
}
