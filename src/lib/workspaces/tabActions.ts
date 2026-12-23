import toast from 'react-hot-toast'
import type { EditorsService } from '@src/lib/editors/registry/contract'
import type { EditorSave } from '@src/lib/save/registry/contract'
import type { RouterRegistryService } from '@src/registry/contracts/router'
import { openNewTab, transitionTab } from '@src/lib/workspaces/tabTransition'
import { libraryView } from '@src/lib/workspaces/presets'
import { PATHS } from '@src/lib/routePaths'
import { reportRejection } from '@src/lib/trap'
import {
  historyForTab,
  isReusableProjectTab,
  recentProjectHref,
  workspaceTabHistory,
  type RecentProject,
  type WorkspaceTab,
  type createWorkspaceTabs,
} from '@src/lib/workspaces/tabs'

export function showsWorkspaceTabs(path: string | undefined) {
  return (
    !!path &&
    (path === PATHS.HOME ||
      [PATHS.LIBRARY, PATHS.PROJECT, PATHS.LOCAL].some((prefix) =>
        path.startsWith(prefix + '/')
      ))
  )
}

/** The strip and keymap share one close operation, including saves for the last claim. */
export function createTabActions(
  store: ReturnType<typeof createWorkspaceTabs>,
  getRouter: () => RouterRegistryService | undefined,
  getEditors: () => EditorsService | undefined,
  getSave: () => EditorSave | undefined
) {
  let closing = false
  async function leaveTabs(
    targets: readonly WorkspaceTab[],
    replacement?: string
  ) {
    const router = getRouter()
    if (!router || !targets.length || closing) return
    closing = true
    try {
      const items = store.items.peek()
      const ids = new Set(targets.map((tab) => tab.id))
      const retiring = new Set(
        targets.flatMap((tab) => (tab.scope === 'global' ? [] : [tab.opening]))
      )
      for (const tab of items) {
        if (!ids.has(tab.id) && tab.scope !== 'global')
          retiring.delete(tab.opening)
      }
      const save = getSave()
      const editors = getEditors()
      // A Tab ID survives rebinding. A pending close belongs to the captured
      // destinations and services, even if the same IDs still appear in the strip.
      const stillCurrent = () =>
        targets.every((target) => store.items.peek().includes(target)) &&
        getRouter() === router &&
        getEditors() === editors &&
        getSave() === save
      const unsaved = () =>
        editors?.editors.peek().filter((editor) => {
          const opening = editors.openingFor(editor)
          if (!opening || !retiring.has(opening)) return false
          const state = save?.state(editor).peek()
          return state?.dirty || state?.saving
        }) ?? []
      for (const editor of unsaved()) {
        const explainFailure = (error: Error) => {
          reportRejection(error)
          const opening = editors?.openingFor(editor)
          if (!opening) return
          // Only the visible project has save feedback in the toolbar.
          const items = store.items.peek()
          const active = items.find((tab) => tab.id === store.activeId.peek())
          if (active && active.scope !== 'global' && active.opening === opening)
            return
          const tab = targets.find(
            (item) => item.scope !== 'global' && item.opening === opening
          )
          if (!tab) return
          const title = opening.project.peek().metadata.title
          const duplicate = items.some(
            (item) =>
              item.scope !== 'global' &&
              item.opening !== opening &&
              item.opening.project.peek().metadata.title.normalize() ===
                title.normalize()
          )
          const label = duplicate
            ? `tab ${items.indexOf(tab) + 1} (“${title}”)`
            : `“${title}”`
          toast.error(
            `Couldn’t close ${label}. If saving still fails, choose Retry in that tab.`,
            { id: `background-tab-save:${tab.id}` }
          )
        }
        const source = editor.src.peek()
        if (save && source && save.state(editor).peek().saving) {
          // Undo can match the last completed save while an older edit is still writing.
          const waiting = await save.withSourceLock([source], async () => {})
          if (!stillCurrent()) return
          const error = waiting ?? save.state(editor).peek().error
          if (error instanceof Error) {
            explainFailure(error)
            return
          }
        }
        if (!save?.state(editor).peek().dirty) continue
        const error = await save.save(editor)
        if (!stillCurrent()) return
        if (error instanceof Error) {
          explainFailure(error)
          return
        }
      }
      // An edit can arrive while a different document is saving.
      if (unsaved().length) return
      if (replacement) {
        const target = targets[0]
        if (store.activeId.peek() !== target.id) return
        await router.navigate(replacement, {
          state: {
            ...workspaceTabHistory(target.id),
            replaceProject: true,
          },
        })
        return
      }
      const current = store.items.peek()
      const index = current.findIndex((tab) => tab.id === store.activeId.peek())
      if (index >= 0 && ids.has(current[index].id)) {
        const neighbor =
          current.slice(index + 1).find((tab) => !ids.has(tab.id)) ??
          current.slice(0, index).findLast((tab) => !ids.has(tab.id))
        let switched = false
        await transitionTab(store, neighbor ?? 'empty', async () => {
          if (!stillCurrent() || unsaved().length) return
          await router.navigate(neighbor?.href ?? PATHS.HOME, {
            state: neighbor
              ? historyForTab(neighbor)
              : { emptyWorkspace: true },
            replace: true,
          })
          switched = true
        })
        if (!switched || !stillCurrent() || unsaved().length) return
      }
      for (const id of ids) store.close(id)
    } finally {
      closing = false
    }
  }

  function activateOpenProject(href: string, router: RouterRegistryService) {
    const destination = new URL(href, 'https://app.zoo.dev')
    const open = store.items.peek().find((tab) => {
      if (!isReusableProjectTab(tab)) return false
      const url = new URL(tab.href, destination)
      return (
        url.pathname === destination.pathname &&
        url.searchParams.get('version') ===
          destination.searchParams.get('version')
      )
    })
    if (open)
      return transitionTab(store, open, () =>
        router.navigate(open.href, { state: historyForTab(open) })
      )
  }

  return {
    // Opening and selecting have different destinations regardless of which Areas are visible.
    openProject: async (
      entry: RecentProject,
      contributedWorkspace?: string
    ) => {
      const href = recentProjectHref(entry, contributedWorkspace ?? 'design')
      const router = getRouter()
      if (!href || !router) return
      const tab = store.items
        .peek()
        .find((item) => item.id === store.activeId.peek())
      const activated = activateOpenProject(href, router)
      if (activated) return activated
      if (tab && contributedWorkspace) return leaveTabs([tab], href)
      await openNewTab(store, router.navigate, href)
    },
    selectProject: async (entry: RecentProject) => {
      const active = store.selection.peek()
      const destination = store.projectDestination
      if (!active || !destination) return
      const tab = store.items.peek().find((item) => item.id === active.tabId)
      if (!tab || tab.id !== store.activeId.peek()) return
      const href = recentProjectHref(entry, destination, true)
      // Selection rebinds this workspace even if another tab shows the project.
      if (href) await leaveTabs([tab], href)
    },
    // A separate Libraries tab keeps the originating search and layout intact.
    openLibraries: async (focus?: { libraryId: string; projectId: string }) => {
      const router = getRouter()
      if (!router) return
      const href = focus
        ? PATHS.LIBRARY + '/' + encodeURIComponent(focus.libraryId)
        : PATHS.HOME + '?workspace=' + libraryView.id
      await transitionTab(store, 'new', () =>
        router.navigate(href, {
          state: {
            ...workspaceTabHistory('home:' + crypto.randomUUID()),
            ...(focus && { focusProjectId: focus.projectId }),
          },
        })
      )
    },
    newTab: async () => {
      const router = getRouter()
      if (!router) return
      await transitionTab(store, 'new', () =>
        router.navigate(PATHS.HOME + '?workspace=home.dashboard', {
          replace: !store.items.peek().length,
          state: workspaceTabHistory('home:' + crypto.randomUUID()),
        })
      )
    },
    closeTab: (id = store.activeId.peek()) =>
      leaveTabs(store.items.peek().filter((tab) => tab.id === id)),
    closeAll: () => leaveTabs(store.items.peek()),
  }
}
