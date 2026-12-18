import type { Workspace } from '@src/lib/workspaces/layout'
import type { EditorsService } from '@src/lib/editors/registry/contract'
import type { EditorSave } from '@src/lib/save/registry/contract'
import type { RouterRegistryService } from '@src/registry/contracts/router'
import { openNewTab, transitionTab } from '@src/lib/workspaces/tabTransition'
import { PATHS } from '@src/lib/routePaths'
import type { EditorSave } from '@src/lib/save/registry/contract'
import { reportRejection } from '@src/lib/trap'
import {
  type createWorkspaceTabs,
  historyForTab,
  recentProjectHref,
  workspaceTabHistory,
  type WorkspaceTab,
  workspaceTabHistory,
} from '@src/lib/workspaces/tabs'
import type { RouterRegistryService } from '@src/registry/contracts/router'

export function showsWorkspaceTabs(path: string | undefined) {
  return (
    !!path &&
    (path === PATHS.HOME ||
      [PATHS.LIBRARY, PATHS.PROJECT, PATHS.LOCAL].some((prefix) =>
        path.startsWith(prefix + '/')
      ))
  )
}

function projectWorkspace(active?: Workspace) {
  if (!active) return
  if (active.defaultScope === 'project') return active.id
  switch (active.id) {
    case 'design':
    case 'modeling':
    case 'code':
      return 'design'
    case 'api':
    case 'interface-file':
      return 'interface-project'
  }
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
        const source = editor.src.peek()
        if (save && source && save.state(editor).peek().saving) {
          // Undo can match the last completed save while an older edit is still writing.
          const waiting = await save.withSourceLock([source], async () => {})
          if (!stillCurrent()) return
          const error = waiting ?? save.state(editor).peek().error
          if (error instanceof Error) {
            reportRejection(error)
            return
          }
        }
        if (!save?.state(editor).peek().dirty) continue
        const error = await save.save(editor)
        if (!stillCurrent()) return
        if (error instanceof Error) {
          reportRejection(error)
          return
        }
      }
      // An edit can arrive while a different document is saving.
      if (dirty().length) return
      if (replacement) {
        const target = targets[0]
        if (store.activeId.peek() !== target.id) return
        await router.navigate(replacement, {
          state: { ...workspaceTabHistory(target.id), replaceProject: true },
        })
        return
      }
      const current = store.items.peek()
      const index = current.findIndex((tab) => tab.id === store.activeId.peek())
      if (index >= 0 && ids.has(current[index].id)) {
        const neighbor =
          current.slice(index + 1).find((tab) => !ids.has(tab.id)) ??
          current.slice(0, index).findLast((tab) => !ids.has(tab.id))
        await transitionTab(store, neighbor ?? 'empty', () => {
          if (!stillCurrent() || dirty().length) return
          return router.navigate(neighbor?.href ?? PATHS.HOME, {
            replace: true,
            state: neighbor
              ? historyForTab(neighbor)
              : { emptyWorkspace: true },
          })
        })
        if (!stillCurrent() || unsaved().length) return
      }
      for (const id of ids) store.close(id)
    } finally {
      closing = false
    }
  }

  return {
    openProject: async (
      entry: Parameters<typeof recentProjectHref>[0],
      contributedWorkspace?: string
    ) => {
      const router = getRouter()
      if (!router) return
      const tab = store.items
        .peek()
        .find((item) => item.id === store.activeId.peek())
      const active = store.library.active.peek()?.definition
      const workspace = contributedWorkspace ?? projectWorkspace(active)
      const href = recentProjectHref(entry, workspace ?? 'design')
      if (!href) return
      if (tab && workspace) return leaveTabs([tab], href)
      return openNewTab(store, router.navigate, href)
    },
    newTab: async () => {
      const router = getRouter()
      if (!router) return
      await transitionTab(store, 'new', () =>
        router.navigate(PATHS.HOME, {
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
