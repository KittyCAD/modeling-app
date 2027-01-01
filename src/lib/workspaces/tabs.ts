import { projectOrigin } from '@src/lib/projectSession/next/types'
import { globalScope } from '@src/lib/workspaces/registry/globalScope'
import { projectScope } from '@src/lib/projectSession/registry/projectScope'
import { toProjectRelativePath } from '@src/lib/paths'
import type {
  GlobalResource,
  OpenWorkspaceFile,
} from '@src/lib/workspaces/registry/contract'
import {
  supportsScope,
  type WorkspaceCandidate,
} from '@src/lib/workspaces/matching'
import { recentChats } from '@src/lib/workspaces/presets'
import type { Entry } from '@src/lib/navigation/entry'
import type { WorkspaceManagement } from '@src/lib/workspaces/library'
import type { HomeProjectEntry } from '@src/registry/contracts/homeProjects'
import {
  collapseOthers,
  leaves,
  type Layout,
  type Arrangement,
  type Workspace,
} from '@src/lib/workspaces/layout'
import {
  batch,
  effect,
  type ReadonlySignal,
  type Signal,
  signal,
} from '@preact/signals-core'
import type {
  EditorAreaGroup,
  EditorsService,
} from '@src/lib/editors/registry/contract'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { PATHS } from '@src/lib/navigation/paths'
import type { ProjectRef, ProjectBinding } from '@src/lib/workspaces/scope'

export type WorkspaceTab =
  | {
      readonly id: string
      readonly href: string
      readonly scope: typeof globalScope.id
      readonly resource?: GlobalResource
      readonly designDraft?: boolean
      readonly label: string
      readonly query: Signal<string>
      readonly preferred?: never
    }
  | {
      readonly id: string
      readonly href: string
      readonly scope: typeof projectScope.id
      readonly opening: OpenProjectSession
      readonly file?: string
      readonly preferred?: string
    }

export function workspaceIdFromSearch(search: URLSearchParams) {
  return search.get('workspace')
}

/** The URL records the visible Workspace, which can differ from the preferred one. */
export function workspaceIdForTab(tab: WorkspaceTab) {
  return workspaceIdFromSearch(
    new URL(tab.href, 'https://app.zoo.dev').searchParams
  )
}

export function isHomePreview(tab: WorkspaceTab) {
  return tab.scope !== 'global' && workspaceIdForTab(tab) === 'home.preview'
}

export function isDesignDraft(tab: WorkspaceTab) {
  return tab.scope === 'global' && tab.designDraft === true
}

function homeTab(
  id: string,
  href: string,
  label = 'Home'
): Extract<WorkspaceTab, { scope: 'global' }> {
  return { id, href, label, scope: globalScope.id, query: signal('') }
}

export type RecentProject = Pick<
  HomeProjectEntry,
  'localProjectPath' | 'remoteProjectId'
>

export function recentProjectRef(entry: RecentProject): ProjectRef | undefined {
  if (entry.localProjectPath)
    return { kind: 'local', path: entry.localProjectPath }
  if (entry.remoteProjectId) return { kind: 'cloud', id: entry.remoteProjectId }
}

export function recentProjectHref(
  entry: RecentProject,
  requestedWorkspace?: string,
  projectOnly = false
) {
  const project = recentProjectRef(entry)
  return (
    project &&
    projectWorkspaceHref(
      { scope: 'project', project, projectOnly },
      requestedWorkspace
    )
  )
}
export function projectWorkspaceHref(
  binding: ProjectBinding,
  requestedWorkspace?: string
) {
  const { project, file } = binding
  const base =
    project.kind === 'cloud'
      ? `${PATHS.PROJECT}/${encodeURIComponent(project.id)}`
      : `${PATHS.LOCAL}/${encodeURIComponent(project.path)}`
  const search = new URLSearchParams()
  if (project.versionId) search.set('version', project.versionId)
  if (file) {
    search.set('file', file)
  }
  if (requestedWorkspace) search.set('workspace', requestedWorkspace)
  if (binding.projectOnly) search.set('scope', 'project')
  return search.size ? `${base}?${search}` : base
}

