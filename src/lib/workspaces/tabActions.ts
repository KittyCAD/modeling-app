import { libraryHref } from '@src/lib/projectLibraries/navigation'
import { computed } from '@preact/signals-core'
import toast from 'react-hot-toast'
import type { EditorsService } from '@src/lib/editors/registry/contract'
import type { EditorSave } from '@src/lib/save/registry/contract'
import type { RouterRegistryService } from '@src/lib/navigation/registry/contract'
import type { Navigate } from '@src/lib/navigation/entry'
import { openNewTab, transitionTab } from '@src/lib/workspaces/tabTransition'
import { libraryView } from '@src/lib/workspaces/presets'
import { PATHS } from '@src/lib/navigation/paths'
import { reportRejection } from '@src/lib/trap'
import {
  historyForTab,
  findOpenProjectTab,
  isDesignDraft,
  workspaceIdForTab,
  recentProjectHref,
  workspaceTabHistory,
  workspaceTabId,
  type RecentProject,
  type WorkspaceTab,
  type createWorkspaceTabs,
} from '@src/lib/workspaces/tabs'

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
      const activeId = store.activeId.peek()
      const latest =
        activeId && ids.has(activeId) ? store.beginVisit() : undefined
      const cancelVisits = () =>
        router.cancelPending(({ state, key }) => {
          const id = workspaceTabId(state, key)
          return id !== undefined && ids.has(id)
        })
      // Selecting the destination while its save is pending would rebind
      // the tab and invalidate this close.
      if (!replacement) cancelVisits()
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
        if (!latest?.() || store.activeId.peek() !== target.id) return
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
          if (!latest?.() || !stillCurrent() || unsaved().length) return
          await router.navigate(neighbor?.href ?? PATHS.HOME, {
            state: neighbor
              ? historyForTab(neighbor)
              : { emptyWorkspace: true },
            replace: true,
            onCommit: () => {
              switched = true
            },
          })
        })
        if (!switched || !stillCurrent() || unsaved().length) return
      }
      // Another visit can start during a save or a transition.
      cancelVisits()
      for (const id of ids) store.close(id)
    } finally {
      closing = false
    }
  }

  async function selectTab(tab: WorkspaceTab) {
    const router = getRouter()
    if (!router || !store.items.peek().includes(tab)) return
    const latest = store.beginVisit()
    // The old tab stays selected while its replacement loads.
    if (store.activeId.peek() === tab.id) return router.cancelPending()
    await transitionTab(store, tab, () => {
      // The transition callback can run after a close, rebind or provider change.
      if (
        !latest() ||
        getRouter() !== router ||
        !store.items.peek().includes(tab)
      )
        return
      // Distinct tabs can share an address. Back must restore the previous tab.
      return router.navigate(tab.href, { state: historyForTab(tab) })
    })
  }

  // Opening can resume any working Tab. Selection must also preserve the
  // requested Workspace, even when another Tab already owns the opening.
  function activateOpenProject(entry: RecentProject, workspace?: string) {
    const open = findOpenProjectTab(store.items.peek(), entry, workspace)
    if (open) return selectTab(open)
  }

  return {
    canNavigate: computed(() => !!getRouter()),
    visible: computed(() => {
      const shell = getRouter()?.selection.value.shell
      return shell?.kind === 'home' || shell?.project === true
    }),
    selectTab,
    openGlobal: async (
      target:
        | string
        | { kind: 'designDraft'; navigate?: Navigate }
        | { kind: 'destination'; workspace: string; fresh?: boolean },
      areaId?: string,
      params?: Record<string, string>
    ) => {
      const router = getRouter()
      if (!router) return
      const draft = typeof target !== 'string' && target.kind === 'designDraft'
      const destination =
        typeof target !== 'string' && target.kind === 'destination'
          ? target
          : undefined
      const workspace =
        typeof target === 'string'
          ? target
          : draft
            ? 'design'
            : target.workspace
      const items = store.items.peek()
      const matches = (tab: WorkspaceTab) => {
        if (draft) return isDesignDraft(tab)
        if (isDesignDraft(tab)) return false
        if (tab.scope !== 'global' || (!destination && tab.resource))
          return false
        return (
          (workspaceIdForTab(tab) ?? tab.resource?.defaultWorkspace) ===
          workspace
        )
      }
      // Explicit destinations replace the resource in the current presentation.
      // Resuming a workspace can instead keep its own guide and other options.
      const existing = destination?.fresh
        ? undefined
        : (items.find(
            (tab) => tab.id === store.activeId.peek() && matches(tab)
          ) ?? items.find(matches))
      const search = new URLSearchParams(
        destination ? undefined : existing?.href.split('?')[1]
      )
      search.set('workspace', workspace)
      // One-shot actions belong to this navigation. Keep the selected setup guide.
      search.delete('action')
      for (const [key, value] of Object.entries(params ?? {}))
        search.set(key, value)
      const href = `${PATHS.HOME}?${search}`
      const id = existing?.id ?? 'home:' + crypto.randomUUID()
      // The chat list already reserved the visit for a guarded draft.
      const latest = draft && target.navigate ? undefined : store.beginVisit()
      // Reserve the reveal in click order. A delayed transition must not
      // replace the reveal for a newer visit to a saved chat.
      const state = {
        ...workspaceTabHistory(id),
        ...(draft ? { designDraft: true } : {}),
        ...(areaId ? { revealArea: store.requestArea(href, areaId) } : {}),
      }
      // Opening another workspace can beat the initial Home settings read.
      // Give that Home its history entry before navigating away from it.
      const { shell, options, state: from, key } = router.selection.peek()
      if (
        !store.activeId.peek() &&
        items.length === 1 &&
        items[0]?.id === 'home' &&
        shell.kind === 'home' &&
        !options.length &&
        !from?.emptyWorkspace
      ) {
        store.visitHome(PATHS.HOME, workspaceTabId(from, key), key)
      }
      return transitionTab(store, existing ?? 'new', () => {
        if (
          (latest && !latest()) ||
          getRouter() !== router ||
          (existing && !store.items.peek().includes(existing))
        )
          return
        const navigate =
          draft && target.navigate ? target.navigate : router.navigate
        return navigate(href, { state })
      })
    },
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
      const activated = activateOpenProject(entry, contributedWorkspace)
      if (activated) return activated
      if (tab && contributedWorkspace) return leaveTabs([tab], href)
      await openNewTab(store, router.navigate, href)
    },
    openProjectInNewTab: async (entry: RecentProject, workspace: string) => {
      const href = recentProjectHref(entry, workspace)
      const router = getRouter()
      if (!href || !router) return
      await openNewTab(store, router.navigate, href, {
        newWorkspaceTab: 'independent',
      })
    },
    selectProject: async (entry: RecentProject) => {
      const active = store.selection.peek()
      const destination = store.projectDestination
      if (!active || !destination) return
      const tab = store.items.peek().find((item) => item.id === active.tabId)
      if (!tab || tab.id !== store.activeId.peek()) return
      const href = recentProjectHref(
        entry,
        destination,
        destination !== 'design'
      )
      if (href)
        await (activateOpenProject(entry, destination) ??
          leaveTabs([tab], href))
    },
    // A separate Libraries tab keeps the originating search and layout intact.
    openLibraries: async (focus?: { libraryId: string; projectId: string }) => {
      const router = getRouter()
      if (!router) return
      const href = focus
        ? libraryHref(focus.libraryId)
        : PATHS.HOME + '?workspace=' + libraryView.id
      const latest = store.beginVisit()
      await transitionTab(store, 'new', () => {
        if (!latest()) return
        return router.navigate(href, {
          state: {
            ...workspaceTabHistory('home:' + crypto.randomUUID()),
            ...(focus && { focusProjectId: focus.projectId }),
          },
        })
      })
    },
    newTab: async () => {
      const router = getRouter()
      if (!router) return
      const latest = store.beginVisit()
      await transitionTab(store, 'new', () => {
        if (!latest()) return
        return router.navigate(PATHS.HOME + '?workspace=home.dashboard', {
          replace: !store.items.peek().length,
          state: workspaceTabHistory('home:' + crypto.randomUUID()),
        })
      })
    },
    closeTab: (id = store.activeId.peek()) =>
      leaveTabs(store.items.peek().filter((tab) => tab.id === id)),
    closeAll: () => leaveTabs(store.items.peek()),
  }
}
