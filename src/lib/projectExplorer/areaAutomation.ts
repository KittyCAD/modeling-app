import type { AreaAutomation } from '@src/lib/workspaces/areaAutomation'

const trees = new Map<HTMLElement, (path: string) => undefined | Error>()
export function attachFileTree(
  tree: HTMLElement,
  reveal: (path: string) => undefined | Error
) {
  trees.set(tree, reveal)
  return () => {
    trees.delete(tree)
  }
}
function visibleTree() {
  for (const [element, reveal] of trees)
    if (element.isConnected && element.closest('[data-workspace-placement]'))
      return { element, reveal }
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
      run(_group, value) {
        const tree = visibleTree()
        if (!tree) return new Error('The file tree is not ready.')
        return tree.reveal(value)
      },
    },
  ],
}
