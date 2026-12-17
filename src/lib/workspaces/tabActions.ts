import type { EditorsService } from '@src/lib/editors/registry/contract'
import { PATHS } from '@src/lib/routePaths'
import type { EditorSave } from '@src/lib/save/registry/contract'
import { reportRejection } from '@src/lib/trap'
import {
  type createWorkspaceTabs,
  historyForTab,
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

/** The strip and keymap share one close operation, including saves for the last claim. */
export function createTabActions(
  store: ReturnType<typeof createWorkspaceTabs>,
  getRouter: () => RouterRegistryService | undefined,
  getEditors: () => EditorsService | undefined,
  getSave: () => EditorSave | undefined
) {
  let closing = false
  async function close(targets: readonly WorkspaceTab[]) {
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
      const dirty = () =>
        editors?.editors
          .peek()
          .filter(
            (editor) =>
              [...retiring].some(
                (opening) => editors.openingFor(editor) === opening
              ) && save?.state(editor).peek().dirty
          ) ?? []
      for (const editor of dirty()) {
        const error = await save?.save(editor)
        if (!stillCurrent()) return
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
        if (!stillCurrent() || dirty().length) return
      }
      for (const id of ids) store.close(id)
    } finally {
      closing = false
    }
  }

  return {
    newTab: async () => {
      const router = getRouter()
      if (!router) return
      await router.navigate(PATHS.HOME, {
        replace: !store.items.peek().length,
        state: workspaceTabHistory('home:' + crypto.randomUUID()),
      })
    },
    closeTab: (id = store.activeId.peek()) =>
      close(store.items.peek().filter((tab) => tab.id === id)),
    closeAll: () => close(store.items.peek()),
  }
}
