import { bindArea } from './contract.ts'
import type { AreaBinding, AreaType } from './contract.ts'
import { layoutIcon } from './icons.ts'
import { createPopover, menuButton } from './menu.ts'
import type { Area, GlobalWorkspace, LayoutNode, WorkspaceInstance, WorkspaceScope } from './model.ts'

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

function leafAreas(node: LayoutNode): readonly Area[] {
  switch (node.kind) {
    case 'area': return [node]
    case 'split': return [...leafAreas(node.first), ...leafAreas(node.second)]
    case 'tabs': return node.children.flatMap(leafAreas)
  }
}

interface MenuOptions {
  readonly workspace: WorkspaceInstance
  readonly global: GlobalWorkspace
  readonly types: ReadonlyMap<string, AreaType>
  readonly area?: Area
  readonly choose?: (area: Area, type: AreaType) => void
}

export function createScopeMenu(options: MenuOptions) {
  const { workspace, global, area, choose } = options
  const menu = createPopover()
  menu.panel.classList.add('scope-menu')
  menu.panel.tabIndex = -1
  const available = availableAreaTypes(options.types, workspace, global)
  menu.panel.setAttribute('aria-label', area ? 'Area scope' : 'Workspace scopes')

  function addAreaControls(host: HTMLElement, current: Area) {
    const bound = available.get(current.areaType)
    const description = document.createElement('p')
    description.className = 'scope-menu-description'
    description.textContent = bound
      ? `${scopeLabel(bound.binding)} · ${scopeName(bound.binding)}`
      : 'Scope unavailable'
    host.append(description)
    if (!choose) return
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
          menu.close()
          anchor?.focus()
          choose?.(current, type)
        })
        labelArea(button, type, type.label)
        button.setAttribute('aria-pressed', String(type.id === current.areaType))
        group.append(button)
      }
      host.append(group)
    }
  }

  let anchor: HTMLElement | undefined
  if (area) addAreaControls(menu.panel, area)
  else {
    const title = document.createElement('strong')
    title.textContent = workspace.name
    const description = document.createElement('p')
    description.className = 'scope-menu-description'
    description.textContent = scopeOrder.flatMap((scope) => {
      const binding = bindArea(workspace, global, scope)
      return binding ? [`${scopeLabel(binding)} · ${scopeName(binding)}`] : []
    }).join(' / ')
    menu.panel.append(title, description)
    for (const leaf of leafAreas(workspace.root)) {
      const details = document.createElement('details')
      const summary = document.createElement('summary')
      summary.textContent = available.get(leaf.areaType)?.type.label ?? leaf.areaType
      details.append(summary)
      addAreaControls(details, leaf)
      menu.panel.append(details)
    }
  }

  return {
    ...menu,
    open(target: HTMLElement, point?: { x: number; y: number }) {
      anchor = target
      menu.open(target, point)
    },
  }
}
