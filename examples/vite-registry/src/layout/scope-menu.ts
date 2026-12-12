import { acceptsAreaBinding, bindArea, bindingKind, resolveAreaBinding } from './contract.ts'
import type { AreaBinding, AreaType, ScopeKind } from './contract.ts'
import { appendBindingPicker } from '../file-system/binding-picker.ts'
import type { FileOperations, FileSystemService } from '../file-system/contract.ts'
import { layoutIcon } from './icons.ts'
import { createPopover, menuButton } from './menu.ts'
import type { Area, GlobalWorkspace, WorkspaceInstance } from './model.ts'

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

function scopeLabel(binding: AreaBinding, scopes?: ReadonlyMap<string, ScopeKind>) {
  if (binding.scope === 'folder' && binding.resource.origin === 'zoo-cloud') return 'Project'
  const key = bindingKind(binding)
  return scopes?.get(key)?.label ?? key.charAt(0).toUpperCase() + key.slice(1)
}

export function describeBinding(binding: AreaBinding, scopes?: ReadonlyMap<string, ScopeKind>) {
  const name = binding.scope === 'global' ? binding.workspace.name
    : binding.scope === 'extension' ? binding.name : binding.resource.name
  return `${scopeLabel(binding, scopes)} · ${name}`
}

export function createBindingMenu(label: string, binding?: AreaBinding, scopes?: ReadonlyMap<string, ScopeKind>) {
  const menu = createPopover()
  menu.panel.classList.add('scope-menu')
  menu.panel.tabIndex = -1
  menu.panel.setAttribute('aria-label', label)
  const description = document.createElement('p')
  description.className = 'scope-menu-description'
  description.textContent = binding ? describeBinding(binding, scopes) : 'Assign a context'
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

export interface PinPicker {
  readonly pickersHost: HTMLElement
  readonly operations: () => FileOperations
  readonly filesystem: () => FileSystemService
  readonly report: (error: unknown) => void
}

interface MenuOptions {
  readonly workspace: WorkspaceInstance
  readonly global: GlobalWorkspace
  readonly types: ReadonlyMap<string, AreaType>
  readonly scopes: ReadonlyMap<string, ScopeKind>
  readonly area: Area
  readonly binding?: AreaBinding
  readonly choose?: (type: AreaType) => void
  readonly setPin?: (binding?: AreaBinding) => void
  readonly picker: PinPicker
}

export function createScopeMenu({ workspace, global, types, scopes, area, binding, choose, setPin, picker }: MenuOptions) {
  const currentType = types.get(area.areaType)
  const kind = currentType && scopes.get(currentType.scope ?? 'global')
  const candidate = resolveAreaBinding(kind, workspace, global)
  const followed = acceptsAreaBinding(currentType, candidate) ? candidate : undefined
  const menu = createBindingMenu('Area scope', binding, scopes)
  if (setPin && kind) {
    const commit = (pin?: AreaBinding) => {
      menu.finish()
      setPin(pin)
    }
    const controls = document.createElement('div')
    controls.className = 'scope-menu-group'
    controls.setAttribute('role', 'group')
    controls.setAttribute('aria-label', 'Area binding')
    if (area.pin) controls.append(menuButton('Clear pin', () => commit()))
    else if (followed) controls.append(menuButton('Pin current scope', () => commit(followed)))
    if (kind.id === 'file' || kind.id === 'folder') {
      const details = document.createElement('details')
      const summary = document.createElement('summary')
      details.open = !binding
      summary.textContent = binding ? 'Pin to another context' : 'Assign a context'
      details.append(summary)
      controls.append(details)
      const parent = bindArea(workspace, global, 'folder')
      appendBindingPicker({
        ...picker, panel: menu.panel, controlsHost: details,
        selection: kind.id,
        folder: parent?.scope === 'folder' ? parent.resource : undefined,
        onChoose: (resource) => commit(resource.kind === 'folder'
          ? { scope: 'folder', resource } : { scope: 'file', resource }),
      })
    }
    if (controls.children.length) menu.panel.append(controls)
  }

  if (!choose) return menu
  for (const definition of scopes.values()) {
    const candidateBinding = area.pin && !binding ? undefined
      : resolveAreaBinding(definition, workspace, global, area.pin ? binding : undefined)
    if (!candidateBinding) continue
    const choices = [...types.values()].filter((type) => (type.scope ?? 'global') === definition.id && acceptsAreaBinding(type, candidateBinding))
    if (!choices.length) continue
    const group = document.createElement('div')
    group.className = 'scope-menu-group'
    group.setAttribute('role', 'group')
    group.setAttribute('aria-label', scopeLabel(candidateBinding, scopes))
    const heading = document.createElement('small')
    heading.textContent = scopeLabel(candidateBinding, scopes)
    group.append(heading)
    for (const type of choices) {
      const button = menuButton(type.label, () => {
        menu.finish()
        choose(type)
      })
      labelArea(button, type, type.label)
      button.setAttribute('aria-pressed', String(type.id === area.areaType))
      group.append(button)
    }
    menu.panel.append(group)
  }
  return menu
}
