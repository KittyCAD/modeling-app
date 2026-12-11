import { contribute } from '../core/architecture.ts'
import { workspace } from './contract.ts'
import type { HeaderItem } from './contract.ts'

export interface ToolbarAction {
  readonly label?: string
  readonly run: () => Promise<void> | void
}

export const workspaceHeader = contribute(workspace.header, {
  id: 'workspace',
  label: 'Plankton',
  appearance: 'brand',
  order: 0,
})

export const leaveAction = 'leave-workspace'

export const workspaceLeave = contribute(workspace.header, {
  id: 'leave-workspace',
  label: 'Leave Workspace',
  action: leaveAction,
  order: 110,
})

export function renderHeaderItem(
  item: HeaderItem,
  action: ToolbarAction | undefined,
  pending: boolean,
  run: (action: ToolbarAction) => void,
) {
  const node = document.createElement(action ? 'button' : 'span')
  node.className = 'item'
  if (item.appearance) node.classList.add(item.appearance)
  node.dataset.item = item.id
  node.textContent = pending ? 'Loading…' : action?.label ?? item.label
  if (node instanceof HTMLButtonElement && action) {
    node.type = 'button'
    node.disabled = pending
    node.addEventListener('click', () => run(action))
  }
  return node
}
