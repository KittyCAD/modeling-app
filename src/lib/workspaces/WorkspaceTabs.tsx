import { posix } from '@chainner/node-path'
import { useSignals } from '@preact/signals-react/runtime'
import { CustomIcon } from '@src/components/CustomIcon'
import { PATHS } from '@src/lib/routePaths'
import { reportRejection } from '@src/lib/trap'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import {
  historyForTab,
  workspaceTabHistory,
  type WorkspaceTab,
} from '@src/lib/workspaces/tabs'
import { useApp } from '@src/lib/boot'
import { editorsService } from '@src/lib/editors/registry/contract'
import { editorSaveService } from '@src/lib/save/registry/contract'
import { routerService } from '@src/registry/contracts/router'
import { Link } from 'react-router-dom'

function tabLabel(tab: WorkspaceTab, showProject: boolean) {
  if (tab.scope === 'global') return 'Home'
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
  if (
    !store ||
    !router ||
    !path ||
    !(
      path === PATHS.HOME ||
      [PATHS.LIBRARY, PATHS.PROJECT, PATHS.LOCAL].some((prefix) =>
        path.startsWith(`${prefix}/`)
      )
    )
  )
    return null

  const items = store.items.value
  const active = store.activeId.value
  const showProject =
    new Set(
      items.flatMap((tab) => (tab.scope === 'global' ? [] : [tab.opening]))
    ).size > 1
  async function close(targets: readonly WorkspaceTab[]) {
    if (!store || !router) return
    const ids = new Set(targets.map((tab) => tab.id))
    const retiring = new Set(
      targets.flatMap((tab) => (tab.scope === 'global' ? [] : [tab.opening]))
    )
    for (const tab of items) {
      if (!ids.has(tab.id) && tab.scope !== 'global')
        retiring.delete(tab.opening)
    }
    const save = app.registry.optional(editorSaveService)
    const editors = app.registry.optional(editorsService)
    const dirty = () =>
      editors?.editors
        .peek()
        .filter(
          (editor) =>
            editor.opening &&
            retiring.has(editor.opening) &&
            save?.state(editor).peek().dirty
        ) ?? []
    for (const editor of dirty()) {
      const error = await save?.save(editor)
      if (error instanceof Error) {
        reportRejection(error)
        return
      }
    }
    // An edit can arrive while a different document is saving.
    if (dirty().length) return
    const current = store.items.peek()
    const index = current.findIndex((tab) => tab.id === store.activeId.peek())
    if (index >= 0 && ids.has(current[index].id)) {
      const neighbor =
        current.slice(index + 1).find((tab) => !ids.has(tab.id)) ??
        current.slice(0, index).findLast((tab) => !ids.has(tab.id))
      await router.navigate(neighbor?.href ?? PATHS.HOME, {
        replace: true,
        state: neighbor ? historyForTab(neighbor) : { emptyWorkspace: true },
      })
    }
    for (const id of ids) store.close(id)
  }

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
                onClick={() => void close([tab]).catch(reportRejection)}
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
        className="grid h-8 w-8 shrink-0 place-items-center rounded hover:bg-3"
        onClick={() =>
          void Promise.resolve(
            router.navigate(PATHS.HOME, {
              replace: !items.length,
              state: workspaceTabHistory('home:' + crypto.randomUUID()),
            })
          ).catch(reportRejection)
        }
      >
        <CustomIcon name="plus" aria-hidden className="h-4 w-4" />
      </button>
      {items.length > 1 && (
        <button
          type="button"
          aria-label="Close all tabs"
          className="h-8 shrink-0 rounded px-2 text-xs text-2 hover:bg-3"
          onClick={() => void close(items).catch(reportRejection)}
        >
          Close all
        </button>
      )}
    </nav>
  )
}
