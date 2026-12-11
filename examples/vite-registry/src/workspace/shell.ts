import { effect } from '@preact/signals-core'
import type { createSettings } from '../settings/settings.ts'
import type { createRegistry } from '../core/registry.ts'
import { workspace } from './contract.ts'
import type { HeaderItem, WorkspaceLayout } from './contract.ts'
import { renderHeaderItem } from './header.ts'
import type { WorkspaceLayoutState } from './layout-state.ts'
import { showCanvasGrid } from './settings.ts'
import { renderStatusItem } from './status-bar.ts'
import './style.css'

export function mountWorkspace(
  { root, header, status, notice }: WorkspaceLayout,
  registry: ReturnType<typeof createRegistry>,
  layoutState: WorkspaceLayoutState,
  settings: ReturnType<typeof createSettings>,
) {
  let mounted = true
  const headerItems = registry.observe(workspace.header)
  const statusItems = registry.observe(workspace.status)

  const start = document.createElement('div')
  start.className = 'header-start'
  const end = document.createElement('div')
  end.className = 'header-end'
  header.append(start, end)
  const stopHeader = effect(() => {
    const focused = header.querySelector<HTMLElement>('[data-item]:focus')?.dataset.item
    const items = headerItems.value.filter((item) => !item.hidden)
    const nodes = items.map((item) => renderHeaderItem(item, (action) => run(item.id, action)))
    const active = document.activeElement
    start.replaceChildren(...nodes.filter((_, index) => items[index].side === 'start'))
    end.replaceChildren(...nodes.filter((_, index) => items[index].side !== 'start'))
    if (active instanceof HTMLElement && header.contains(active)) active.focus()
    else nodes.find((node) => node.dataset.item === focused)?.focus()
  })
  const stopStatus = effect(() => {
    status.replaceChildren(...statusItems.value.filter((item) => !item.hidden).map(renderStatusItem))
  })

  const stopLayout = effect(() => {
    status.hidden = !layoutState.value.value.statusBarVisible
  })
  const grid = settings.observe(showCanvasGrid)
  const stopGrid = effect(() => { root.classList.toggle('no-canvas-grid', !grid.value) })

  async function run(id: string, action: NonNullable<HeaderItem['action']>) {
    notice.hidden = true
    try {
      await action()
    } catch (error) {
      if (mounted) {
        notice.textContent = error instanceof Error ? error.message : String(error)
        notice.hidden = false
      }
    } finally {
      if (mounted && document.activeElement === document.body) {
        Array.from(header.querySelectorAll('button')).find((node) => node.dataset.item === id)?.focus()
      }
    }
  }

  return () => {
    mounted = false
    stopHeader()
    stopStatus()
    stopLayout()
    stopGrid()
  }
}
