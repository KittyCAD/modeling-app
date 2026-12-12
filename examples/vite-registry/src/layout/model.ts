import type { AreaPin } from './pin-reference.ts'
import type { Resource } from '../file-system/contract.ts'

export type Orientation = 'horizontal' | 'vertical'
export type Side = 'first' | 'second'

export interface Area {
  readonly kind: 'area'
  readonly id: string
  readonly areaType: string
  readonly pin?: AreaPin
}

export interface Split {
  readonly kind: 'split'
  readonly id: string
  readonly orientation: Orientation
  readonly ratio: number
  readonly collapsed?: Side
  readonly first: LayoutNode
  readonly second: LayoutNode
}

export interface Tabs {
  readonly kind: 'tabs'
  readonly id: string
  readonly active: string
  readonly children: readonly LayoutNode[]
}

export type LayoutNode = Area | Split | Tabs

export interface GlobalWorkspace {
  readonly id: string
  readonly name: string
  readonly scope: 'global'
  readonly root: LayoutNode
}

export interface ResourceWorkspace {
  readonly id: string
  readonly name: string
  readonly scope: 'folder' | 'file'
  readonly type: string
  readonly typeLabel: string
  readonly resource: Resource
  readonly root: LayoutNode
}

export type WorkspaceInstance = GlobalWorkspace | ResourceWorkspace
export type WorkspaceScope = WorkspaceInstance['scope']

export interface WorkspaceCatalog {
  readonly active: string
  readonly workspaces: readonly GlobalWorkspace[]
}

export function starterWorkspace(id: string, name: string): GlobalWorkspace {
  return {
    id, name, scope: 'global',
    root: {
      kind: 'split', id: 'main', orientation: 'horizontal', ratio: .7,
      first: { kind: 'area', id: 'canvas', areaType: 'canvas' },
      second: {
        kind: 'tabs', id: 'inspector', active: 'info',
        children: [
          { kind: 'area', id: 'info', areaType: 'workspace-info' },
          { kind: 'area', id: 'preview', areaType: 'canvas' },
        ],
      },
    },
  }
}

export function clampRatio(ratio: number) {
  return Math.max(.15, Math.min(.85, ratio))
}

export function updateNode(root: LayoutNode, id: string, update: (node: LayoutNode) => LayoutNode): LayoutNode {
  if (root.id === id) return update(root)
  switch (root.kind) {
    case 'split':
      return { ...root, first: updateNode(root.first, id, update), second: updateNode(root.second, id, update) }
    case 'tabs':
      return { ...root, children: root.children.map((node) => updateNode(node, id, update)) }
    case 'area':
      return root
  }
}

export function splitArea(
  root: LayoutNode, id: string, orientation: Orientation, splitId: string, areaId: string,
) {
  function split(node: LayoutNode): LayoutNode {
    if (node.kind !== 'area') return node
    return {
      kind: 'split', id: splitId, orientation, ratio: .5,
      first: node, second: { ...node, id: areaId },
    }
  }
  // Keep an existing tab's identity when its content becomes a split.
  function replace(node: LayoutNode): LayoutNode {
    if (node.id === id) return split(node)
    if (node.kind === 'split') return { ...node, first: replace(node.first), second: replace(node.second) }
    if (node.kind === 'tabs') {
      const children = node.children.map(replace)
      const activeIndex = node.children.findIndex((child) => child.id === node.active)
      return { ...node, children, active: children[activeIndex].id }
    }
    return node
  }
  return replace(root)
}

export function clearCloudPins(root: LayoutNode): LayoutNode {
  switch (root.kind) {
    case 'area': {
      const binding = root.pin?.binding
      if ((binding?.scope !== 'folder' && binding?.scope !== 'file') || binding.resource.origin !== 'zoo-cloud') return root
      return { ...root, pin: root.pin?.reference ? { reference: root.pin.reference } : undefined }
    }
    case 'split': {
      const first = clearCloudPins(root.first)
      const second = clearCloudPins(root.second)
      return first !== root.first || second !== root.second ? { ...root, first, second } : root
    }
    case 'tabs': {
      const children = root.children.map(clearCloudPins)
      return children.some((child, index) => child !== root.children[index]) ? { ...root, children } : root
    }
  }
}

export function closeArea(root: LayoutNode, id: string): LayoutNode | undefined {
  switch (root.kind) {
    case 'area':
      return root.id === id ? undefined : root
    case 'split': {
      const first = closeArea(root.first, id)
      const second = closeArea(root.second, id)
      if (!first || !second) return first ?? second
      return { ...root, first, second }
    }
    case 'tabs': {
      const children = root.children.map((node) => closeArea(node, id))
      const remaining = children.filter((node) => node !== undefined)
      if (remaining.length <= 1) return remaining[0]
      const activeIndex = root.children.findIndex((node) => node.id === root.active)
      const active = children[activeIndex] ?? children.slice(activeIndex + 1).find(Boolean) ?? remaining.at(-1)
      return { ...root, active: active!.id, children: remaining }
    }
  }
}
