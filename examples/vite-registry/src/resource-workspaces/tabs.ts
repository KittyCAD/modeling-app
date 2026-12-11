import { effect, untracked } from '@preact/signals-core'
import { contribute, factory } from '../core/architecture.ts'
import { menuButton } from '../layout/menu.ts'
import type { LayoutCatalog } from '../layout/catalog.ts'
import { workspace } from '../workspace/contract.ts'
import type { createResourceNavigation } from './navigation.ts'

export function createWorkspaceTabs(
  navigation: ReturnType<typeof createResourceNavigation>,
  catalog: LayoutCatalog,
  signedIn: () => boolean,
) {
  return factory({
    create() {
      const strip = document.createElement('nav')
      strip.className = 'workspace-tabs'
      strip.setAttribute('aria-label', 'Open workspaces')
      const stop = effect(() => {
        const items = navigation.instances.value
        const current = navigation.current.value
        const { workspaces, active } = catalog.state.value
        const global = workspaces.find((item) => item.id === active)
        const signedInNow = signedIn()
        const globalName = signedInNow ? global?.name ?? 'Homebase' : 'Signed out'
        strip.hidden = !signedInNow && items.length === 0
        const focused = strip.contains(document.activeElement)
          ? (document.activeElement as HTMLElement).dataset.workspaceTarget : undefined
        const globalButton = menuButton(globalName, () => navigation.select())
        globalButton.dataset.workspaceTarget = 'global'
        if (!current) globalButton.setAttribute('aria-current', 'page')
        const groups = items.map((instance) => {
          const group = document.createElement('span')
          group.className = 'workspace-tab'
          const button = menuButton(instance.name, () => navigation.select(instance.id))
          button.title = [instance.typeLabel, instance.resource.path.join('/') || instance.name].join(' · ')
          button.dataset.workspaceTarget = instance.id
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
        strip.replaceChildren(globalButton, ...groups)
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
