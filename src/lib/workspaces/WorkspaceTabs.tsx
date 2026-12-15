import { posix } from '@chainner/node-path'
import { useSignals } from '@preact/signals-react/runtime'
import { CustomIcon } from '@src/components/CustomIcon'
import { showsWorkspaceTabs } from '@src/lib/workspaces/tabActions'
import { reportRejection } from '@src/lib/trap'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { historyForTab, type WorkspaceTab } from '@src/lib/workspaces/tabs'
import { useApp } from '@src/lib/boot'
import { routerService } from '@src/registry/contracts/router'
import { Link } from 'react-router-dom'

function tabLabel(tab: WorkspaceTab, showProject: boolean) {
  if (tab.scope === 'global') return tab.label
  const project = tab.opening.project.value.metadata.title
  if (tab.scope !== 'file' || !tab.file) return project
  const name = posix.basename(tab.file)
  if (!showProject) return name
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
      className="flex min-w-0 items-end gap-0.5 [-webkit-app-region:no-drag]"
    >
      <div className="flex min-w-0 gap-0.5 overflow-x-auto">
        {items.map((tab) => {
          const label = tabLabel(tab, showProject)
          const selected = active === tab.id
          return (
            <div
              key={tab.id}
              className={`flex h-8 max-w-48 shrink-0 items-center rounded-t-md ${selected ? 'bg-default text-default' : 'text-2 hover:bg-3'}`}
            >
              <Link
                to={tab.href}
                state={historyForTab(tab)}
                aria-current={selected ? 'page' : undefined}
                title={tab.scope === 'file' ? tab.file : label}
                className="min-w-0 truncate px-2 text-sm font-medium !text-inherit no-underline"
              >
                {label}
              </Link>

              <button
                type="button"
                aria-label={`Close ${label} tab`}
                className="m-0 mr-1 grid h-6 w-6 shrink-0 place-items-center rounded border-0 bg-transparent p-0 hover:bg-3"
                onClick={() =>
                  void store.closeTab(tab.id).catch(reportRejection)
                }
              >
                <CustomIcon name="close" aria-hidden className="h-3 w-3" />
              </button>
            </div>
          )
        })}
      </div>
      <button
        type="button"
        aria-label="New Home tab"
        title="New Home tab"
        className="mx-0.5 mb-1 grid h-6 w-6 shrink-0 place-items-center rounded border-0 bg-transparent p-0 text-2 hover:bg-3 hover:text-default focus-visible:outline-appForeground"
        onClick={() => void store.newTab().catch(reportRejection)}
      >
        <CustomIcon name="plus" aria-hidden className="h-4 w-4" />
      </button>
    </nav>
  )
}