// A project Tab can visit several files. Browser history keeps the tab ID while
// the shareable URL continues to describe only the current destination.
export function workspaceTabHistory(tabId: string) {
  return { workspaceTabId: tabId }
}

/** The local visit names the visible Workspace. Only this window remembers
 * a different preference while a file cannot use it. */
export function workspaceHistory(
  id: string,
  workspace: string | null,
  preferred?: string
) {
  return {
    ...workspaceTabHistory(id),
    automaticWorkspace: preferred === workspace ? undefined : workspace,
    preferredWorkspace: preferred,
  }
}

export function historyForTab(tab: WorkspaceTab) {
  const workspace = workspaceIdForTab(tab)
  const history = workspaceHistory(tab.id, workspace, tab.preferred)
  if (tab.scope === 'project' && tab.file)
    return { ...history, resumeTabFile: true }
  return isDesignDraft(tab) ? { ...history, designDraft: true } : history
}
export const newWorkspaceTabHistory = { newWorkspaceTab: true } as const

export function newProjectTabId(key: string = crypto.randomUUID()) {
  return 'project-tab:' + key
}

export function workspaceTabId(state: unknown, locationKey: string) {
  if (
    state &&
    typeof state === 'object' &&
    'workspaceTabId' in state &&
    typeof state.workspaceTabId === 'string'
  ) {
    return state.workspaceTabId
  }
  if (
    state &&
    typeof state === 'object' &&
    'newWorkspaceTab' in state &&
    (state.newWorkspaceTab === true || state.newWorkspaceTab === 'independent')
  ) {
    if (state.newWorkspaceTab === 'independent')
      return `independent-tab:${locationKey}`
    return newProjectTabId(locationKey)
  }
}

// Independent project tabs keep their identity through navigation and history replay.
export function isIndependentProjectTab(id: string) {
  return id.startsWith('independent-tab:')
}

export function isReusableProjectTab(
  tab: WorkspaceTab,
  opening?: OpenProjectSession
) {
  return (
    tab.scope !== 'global' &&
    (!opening || tab.opening === opening) &&
    !isHomePreview(tab) &&
    !isIndependentProjectTab(tab.id)
  )
}

export function findOpenProjectTab(
  items: readonly WorkspaceTab[],
  entry: RecentProject,
  workspace?: string
) {
  const destination = recentProjectRef(entry)
  if (!destination) return
  return items.find((tab) => {
    if (tab.scope === 'global' || !isReusableProjectTab(tab)) return false
    if (workspace && workspaceIdForTab(tab) !== workspace) return false
    const project = tab.opening.project.value
    if (project.version) return false
    const origin = projectOrigin(project)
    return destination.kind === 'local'
      ? origin.type === 'local' && origin.path === destination.path
      : origin.type === 'cloud' && origin.projectId === destination.id
  })
}

/** One connected route supplies the picker and Settings with the same live Tab. */
export type ActiveWorkspace = WorkspaceManagement & {
  entryKey?: string
  tabId: string
  /** A route can distinguish arrangements that share a picker ID. */
  returnTo?: {
    available: () => boolean
    select: () => void | Promise<void>
  }
  projectHref?: (workspace?: string) => string
  openFile?: OpenWorkspaceFile
  workspace: Workspace
  arrangement: Arrangement
  /** Area types compatible with this tab's current editor. */
  fileAreas?: readonly { id: string }[]
}
export type WorkspaceSelection = ReadonlySignal<ActiveWorkspace | undefined>

export function selectedTab(tabs: ReturnType<typeof createWorkspaceTabs>) {
  return tabs.items.value.find((item) => item.id === tabs.activeId.value)
}

export function selectedResource(tabs: ReturnType<typeof createWorkspaceTabs>) {
  const tab = selectedTab(tabs)
  return tab?.scope === 'global' ? tab.resource : undefined
}

