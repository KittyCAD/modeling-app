import type { ReadonlySignal } from '@preact/signals-core'
import { computed, signal } from '@preact/signals-core'
import { clampRatio, clearCloudPins, starterWorkspace, updateNode } from './model.ts'
import type { GlobalWorkspace, LayoutNode, WorkspaceCatalog, WorkspaceInstance } from './model.ts'

import { parsePinReference, serializeLayout } from './pin-reference.ts'

const key = 'plankton.workspaces.global'

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined
}

export function parseLayoutNode(value: unknown, ids = new Set<string>(), depth = 0): LayoutNode {
  const node = record(value)
  if (!node || typeof node.id !== 'string' || !node.id || ids.has(node.id) || depth > 32) {
    throw new Error('Invalid layout node')
  }
  ids.add(node.id)
  if (node.kind === 'area' && typeof node.areaType === 'string') {
    const reference = parsePinReference(node.pin)
    return { kind: 'area', id: node.id, areaType: node.areaType, ...(reference && { pin: { reference } }) }
  }
  if (node.kind === 'split' && (node.orientation === 'horizontal' || node.orientation === 'vertical')
    && typeof node.ratio === 'number' && Number.isFinite(node.ratio)) {
    return {
      kind: 'split', id: node.id, orientation: node.orientation, ratio: clampRatio(node.ratio),
      ...(node.collapsed === 'first' || node.collapsed === 'second' ? { collapsed: node.collapsed } : {}),
      first: parseLayoutNode(node.first, ids, depth + 1), second: parseLayoutNode(node.second, ids, depth + 1),
    }
  }
  if (node.kind === 'tabs' && Array.isArray(node.children) && node.children.length > 0) {
    const children = node.children.map((child) => parseLayoutNode(child, ids, depth + 1))
    return { kind: 'tabs', id: node.id, active: children.find((child) => child.id === node.active)?.id ?? children[0].id, children }
  }
  throw new Error('Invalid layout node')
}

function restore(snapshot: string | null): WorkspaceCatalog | undefined {
  try {
    const saved = record(snapshot === null ? null : JSON.parse(snapshot))
    if (saved?.version !== 1 || !Array.isArray(saved.workspaces) || !saved.workspaces.length) {
      throw new Error('No saved workspaces')
    }
    const ids = new Set<string>()
    const workspaces = saved.workspaces.map((value): GlobalWorkspace => {
      const item = record(value)
      if (item?.scope !== 'global' || typeof item.id !== 'string' || ids.has(item.id)
        || typeof item.name !== 'string' || !item.name.trim()) throw new Error('Invalid workspace')
      ids.add(item.id)
      return { id: item.id, name: item.name, scope: 'global', root: parseLayoutNode(item.root, new Set()) }
    })
    return { workspaces, active: workspaces.find(({ id }) => id === saved.active)?.id ?? workspaces[0].id }
  } catch {
    return undefined
  }
}

export function createWorkspaceCatalog(storage = {
  read() {
    try {
      return localStorage.getItem(key)
    } catch {
      return null
    }
  },
  write(snapshot: string) { localStorage.setItem(key, snapshot) },
}, transient?: ReadonlySignal<WorkspaceInstance | undefined>, builtIn?: GlobalWorkspace,
  openTabs?: {
    instances: ReadonlySignal<readonly WorkspaceInstance[]>
    editLayout(id: string, update: (root: LayoutNode) => LayoutNode | undefined): void
  },
) {
  const restored = restore(storage.read())
  const initial = builtIn
    ? { active: builtIn.id, workspaces: [builtIn, ...(restored?.workspaces ?? []).filter(({ id }) => id !== builtIn.id)] }
    : restored ?? { active: 'default', workspaces: [starterWorkspace('default', 'Default')] }
  const state = signal<WorkspaceCatalog>(initial)
  const global = computed(() => state.value.workspaces.find(({ id }) => id === state.value.active)!)
  const current = computed(() => transient?.value ?? global.value)

  function save(next: WorkspaceCatalog) {
    const workspaces = next.workspaces.filter(({ id }) => id !== builtIn?.id)
    storage.write(JSON.stringify({ version: 1, active: next.active, workspaces }, serializeLayout))
    state.value = next
  }

  function requireName(name: string) {
    const trimmed = name.trim()
    if (!trimmed || trimmed.length > 60) throw new Error('Enter a workspace name of 1–60 characters.')
    return trimmed
  }

  function canEdit(workspace: WorkspaceInstance) {
    if (openTabs?.instances.value.some(({ id }) => id === workspace.id)) return true
    return workspace.scope === 'global' && workspace.id !== builtIn?.id
      && state.value.workspaces.some(({ id }) => id === workspace.id)
  }

  return {
    canEdit,
    state: computed(() => state.value),
    transient: computed(() => transient?.value !== undefined),
    editable: computed(() => canEdit(current.value)),
    clearCloudPins() {
      const existing = state.peek()
      const workspaces = existing.workspaces.map((item) => {
        const root = clearCloudPins(item.root)
        return root === item.root ? item : { ...item, root }
      })
      if (workspaces.some((item, index) => item !== existing.workspaces[index])) state.value = { ...existing, workspaces }
    },
    openDefault() {
      const previous = state.peek()
      if (builtIn && previous.active !== builtIn.id) state.value = { ...previous, active: builtIn.id }
    },
    current,
    global,
    globalContexts: computed(() => [
      ...state.value.workspaces,
      ...(openTabs?.instances.value.filter((workspace): workspace is GlobalWorkspace => workspace.scope === 'global') ?? []),
      ...(transient?.value?.scope === 'global' ? [transient.value] : []),
    ]),
    select(id: string) {
      const existing = state.peek()
      if (existing.active !== id && existing.workspaces.some((item) => item.id === id)) {
        save({ ...existing, active: id })
      }
    },
    create(name: string) {
      const item = starterWorkspace(crypto.randomUUID(), requireName(name))
      save({ active: item.id, workspaces: [...state.peek().workspaces, item] })
    },
    rename(id: string, name: string) {
      if (id === builtIn?.id) return
      const existing = state.peek()
      const nextName = requireName(name)
      save({ ...existing, workspaces: existing.workspaces.map((item) => item.id === id ? { ...item, name: nextName } : item) })
    },
    delete(id: string) {
      const previous = state.peek()
      if (id === builtIn?.id || previous.workspaces.length <= 1) return
      const workspaces = previous.workspaces.filter((item) => item.id !== id)
      save({ workspaces, active: previous.active === id ? workspaces[0].id : previous.active })
    },
    selectBuiltInTab(workspace: string, tabs: string, child: string) {
      const existing = state.peek()
      if (workspace !== builtIn?.id || existing.active !== workspace) return
      state.value = { ...existing, workspaces: existing.workspaces.map((item) => item.id === workspace
        ? { ...item, root: updateNode(item.root, tabs, (node) => node.kind === 'tabs' && node.children.some(({ id }) => id === child)
          ? { ...node, active: child } : node) } : item) }
    },
    edit(workspace: string, update: (root: LayoutNode) => LayoutNode | undefined) {
      const existing = state.peek()
      const item = existing.workspaces.find(({ id }) => id === workspace)
      if (!item) {
        openTabs?.editLayout(workspace, update)
        return
      }
      if (item.id === builtIn?.id) return
      const root = update(item.root)
      if (!root || root === item.root) return
      save({ ...existing, workspaces: existing.workspaces.map((entry) => entry === item ? { ...entry, root } : entry) })
    },
  }
}

export type LayoutCatalog = ReturnType<typeof createWorkspaceCatalog>
