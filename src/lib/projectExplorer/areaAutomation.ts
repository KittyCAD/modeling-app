import { signal } from '@preact/signals-core'
import type { AreaAutomation } from '@src/lib/workspaces/areaAutomation'

// Layout selection can finish before the lazy Project Files pane mounts.
// Publish registrations so pending reveal actions wake up on attachment.
const trees = signal(
  new Map<HTMLElement, (path: string) => undefined | Error>()
)
export function attachFileTree(
  tree: HTMLElement,
  reveal: (path: string) => undefined | Error
) {
  trees.value = new Map(trees.peek()).set(tree, reveal)
  return () => {
    const remaining = new Map(trees.peek())
    remaining.delete(tree)
    trees.value = remaining
  }
}
export function visibleTree(placement?: string) {
  for (const [element, reveal] of trees.value) {
    if (!element.isConnected) continue
    const slot = element.closest('[data-workspace-placement]')
    if (
      slot &&
      (placement === undefined ||
        slot.getAttribute('data-workspace-placement') === placement)
    )
      return { element, reveal }
  }
}

export const fileTreeAutomation: AreaAutomation = {
  placement: 'left',
  state() {
    const tree = visibleTree()
    if (tree)
      return {
        expandedFolders: tree.element.querySelectorAll(
          '[role=treeitem][aria-expanded=true]'
        ).length,
      }
  },
  actions: [
    {
      id: 'reveal',
      label: 'Revealed a file in Project Files',
      description:
        'Reveal and select an existing project-relative file path in Project Files, without opening it.',
      ready: () => !!visibleTree(),
      run(_group, value) {
        const tree = visibleTree()
        if (!tree) return new Error('The file tree is not ready.')
        return tree.reveal(value)
      },
    },
  ],
}
