import '@awesome.me/webawesome/dist/components/tree/tree.js'
import type { WaSelectionChangeEvent } from '@awesome.me/webawesome/dist/events/selection-change.js'
import type WaTreeItem from '@awesome.me/webawesome/dist/components/tree-item/tree-item.js'
import type { FileOperations, FileResource, FolderResource } from '../file-system/contract.ts'
import { layoutIcon } from '../layout/icons.ts'

export async function createFileTree({
  folder, selected, operations, expanded, open, report, signal, label,
}: {
  folder: FolderResource
  selected?: FileResource
  operations: FileOperations
  expanded: Set<string>
  open(file: FileResource): void
  report(error: unknown): void
  signal: AbortSignal
  label: string
}) {
  const tree = document.createElement('wa-tree')
  tree.selection = 'leaf'
  tree.className = 'file-tree'
  tree.setAttribute('aria-label', label)
  const files = new WeakMap<WaTreeItem, FileResource>()
  const activePath = selected?.path.join('/')
  for (const [slot, name] of [['collapse-icon', 'file'], ['expand-icon', 'folder']] as const) {
    const icon = layoutIcon(name)()
    icon.setAttribute('slot', slot)
    icon.setAttribute('aria-hidden', 'true')
    tree.append(icon)
  }

  async function load(parent: FolderResource, host: HTMLElement) {
    const entries = await operations.list(parent, [], signal)
    signal.throwIfAborted()
    for (const entry of entries) {
      const resource = operations.child(parent, entry)
      const item = document.createElement('wa-tree-item')
      const name = document.createElement('span')
      name.textContent = resource.name
      item.append(name)
      if (resource.kind === 'file') {
        files.set(item, { ...resource, folder })
        item.selected = resource.id === selected?.id
      } else {
        const path = resource.path.join('/')
        item.lazy = true
        let loading: Promise<number> | undefined
        const loadChildren = () => {
          loading ??= load(resource, item)
            .then((count) => {
              if (!count) {
                const empty = document.createElement('wa-tree-item')
                empty.disabled = true
                empty.textContent = 'Empty folder'
                item.append(empty)
              }
              item.lazy = false
              return count
            }).catch((error) => {
              item.loading = false
              item.expanded = false
              if (!signal.aborted) report(error)
              loading = undefined
              return 0
            })
          return loading
        }
        item.addEventListener('wa-lazy-load', (event) => {
          if (event.target === item) void loadChildren()
        })
        item.addEventListener('wa-after-expand', (event) => {
          if (event.target === item) expanded.add(path)
        })
        item.addEventListener('wa-collapse', (event) => {
          if (event.target === item) expanded.delete(path)
        })
        if (expanded.has(path) || activePath?.startsWith(`${path}/`)) {
          void loadChildren().then((count) => { if (count && !signal.aborted) item.expanded = true })
        }
      }
      host.append(item)
    }
    return entries.length
  }

  let ready = false
  tree.addEventListener('wa-selection-change', (event) => {
    if (!ready || signal.aborted) return
    const item = (event as WaSelectionChangeEvent).detail.selection.at(0) as WaTreeItem | undefined
    const target = item && files.get(item)
    if (target && target.id !== selected?.id) open(target)
  })
  const count = await load(folder, tree)
  requestAnimationFrame(() => { ready = !signal.aborted })
  return { tree, count }
}