export function selectedProject(tabs: ReturnType<typeof createWorkspaceTabs>) {
  const tab = selectedTab(tabs)
  return tab && tab.scope !== 'global' ? tab.opening.project.value : undefined
}

type ProjectMenuPosition = { tabId: string; left: number; top: number }

export function createWorkspaceTabs(
  location?: () => Entry | undefined,
  definitions?: () => readonly WorkspaceCandidate[],
  hasPendingWork?: (opening: OpenProjectSession, lastTab: boolean) => boolean
) {
  const initialHome = homeTab('home', PATHS.HOME)
  const items = signal<readonly WorkspaceTab[]>([initialHome])
  const activeId = signal<string>()
  const visit = signal<symbol>()
  const projectMenu = signal<ProjectMenuPosition>()
  // Resolving a route can create an Arrangement. Publish it before any Facet
  // reads the selection, since combining contributions must be side-effect free.
  const selection = signal<ActiveWorkspace>()
  let stopSelection: (() => void) | undefined
  function disconnectSelection() {
    stopSelection?.()
    stopSelection = undefined
    selection.value = undefined
  }
  // Bare Home and library links have no Tab ID. Remember which Home owned
  // each history entry so Back can distinguish identical /home destinations.
  const homeEntries = new Map<string, string>()
  let lastHomeEntry: string | undefined
  // Back and Forward can replay history state; only a pending request reveals a pane.
  let pendingReveal:
    | {
        href: string
        areaId: string
        requestId: string
        keepVisibleIn?: string
        alsoReveal?: string
      }
    | undefined
  const layouts = new Map<string, Map<string, Arrangement>>()
  const presentations = new Map<string, Map<symbol, EditorAreaGroup>>()
  const owners = new Map<EditorAreaGroup, EditorsService>()
  let scenes: AbortController | undefined

  const stopFollowing = new Map<string, () => void>()
  const releases = new Map<string, () => void>()
  const visits = new Map<string, number>()
  let visitCount = 0
  // Check at replacement time. A reply needs its sending tab, while
  // editors waiting for autosave only need the opening to stay alive.
  function canReplacePreview(tab: WorkspaceTab) {
    if (tab.scope === 'global' || !isHomePreview(tab)) return false
    const shared = items
      .peek()
      .some(
        (other) =>
          other.id !== tab.id &&
          other.scope !== 'global' &&
          other.opening === tab.opening
      )
    return !hasPendingWork?.(tab.opening, !shared)
  }
  function activate(tab: WorkspaceTab) {
    if (projectMenu.peek()?.tabId !== tab.id) projectMenu.value = undefined
    const previous = items.peek()
    visits.set(tab.id, ++visitCount)
    batch(() => {
      items.value = previous.some(({ id }) => id === tab.id)
        ? previous.map((item) => (item.id === tab.id ? tab : item))
        : [...previous, tab]
      activeId.value = tab.id
    })
  }

  function close(id: string, replacing = false) {
    if (projectMenu.peek()?.tabId === id) projectMenu.value = undefined
    if (replacing) {
      layouts.get(id)?.delete('home.starting')
      for (const layout of layouts.get(id)?.values() ?? [])
        layout.fileLocks.retain([])
    }
    if (!replacing) {
      batch(() => {
        items.value = items.peek().filter((tab) => tab.id !== id)
        if (activeId.peek() === id) activeId.value = undefined
      })
      for (const [key, owner] of homeEntries)
        if (owner === id) homeEntries.delete(key)
      layouts.delete(id)
    }
    stopFollowing.get(id)?.()
    stopFollowing.delete(id)
    const release = releases.get(id)
    const views = presentations.get(id)
    presentations.delete(id)
    for (const view of views?.values() ?? []) {
      const editors = owners.get(view)
      owners.delete(view)
      // Closing the last presentation also closes its buffer. Keep that buffer
      // until the opening retires so a later Tab can recover unsaved work.
      if (
        editors?.areaGroups
          .peek()
          .some((other) => other !== view && other.editor === view.editor)
      )
        editors.closeAreaGroup(view.id)
    }
    visits.delete(id)
    releases.delete(id)
    release?.()
    if (!releases.size) {
      scenes?.abort()
      scenes = undefined
    }
  }

  return {
    items,
    // Reserve visits in click order. A view transition can delay a tab
    // callback until after a newer saved chat or file has been selected.
    beginVisit() {
      const id = Symbol()
      visit.value = id
      return () => visit.value === id
    },
    projectMenu,
    setProjectMenu(request?: ProjectMenuPosition) {
      projectMenu.value = request
    },
    reorder(id: string, index: number) {
      const next = items.peek().slice()
      const from = next.findIndex((tab) => tab.id === id)
      if (from < 0 || from === index || index < 0 || index >= next.length)
        return
      next.splice(index, 0, ...next.splice(from, 1))
      items.value = next
    },
    activeId,
    lastVisit: (id: string) => visits.get(id) ?? 0,
    // Multi-scope layouts keep their identity. Presets can supply a project layout.
    get projectDestination() {
      const active = selection.value?.workspace
      if (!active) return
      if (active.id === 'home.preview') return
      // Design chooses its layout after the project's entrypoint is known.
      if (active.globalId === 'design') return 'design'
      if (active.globalId) {
        // The first project layout in a family handles a project without a
        // selected file. A file-specific layout can take over after selection.
        const family = definitions?.().find(
          ({ workspace }) =>
            workspace.globalId === active.globalId &&
            workspace.defaultScope === 'project' &&
            !workspace.fileRules?.length
        )
        if (family) return family.workspace.id
      }
      if (supportsScope(active, 'project') && !active.fileRules?.length)
        return active.id
    },
    get selection(): WorkspaceSelection {
      return selection
    },
    focusConversation(source?: Layout) {
      const active = selection.peek()
      if (!active) return
      // A Home send can switch tabs. Carry an open Chats panel into the
      // preview without overriding a manual fold in the destination.
      const keepChatsOpen =
        source &&
        leaves(source).some(
          (item) => item.areaId === recentChats.areaId && !item.collapsed
        )
      collapseOthers(
        active.arrangement,
        (item) =>
          item.areaId === 'ttc' ||
          item.areaId === 'kcl.modeling' ||
          item.areaId === recentChats.areaId,
        keepChatsOpen ? recentChats.areaId : undefined
      )
    },
    requestArea(
      href: string,
      areaId: string,
      options?: { keepVisibleIn: string; alsoReveal?: string }
    ) {
      pendingReveal = {
        href,
        areaId,
        requestId: crypto.randomUUID(),
        ...options,
      }
      return pendingReveal
    },
    // Only the destination host can claim a request. A history entry on its
    // own cannot reopen an Area after the user has collapsed it.
    areaRequest(arrangement: Arrangement) {
      const route = location?.()
      const active = selection.value
      if (
        !route ||
        !pendingReveal ||
        active?.arrangement !== arrangement ||
        (homeEntries.get(route.key) ??
          workspaceTabId(route.state, route.key)) !== active.tabId ||
        route.state?.revealArea?.requestId !== pendingReveal.requestId
      )
        return
      if (pendingReveal.keepVisibleIn) {
        // Project entrypoint resolution can add the file to the original URL.
        if (
          (active.workspace.id !== pendingReveal.keepVisibleIn &&
            active.workspace.globalId !== pendingReveal.keepVisibleIn) ||
          route.pathname !== pendingReveal.href.split('?')[0]
        )
          return
      } else if (route.pathname + route.search !== pendingReveal.href) return
      const request = pendingReveal
      return {
        areaId: request.areaId,
        alsoReveal: request.alsoReveal,
        keepVisible: !!request.keepVisibleIn,
        consume() {
          if (
            pendingReveal !== request ||
            selection.peek()?.arrangement !== arrangement ||
            location?.() !== route
          )
            return false
          pendingReveal = undefined
          return true
        },
      }
    },
    connectSelection(read: () => ActiveWorkspace | undefined) {
      stopSelection?.()
      const stop = effect(() => {
        const current = read()
        selection.value =
          current?.tabId === activeId.value ? current : undefined
      })
      stopSelection = stop
      return () => {
        if (stopSelection === stop) disconnectSelection()
      }
    },
    get sceneLifetime() {
      scenes ??= new AbortController()
      return scenes.signal
    },
    presentation(tab: string, editorId: symbol) {
      return presentations.get(tab)?.get(editorId)
    },
    bindPresentation(
      tab: string,
      view: EditorAreaGroup,
      editors: EditorsService
    ) {
      let owned = presentations.get(tab)
      if (!owned) {
        owned = new Map()
        presentations.set(tab, owned)
      }
      const existing = owned.get(view.editor.id)
      if (existing) return
      const shared = [...presentations.values()].some(
        (other) => other.get(view.editor.id) === view
      )
      const instance = shared ? editors.createAreaGroup(view.editor) : view
      if (instance instanceof Error) return instance
      owners.set(instance, editors)
      owned.set(view.editor.id, instance)
    },
    hasFileLocks(tab: string, id: string, opening: OpenProjectSession) {
      return Array.from(layouts.get(tab)?.values() ?? []).some(
        (layout) =>
          layout.definition.id === id && layout.fileLocks.hasLocks(opening)
      )
    },
    retainedDefinition(
      tab: string | undefined,
      id: string | undefined,
      file?: string
    ) {
      if (!tab || !id?.startsWith('user.')) return
      const owner = items.peek().find((item) => item.id === tab)
      if (!owner || (owner.scope !== 'global' && owner.file !== file)) return
      return layouts.get(tab)?.get(id)?.definition
    },
    arrangement(tab: string, workspace: string, create: () => Arrangement) {
      let saved = layouts.get(tab)
      if (!saved) {
        saved = new Map()
        layouts.set(tab, saved)
      }
      let current = saved.get(workspace)
      if (!current) {
        current = create()
        saved.set(workspace, current)
      }
      return current
    },
    visitEmpty() {
      lastHomeEntry = undefined
      if (!activeId.peek() && items.peek()[0] === initialHome)
        close(initialHome.id)
      activeId.value = undefined
    },
    visitHome(
      href: string,
      requestedId?: string,
      locationKey?: string,
      label = 'Home',
      designDraft = false,
      resource?: GlobalResource
    ) {
      // Closing can clear the selection before the next route mounts. Ignore
      // the outgoing entry until navigation advances, including between two
      // Home tabs with the same URL but different history keys.
      if (locationKey && locationKey === lastHomeEntry && !activeId.peek())
        return
      lastHomeEntry = locationKey
      const current = items.peek()
      const entry = locationKey ? homeEntries.get(locationKey) : undefined
      const requested =
        requestedId === 'home' || requestedId?.startsWith('home:')
          ? requestedId
          : undefined
      // A Back entry or a second click may still request a different id for
      // the single unassigned prompt. Keep its Design tab if it is open.
      const draft = designDraft ? current.find(isDesignDraft) : undefined
      const candidate =
        draft?.id ??
        entry ??
        requested ??
        current.find(
          (tab) => tab.id === activeId.peek() && tab.scope === 'global'
        )?.id ??
        current.find((tab) => tab.scope === 'global')?.id ??
        'home'
      const previous = current.find((tab) => tab.id === candidate)
      const replace = previous && canReplacePreview(previous)
      if (previous && replace) close(previous.id, true)
      // Back may point at a Home now occupied by a project. Keep its claim
      // and leave any other Home tabs at their own library destinations.
      const id =
        previous && previous.scope !== 'global' && !replace
          ? 'home:' + crypto.randomUUID()
          : candidate
      if (locationKey && id !== requested) homeEntries.set(locationKey, id)
      // A pending close tracks the outgoing tab by reference. A repeated
      // route notification must not look like a different destination.
      if (
        previous?.scope === 'global' &&
        previous.href === href &&
        previous.label === label &&
        previous.resource?.kind === resource?.kind &&
        previous.resource?.id === resource?.id &&
        isDesignDraft(previous) === designDraft &&
        activeId.peek() === id
      )
        return
      const destination =
        previous?.scope === 'global'
          ? { ...previous, href, label, designDraft, resource }
          : { ...homeTab(id, href, label), designDraft, resource }
      // A reload can land on a second Home's history entry. Adopt its ID
      // before publishing the initial strip.
      if (!activeId.peek() && items.peek()[0] === initialHome)
        items.value = [destination]
      activate(destination)
    },
    visitProject(
      binding: ProjectBinding,
      opening: OpenProjectSession,
      retain: (session: OpenProjectSession) => (() => void) | Error,
      requestedWorkspace?: string,
      previousTabId?: string,
      publish = projectWorkspaceHref,
      preferred?: string,
      {
        replaceProject,
        source,
      }: {
        replaceProject?: boolean
        source?: ReadonlySignal<string | undefined>
      } = {}
    ) {
      lastHomeEntry = undefined
      const href = publish(binding, requestedWorkspace)
      const preview = requestedWorkspace === 'home.preview'
      const previousTab = items
        .peek()
        .find(
          (tab) => tab.id === (previousTabId ?? (preview ? 'home' : undefined))
        )
      const { file } = binding
      // A file selection changes the destination of the project Tab. Only
      // an explicit file-menu request can create a second presentation.
      const sameOpening = (tab: WorkspaceTab) =>
        tab.scope !== 'global' && tab.opening === opening && !isHomePreview(tab)
      const requested =
        previousTab && sameOpening(previousTab) ? previousTab : undefined
      const projectTab =
        replaceProject ||
        preview ||
        (previousTabId && isIndependentProjectTab(previousTabId))
          ? undefined
          : (requested ??
            items
              .peek()
              .find(
                (tab) => sameOpening(tab) && !isIndependentProjectTab(tab.id)
              ))
      const reuse =
        previousTab &&
        (replaceProject ||
          previousTab.scope === 'global' ||
          previousTab.opening === opening ||
          (preview && canReplacePreview(previousTab)))
      const id =
        projectTab?.id ??
        (reuse
          ? previousTab.id
          : previousTabId && !previousTab
            ? previousTabId
            : (preview ? 'home:' : 'tab:') + crypto.randomUUID())
      const existing = items.peek().find((tab) => tab.id === id)
      if (
        existing &&
        existing.scope !== 'global' &&
        existing.opening !== opening
      )
        close(id, preview || replaceProject)
      if (!releases.has(id)) {
        const release = projectScope.retainTab(opening, retain, () => close(id))
        if (release instanceof Error) return
        releases.set(id, release)
      }
      // The route follows renames for the displayed file. Keep inactive tabs'
      // return links bound to their editors too, including folder renames.
      stopFollowing.get(id)?.()
      stopFollowing.delete(id)
      if (source && binding.file !== undefined) {
        let prior = source.peek()
        stopFollowing.set(
          id,
          effect(() => {
            const path = source.value
            if (!path || prior === path) return
            prior = path
            if (activeId.peek() === id || opening.signal.aborted) return
            const file = toProjectRelativePath(
              opening.project.peek().contents.path,
              path
            )
            const href = publish({ ...binding, file }, requestedWorkspace)
            items.value = items
              .peek()
              .map((tab) =>
                tab.id === id &&
                tab.scope !== 'global' &&
                tab.opening === opening
                  ? { ...tab, file, href }
                  : tab
              )
          })
        )
      }
      // Router updates can repeat a destination while a dialog opens or a link is normalized.
      if (
        existing &&
        existing.scope !== 'global' &&
        existing.opening === opening &&
        existing.href === href &&
        existing.preferred === preferred &&
        existing.file === file &&
        activeId.peek() === id
      )
        return
      activate({
        id,
        href,
        opening,
        scope: binding.scope,
        file,
        preferred,
      })
    },
    close,
    dispose: () => {
      pendingReveal = undefined
      disconnectSelection()
      for (const { id } of items.peek()) close(id)
    },
  }
}
