import { contribute } from '../core/architecture.ts'
import { workspace } from './contract.ts'
import type { StatusItem } from './contract.ts'

export const workspaceStatus = contribute(workspace.status, {
  id: 'local-workspace',
  label: 'Local workspace',
  order: 0,
})

export function renderStatusItem(item: StatusItem) {
  const node = document.createElement('span')
  if (item.appearance === 'active') node.className = 'ui-badge'
  node.textContent = item.label
  return node
}
