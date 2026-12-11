import { bindArea } from './contract.ts'
import type { AreaBinding, AreaType } from './contract.ts'
import { layoutIcon } from './icons.ts'
import { createPopover, menuButton } from './menu.ts'
import type { Area, GlobalWorkspace, WorkspaceInstance, WorkspaceScope } from './model.ts'

const scopeOrder: readonly WorkspaceScope[] = ['global', 'folder', 'file']

export function availableAreaTypes(
  types: ReadonlyMap<string, AreaType>, workspace: WorkspaceInstance, global: GlobalWorkspace,
) {
  return new Map([...types].flatMap(([id, type]) => {
    const binding = bindArea(workspace, global, type.scope)
    return binding ? [[id, { type, binding }] as const] : []
  }))
}

export function labelArea(button: HTMLButtonElement, type: AreaType | undefined, label: string, dropdown = false) {
  const icon = (type?.icon ?? layoutIcon('area'))()
  icon.classList.add('area-type-icon')
  icon.setAttribute('aria-hidden', 'true')
  button.classList.add('area-type-button')
  button.replaceChildren(icon, document.createTextNode(label))
  if (dropdown) {
    const chevron = layoutIcon('down')()
    chevron.setAttribute('aria-hidden', 'true')
    button.append(chevron)
  }
}

function scopeLabel(binding: AreaBinding) {
  if (binding.scope === 'global') return 'Global'
  if (binding.scope === 'file') return 'File'
  return binding.resource.origin === 'zoo-cloud' ? 'Project' : 'Folder'
}

function scopeName(binding: AreaBinding) {
  return binding.scope === 'global' ? binding.workspace.name : binding.resource.name
}

export function createBindingMenu(label: string, binding?: AreaBinding) {
  const menu = createPopover()
  menu.panel.classList.add('scope-menu')
  menu.panel.tabIndex = -1
  menu.panel.setAttribute('aria-label', label)
  const description = document.createElement('p')
  description.className = 'scope-menu-description'
  description.textContent = binding ? `${scopeLabel(binding)} · ${scopeName(binding)}` : 'Scope unavailable'
  menu.panel.append(description)
  let anchor: HTMLElement | undefined
  return {
    ...menu,
    open(target: HTMLElement, point?: { x: number; y: number }) {
      anchor = target
      menu.open(target, point)
    },
    finish() {
      menu.close()
      anchor?.focus()
    },
  }
}

interface MenuOptions {
  readonly workspace: WorkspaceInstance
  readonly global: GlobalWorkspace
  readonly types: ReadonlyMap<string, AreaType>
  readonly area: Area
  readonly choose?: (area: Area, type: AreaType) => void
}

export function createScopeMenu({ workspace, global, types, area, choose }: MenuOptions) {
  const available = availableAreaTypes(types, workspace, global)
  const menu = createBindingMenu('Area scope', available.get(area.areaType)?.binding)
  if (!choose) return menu
  for (const scope of scopeOrder) {
    const choices = [...available.values()].filter(({ binding }) => binding.scope === scope)
    if (!choices.length) continue
    const group = document.createElement('div')
    group.className = 'scope-menu-group'
    group.setAttribute('role', 'group')
    group.setAttribute('aria-label', scopeLabel(choices[0].binding))
    const heading = document.createElement('small')
    heading.textContent = scopeLabel(choices[0].binding)
    group.append(heading)
    for (const { type } of choices) {
      const button = menuButton(type.label, () => {
        menu.finish()
        choose(area, type)
      })
      labelArea(button, type, type.label)
      button.setAttribute('aria-pressed', String(type.id === area.areaType))
      group.append(button)
    }
    menu.panel.append(group)
  }
  return menu
}
