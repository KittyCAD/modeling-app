import { contribute, factory } from '../core/architecture.ts'
import { buttonVariants } from '../ui/button.ts'
import { workspace } from './contract.ts'
import type { HeaderItem } from './contract.ts'

export const workspaceHeader = contribute(workspace.header, {
  id: 'workspace',
  label: 'Plankton',
  appearance: 'brand',
  side: 'start',
  order: 0,
})

export function createLeaveControl(leave: () => void) {
  return factory({
    create: () => ({
      exports: undefined,
      items: [
        contribute(workspace.commands, { id: 'workspace.leave', title: 'Leave Workspace', run: leave }),
        contribute(workspace.header, {
          id: 'leave-workspace',
          label: 'Leave Workspace',
          buttonVariant: 'ghost',
          action: leave,
          order: 110,
        }),
      ],
    }),
  })
}

export function renderHeaderItem(
  item: HeaderItem,
  run: (action: NonNullable<HeaderItem['action']>) => void,
) {
  if (item.element) {
    item.element.dataset.item = item.id
    return item.element
  }
  const action = item.action
  const node = document.createElement(action ? 'button' : 'span')
  node.className = 'item'
  if (item.appearance) node.classList.add(item.appearance)
  node.dataset.item = item.id
  node.textContent = item.label
  if (node instanceof HTMLButtonElement && action) {
    node.className = buttonVariants({ variant: item.buttonVariant, class: 'item' })
    node.type = 'button'
    node.disabled = item.disabled ?? false
    node.addEventListener('click', () => run(action))
  }
  return node
}
