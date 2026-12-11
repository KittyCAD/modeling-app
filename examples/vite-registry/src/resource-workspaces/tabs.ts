import { effect, untracked } from '@preact/signals-core'
import { contribute, factory } from '../core/architecture.ts'
import { menuButton, openAfterContextClick } from '../layout/menu.ts'
import type { FileOperations, FileSystemService } from '../file-system/contract.ts'
import type { GlobalWorkspace, WorkspaceInstance } from '../layout/model.ts'
import { createWorkspaceBindingMenu } from './binding-menu.ts'
import { workspace } from '../workspace/contract.ts'
import type { createResourceNavigation } from './navigation.ts'

export function createWorkspaceTabs(
  navigation: ReturnType<typeof createResourceNavigation>,
  base: () => { workspace: GlobalWorkspace; alwaysVisible: boolean },
  operations: () => FileOperations,
  filesystem: () => FileSystemService,
  report: (error: unknown) => void,
) {
  return factory({
    create() {
      const strip = document.createElement('nav')
      strip.className = 'workspace-tabs'
      strip.setAttribute('aria-label', 'Open workspaces')
      let scopePanel: HTMLElement | undefined

      const pickers = document.createElement('div')
      pickers.hidden = true

      function attachScopeMenu(
        button: HTMLButtonElement, instance: WorkspaceInstance, global: GlobalWorkspace, editable: boolean,
      ) {
        button.addEventListener('contextmenu', (event) => openAfterContextClick(event, button, (point) => {
          scopePanel?.remove()
          const menu = createWorkspaceBindingMenu(instance, global, pickers, operations, filesystem, report,
            editable ? navigation : undefined)
          menu.panel.addEventListener('toggle', () => {
            if (!menu.panel.matches(':popover-open')) menu.panel.remove()
          })
          scopePanel = menu.panel
          button.parentElement?.append(menu.panel)
          menu.open(button, point)
        }))
      }

      const stop = effect(() => {
        const items = navigation.instances.value
        const current = navigation.current.value
        const { workspace: global, alwaysVisible } = base()
        strip.hidden = !alwaysVisible && items.length === 0
        const focused = strip.contains(document.activeElement)
          ? (document.activeElement as HTMLElement).dataset.workspaceTarget : undefined
        const globalButton = menuButton(global.name, () => navigation.select())
        globalButton.dataset.workspaceTarget = 'global'
        attachScopeMenu(globalButton, global, global, false)
        if (!current) globalButton.setAttribute('aria-current', 'page')
        const groups = items.map((instance) => {
          const group = document.createElement('span')
          group.className = 'workspace-tab'
          const button = menuButton(instance.name, () => navigation.select(instance.id))
          if (instance.scope !== 'global') {
            const folder = instance.resource.kind === 'file' ? instance.resource.folder : undefined
            button.title = [instance.typeLabel, folder?.name, instance.resource.path.join('/') || instance.name]
              .filter(Boolean).join(' · ')
          }
          button.dataset.workspaceTarget = instance.id
          attachScopeMenu(button, instance, global, true)
          if (current?.id === instance.id) button.setAttribute('aria-current', 'page')
          const close = menuButton('×', () => {
            navigation.close(instance.id)
            strip.querySelector<HTMLElement>('[aria-current="page"]')?.focus()
            if (strip.hidden) strip.closest('header')?.querySelector<HTMLElement>('.header-end button')?.focus()
          })
          close.classList.add('workspace-tab-close')
          close.setAttribute('aria-label', `Close ${instance.name}`)
          close.dataset.workspaceTarget = `close:${instance.id}`
          group.append(button, close)
          return group
        })
        strip.replaceChildren(globalButton, ...groups, pickers)
        if (focused) untracked(() => {
          Array.from(strip.querySelectorAll('button')).find((button) => button.dataset.workspaceTarget === focused)?.focus()
        })
      })
      return {
        exports: undefined,
        items: [contribute(workspace.header, {
          id: 'open-workspaces', label: 'Open workspaces', element: strip, side: 'start', order: 10,
        })],
        dispose: stop,
      }
    },
  })
}
