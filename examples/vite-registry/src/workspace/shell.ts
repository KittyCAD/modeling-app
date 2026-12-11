import type { createRegistry } from '../core/registry.ts'
import { workspace } from './contract.ts'
import type { WorkspaceLayout } from './contract.ts'
import { renderHeaderItem } from './header.ts'
import type { ToolbarAction } from './header.ts'
import { renderStatusItem } from './status-bar.ts'
import './style.css'

export function mountWorkspace(
  { header, status, notice }: WorkspaceLayout,
  registry: ReturnType<typeof createRegistry>,
  actions: ReadonlyMap<string, ToolbarAction>,
) {
  const pending = new Set<string>()
  let mounted = true

  function render(focus = header.querySelector<HTMLElement>('[data-item]:focus')?.dataset.item) {
    const nodes = registry.read(workspace.header).map((item) => renderHeaderItem(
      item,
      item.action ? actions.get(item.action) : undefined,
      pending.has(item.id),
      (action) => run(item.id, action),
    ))
    header.replaceChildren(...nodes)
    status.replaceChildren(...registry.read(workspace.status).map(renderStatusItem))
    nodes.find((node) => node.dataset.item === focus)?.focus()
  }

  async function run(id: string, action: ToolbarAction) {
    notice.hidden = true
    pending.add(id)
    render()
    try {
      await action.run()
    } catch (error) {
      if (mounted) {
        notice.textContent = error instanceof Error ? error.message : String(error)
        notice.hidden = false
      }
    } finally {
      pending.delete(id)
      if (mounted) render(id)
    }
  }

  const stopObserving = registry.observe(render)
  render()
  return () => {
    mounted = false
    stopObserving()
  }
}
