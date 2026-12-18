import { createWorkspaceLibrary } from '@src/lib/workspaces/library'
import { createSceneConnectionHandoff } from '@src/lib/kcl/scene/connectionHandoff'
import type { HomeProjectEntry } from '@src/registry/contracts/homeProjects'
import type { createArrangement } from '@src/lib/workspaces/layout'
import type {
  EditorsService,
  EditorAreaGroup,
} from '@src/lib/editors/registry/contract'
import { batch, signal, type Signal } from '@preact/signals-core'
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

export function historyForTab(tab: WorkspaceTab) {
  const workspace = new URLSearchParams(tab.href.split('?')[1]).get('workspace')
  return {
    ...workspaceTabHistory(tab.id),
    automaticWorkspace: tab.preferred ? undefined : workspace,
  }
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

export function createWorkspaceTabs(library = createWorkspaceLibrary()) {
  const initialHome = homeTab('home', PATHS.HOME)
  const items = signal<readonly WorkspaceTab[]>([initialHome])
  const activeId = signal<string>()
  // Bare Home and library links have no Tab ID. Remember which Home owned
  // each history entry so Back can distinguish identical /home destinations.
  const homeEntries = new Map<string, string>()
  const layouts = new Map<
    string,
    Map<string, ReturnType<typeof createArrangement>>
  >()
  const presentations = new Map<string, Map<symbol, EditorAreaGroup>>()
  const owners = new Map<EditorAreaGroup, EditorsService>()
  let scenes: AbortController | undefined
  let policy: ReturnType<typeof createSceneConnectionHandoff> | undefined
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
      layouts.delete(id)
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
      policy = undefined
    }
  }

  return {
    library,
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
    get connectionPolicy() {
      scenes ??= new AbortController()
      return (policy ??= createSceneConnectionHandoff(scenes.signal))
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
      if (owned.has(view.editor.id)) return
      const shared = [...presentations.values()].some(
        (other) => other.get(view.editor.id) === view
      )
      const instance = shared ? editors.createAreaGroup(view.editor) : view
      if (instance instanceof Error) return instance
      owners.set(instance, editors)
      owned.set(view.editor.id, instance)
    },
    retainedDefinition(tab: string | undefined, id: string | undefined) {
      if (
        !tab ||
        !id?.startsWith('user.') ||
        library.definitions.value.some((w) => w.id === id)
      )
        return
      return layouts.get(tab)?.get(id)?.definition
    },
    arrangement(
      tab: string,
      workspace: string,
      create: () => ReturnType<typeof createArrangement>
    ) {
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
      replaceProject = false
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
      activate({ id, href, opening, scope: binding.scope, file, preferred })
    },
    close,
    dispose: () => {
      for (const { id } of items.peek()) close(id)
    },
  }
}
