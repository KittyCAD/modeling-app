import type { Location } from 'react-router-dom'
import type { WorkspaceManagement } from '@src/lib/workspaces/library'
import type { HomeProjectEntry } from '@src/registry/contracts/homeProjects'
import type { Arrangement, Workspace } from '@src/lib/workspaces/layout'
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
import { PATHS } from '@src/lib/routePaths'
import type { TabBinding } from '@src/lib/workspaces/scope'

type ProjectBinding = Exclude<TabBinding, { scope: 'global' }>

export type WorkspaceTab =
  | {
      readonly id: string
      readonly href: string
      readonly scope: 'global'
      readonly label: string
      readonly query: Signal<string>
      readonly preferred?: never
    }
  | {
      readonly id: string
      readonly href: string
      readonly scope: 'project' | 'file'
      readonly opening: OpenProjectSession
      readonly openFile?: (path: string, newTab?: boolean) => void
      readonly file?: string
      readonly preferred?: string
    }

export function isHomePreview(tab: WorkspaceTab) {
  return (
    tab.scope !== 'global' &&
    new URLSearchParams(tab.href.split('?')[1]).get('workspace') ===
      'home.preview'
  )
}

function homeTab(id: string, href: string, label = 'Home'): WorkspaceTab {
  return { id, href, label, scope: 'global', query: signal('') }
}
export function recentProjectHref(
  entry: Pick<HomeProjectEntry, 'localProjectPath' | 'remoteProjectId'>,
  requestedWorkspace?: string
) {
  const project = entry.localProjectPath
    ? { kind: 'local' as const, path: entry.localProjectPath }
    : entry.remoteProjectId
      ? { kind: 'cloud' as const, id: entry.remoteProjectId }
      : undefined
  return (
    project &&
    projectWorkspaceHref({ scope: 'project', project }, requestedWorkspace)
  )
}
export function projectWorkspaceHref(
  binding: ProjectBinding,
  requestedWorkspace?: string
) {
  const project =
    binding.scope === 'project' ? binding.project : binding.file.project
  const file = binding.scope === 'project' ? undefined : binding.file.path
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
  return search.size ? `${base}?${search}` : base
}

// A File tab can visit several files. Browser history keeps the tab ID while
// the shareable URL continues to describe only the current destination.
export function workspaceTabHistory(tabId: string) {
  return { workspaceTabId: tabId }
}

/** A shared URL names the visible Workspace. Only this window remembers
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
  const workspace = new URLSearchParams(tab.href.split('?')[1]).get('workspace')
  return workspaceHistory(tab.id, workspace, tab.preferred)
}
export const newWorkspaceTabHistory = { newWorkspaceTab: true }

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
    state.newWorkspaceTab === true
  ) {
    return `file-tab:${locationKey}`
  }
}

/** One connected route supplies the picker and Settings with the same live Tab. */
export type ActiveWorkspace = WorkspaceManagement & {
  tabId: string
  openFile?: (path: string, newTab?: boolean) => void
  workspace: Workspace
  arrangement: Arrangement
}
export type WorkspaceSelection = ReadonlySignal<ActiveWorkspace | undefined>

// Projects follows the workspace's chosen opening even when the tab stays global.
export function selectedProject(tabs: ReturnType<typeof createWorkspaceTabs>) {
  const bound = tabs.selection?.value?.arrangement.projectSelection.value
  if (bound) return bound.opening.project.value
  const tab = tabs.items.value.find((item) => item.id === tabs.activeId.value)
  return tab && tab.scope !== 'global' ? tab.opening.project.value : undefined
}

export function createWorkspaceTabs(location?: () => Location | undefined) {
  const initialHome = homeTab('home', PATHS.HOME)
  const items = signal<readonly WorkspaceTab[]>([initialHome])
  const activeId = signal<string>()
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
  // Back and Forward can replay history state; only a pending request reveals a pane.
  let pendingReveal:
    | { href: string; areaId: string; requestId: string }
    | undefined
  const layouts = new Map<string, Map<string, Arrangement>>()
  const presentations = new Map<string, Map<symbol, EditorAreaGroup>>()
  const owners = new Map<EditorAreaGroup, EditorsService>()
  const selectedViews = signal(new Map<string, EditorAreaGroup>())
  const identities = new Map<string, symbol>()
  function selectView(id: string, view?: EditorAreaGroup) {
    if (selectedViews.peek().get(id) === view) return
    const next = new Map(selectedViews.peek())
    if (view) next.set(id, view)
    else next.delete(id)
    selectedViews.value = next
  }
  let scenes: AbortController | undefined

  const releases = new Map<string, () => void>()
  function activate(tab: WorkspaceTab) {
    const previous = items.peek()
    batch(() => {
      items.value = previous.some(({ id }) => id === tab.id)
        ? previous.map((item) => (item.id === tab.id ? tab : item))
        : [...previous, tab]
      activeId.value = tab.id
    })
  }

  function close(id: string, replacing = false) {
    if (replacing) layouts.get(id)?.delete('home.starting')
    if (!replacing) {
      batch(() => {
        items.value = items.peek().filter((tab) => tab.id !== id)
        if (activeId.peek() === id) activeId.value = undefined
      })
      for (const [key, owner] of homeEntries)
        if (owner === id) homeEntries.delete(key)
      for (const layout of layouts.get(id)?.values() ?? []) {
        layout.pins.value = new Map()
        layout.projectSelection.value = undefined
      }
      layouts.delete(id)
    }
    selectView(id)
    if (!replacing) {
      const identity = identities.get(id)
      identities.delete(id)
      if (identity) {
        for (const family of layouts.values()) {
          for (const { pins } of family.values()) {
            const current = pins.peek()
            const remaining = new Map(
              [...current].filter(([, pin]) => pin.source !== identity)
            )
            if (remaining.size !== current.size) pins.value = remaining
          }
        }
      }
    }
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
    releases.delete(id)
    release?.()
    if (!releases.size) {
      scenes?.abort()
      scenes = undefined
    }
  }

  return {
    items,
    reorder(id: string, index: number) {
      const next = items.peek().slice()
      const from = next.findIndex((t) => t.id === id)
      if (from < 0 || from === index || index < 0 || index >= next.length)
        return
      next.splice(index, 0, ...next.splice(from, 1))
      items.value = next
    },
    activeId,
    get selection(): WorkspaceSelection {
      return selection
    },
    requestArea(href: string, areaId: string) {
      pendingReveal = { href, areaId, requestId: crypto.randomUUID() }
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
        route.state?.workspaceTabId !== active.tabId ||
        route.state?.revealArea?.requestId !== pendingReveal.requestId ||
        route.pathname + route.search !== pendingReveal.href
      )
        return
      const request = pendingReveal
      return {
        areaId: request.areaId,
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
    // A tab's identity lasts until close, even when history later reuses its URL.
    areaSources() {
      return items.value.flatMap((tab) => {
        if (tab.scope === 'global' || tab.opening.signal.aborted) return []
        const active =
          tab.scope === 'file' ? selectedViews.value.get(tab.id) : undefined
        const title = tab.opening.project.value.metadata.title
        return [
          {
            id: tab.id,
            identity: identities.get(tab.id),
            label: tab.file ? title + ' / ' + tab.file : title,
            opening: tab.opening,
            openFile:
              tab.openFile && ((path: string) => tab.openFile?.(path, true)),
            active,
            editors: active && owners.get(active),
          },
        ]
      })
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
      if (existing) return selectView(tab, existing)
      const shared = [...presentations.values()].some(
        (other) => other.get(view.editor.id) === view
      )
      const instance = shared ? editors.createAreaGroup(view.editor) : view
      if (instance instanceof Error) return instance
      owners.set(instance, editors)
      owned.set(view.editor.id, instance)
      selectView(tab, instance)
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
        // The same placements follow this tab through its global, project and file layouts.
        const family = current.definition.globalId
        if (family) {
          for (const related of saved.values()) {
            if (related.definition.globalId === family) {
              current.pins = related.pins
              break
            }
          }
        }
        saved.set(workspace, current)
      }
      return current
    },
    visitEmpty() {
      if (!activeId.peek() && items.peek()[0] === initialHome)
        close(initialHome.id)
      activeId.value = undefined
    },
    visitHome(
      href: string,
      requestedId?: string,
      locationKey?: string,
      label = 'Home'
    ) {
      const current = items.peek()
      const entry = locationKey ? homeEntries.get(locationKey) : undefined
      const requested =
        requestedId === 'home' || requestedId?.startsWith('home:')
          ? requestedId
          : undefined
      const candidate =
        entry ??
        requested ??
        current.find(
          (tab) => tab.id === activeId.peek() && tab.scope === 'global'
        )?.id ??
        current.find((tab) => tab.scope === 'global')?.id ??
        'home'
      const previous = current.find((tab) => tab.id === candidate)
      if (previous && isHomePreview(previous)) close(previous.id, true)
      // Back may point at a Home now occupied by a project. Keep its claim
      // and leave any other Home tabs at their own library destinations.
      const id =
        previous && previous.scope !== 'global' && !isHomePreview(previous)
          ? 'home:' + crypto.randomUUID()
          : candidate
      if (locationKey && id !== requested) homeEntries.set(locationKey, id)
      const destination =
        previous?.scope === 'global'
          ? { ...previous, href, label }
          : homeTab(id, href, label)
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
      replaceProject = false,
      openFile?: (path: string, newTab?: boolean) => void
    ) {
      const href = publish(binding, requestedWorkspace)
      const preview = requestedWorkspace === 'home.preview'
      const previousTab = items
        .peek()
        .find(
          (tab) => tab.id === (previousTabId ?? (preview ? 'home' : undefined))
        )
      const file = binding.scope === 'file' ? binding.file.path : undefined
      const id =
        previousTab &&
        (replaceProject ||
          previousTab.scope === 'global' ||
          previousTab.opening === opening ||
          (preview && isHomePreview(previousTab)))
          ? previousTab.id
          : preview
            ? previousTabId && !previousTab
              ? previousTabId
              : 'home:' + crypto.randomUUID()
            : previousTabId?.startsWith('file-tab:')
              ? previousTabId
              : (items
                  .peek()
                  .find(
                    (tab) =>
                      tab.scope !== 'global' &&
                      !isHomePreview(tab) &&
                      tab.opening === opening &&
                      tab.file === file
                  )?.id ?? 'tab:' + crypto.randomUUID())
      const existing = items.peek().find((tab) => tab.id === id)
      if (
        existing &&
        existing.scope !== 'global' &&
        existing.opening !== opening
      )
        close(id, preview || replaceProject)
      if (!releases.has(id)) {
        const release = retain(opening)
        if (release instanceof Error) return
        const retire = () => close(id)
        opening.signal.addEventListener('abort', retire, { once: true })
        releases.set(id, () => {
          opening.signal.removeEventListener('abort', retire)
          release()
        })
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
      if (!identities.has(id)) identities.set(id, Symbol(id))
      if (existing?.scope !== 'global' && existing?.file !== file)
        selectView(id)
      activate({
        id,
        href,
        opening,
        scope: binding.scope,
        file,
        preferred,
        openFile,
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
