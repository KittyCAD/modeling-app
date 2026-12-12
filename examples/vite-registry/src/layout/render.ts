import { effect, untracked } from '@preact/signals-core'
import type { ReadonlySignal } from '@preact/signals-core'
import { buttonVariants } from '../ui/button.ts'
import type { LayoutCatalog } from './catalog.ts'
import { acceptsAreaBinding, resolveAreaBinding, sameBinding } from './contract.ts'
import type { AreaBinding, AreaType, ScopeKind } from './contract.ts'
import { menuButton, openAfterContextClick } from './menu.ts'
import { createScopeMenu, describeBinding, labelArea } from './scope-menu.ts'
import { pinBinding } from './pin-reference.ts'
import type { PinContexts } from './pin-contexts.ts'
import type { PinPicker } from './scope-menu.ts'
import { layoutIcon } from './icons.ts'
import { clampRatio, closeArea, splitArea, updateNode } from './model.ts'
import type { Area, LayoutNode, Side, Split, Tabs, WorkspaceInstance } from './model.ts'

interface MountedArea {
  body: HTMLElement
  type: AreaType | undefined
  requestedType: string
  binding?: AreaBinding
  dispose?: () => void
}

export function mountLayout(
  host: HTMLElement,
  catalog: LayoutCatalog,
  registered: ReadonlySignal<ReadonlyMap<string, AreaType>>,
  scopes: ReadonlySignal<ReadonlyMap<string, ScopeKind>>,
  picker: Omit<PinPicker, 'pickersHost'>,
  pins: PinContexts,
) {
  const { report } = picker
  const pickersHost = document.createElement('div')
  pickersHost.hidden = true
  let mounted = new Map<string, MountedArea>()
  let previousWorkspace: WorkspaceInstance | undefined

  function release(area: MountedArea) {
    try {
      untracked(() => area.dispose?.())
    } catch (error) {
      report(error)
    }
  }

  const stop = effect(() => {
    const workspace = catalog.current.value
    const editable = catalog.editable.value
    const global = catalog.global.value
    const globalContexts = catalog.globalContexts.value
    const contributions = registered.value
    const scopeDefinitions = scopes.value
    if (!previousWorkspace || workspace.id !== previousWorkspace.id || workspace.scope !== previousWorkspace.scope
      || (workspace.scope !== 'global' && previousWorkspace.scope !== 'global'
        && workspace.resource !== previousWorkspace.resource)) {
      for (const area of mounted.values()) release(area)
      mounted.clear()
    }
    previousWorkspace = workspace
    const next = new Map<string, MountedArea>()
    const focused = host.querySelector<HTMLElement>('[data-layout-focus]:focus')?.dataset.layoutFocus

    function edit(update: (root: LayoutNode) => LayoutNode | undefined) {
      try {
        catalog.edit(workspace.id, update)
      } catch (error) {
        report(error)
      }
    }

    function change(id: string, update: (node: LayoutNode) => LayoutNode) {
      edit((root) => updateNode(root, id, update))
    }

    function title(node: LayoutNode): string {
      switch (node.kind) {
        case 'area': return contributions.get(node.areaType)?.label ?? node.areaType
        case 'split': return `${title(node.first)} / ${title(node.second)}`
        case 'tabs': return node.children.map(title).join(' / ')
      }
    }

    function renderArea(area: Area, collapse?: () => void) {
      const type = contributions.get(area.areaType)
      const kind = type && scopeDefinitions.get(type.scope ?? 'global')
      const candidate = resolveAreaBinding(kind, workspace, global)
      const following = acceptsAreaBinding(type, candidate) ? candidate : undefined
      const saved = pins.resolve(area.pin, globalContexts, workspace)
      const pinned = area.pin && saved.binding ? resolveAreaBinding(kind, workspace, global, saved.binding) : undefined
      const binding = area.pin ? (acceptsAreaBinding(type, pinned) ? pinned : undefined) : following
      let instance = mounted.get(area.id)
      if (!instance || instance.type !== type || instance.requestedType !== area.areaType || !sameBinding(instance.binding, binding)) {
        if (instance) release(instance)
        const body = document.createElement('div')
        body.className = 'layout-area-body'
        let dispose: void | (() => void) = undefined
        try {
          if (type && binding) dispose = untracked(() => type.mount(body, { workspace, binding }))
        } catch (error) {
          body.textContent = 'Could not open this area.'
          report(error)
        }
        instance = { body, type, binding, requestedType: area.areaType, dispose: dispose || undefined }
      }
      next.set(area.id, instance)

      const section = document.createElement('section')
      section.className = 'layout-area'
      section.setAttribute('aria-label', title(area))
      const header = document.createElement('header')
      header.className = 'layout-area-header'
      function setPin(pin?: AreaBinding) {
        const nextPin = pin ? pinBinding(pin, pins.account.peek()) : undefined
        change(area.id, (node) => node.kind === 'area' && node.areaType === area.areaType ? { ...node, pin: nextPin } : node)
      }
      const menu = createScopeMenu({
        workspace, global, types: contributions, scopes: scopeDefinitions, area, binding,
        picker: { ...picker, pickersHost },
        setPin: editable ? setPin : undefined,
        choose: editable
          ? (candidate) => change(area.id, (node) => node.kind === 'area' ? { ...node, areaType: candidate.id } : node)
          : undefined,
      })
      const { panel } = menu
      panel.setAttribute('aria-label', `${title(area)} scope and actions`)
      const trigger = menuButton(title(area), () => menu.open(trigger))
      labelArea(trigger, type, title(area), true)
      trigger.setAttribute('aria-label', `${title(area)} area actions`)
      trigger.setAttribute('aria-expanded', 'false')
      trigger.dataset.layoutFocus = `area:${area.id}`
      panel.addEventListener('toggle', () => {
        trigger.setAttribute('aria-expanded', String(panel.matches(':popover-open')))
      })
      header.addEventListener('contextmenu', (event) =>
        openAfterContextClick(event, trigger, (point) => menu.open(trigger, point)))
      if (editable) {
        const actions = document.createElement('div')
        actions.className = 'scope-menu-group'
        actions.setAttribute('role', 'group')
        actions.setAttribute('aria-label', 'Area layout')
        for (const orientation of ['horizontal', 'vertical'] as const) {
          actions.append(menuButton(orientation === 'horizontal' ? 'Split right' : 'Split down', () => {
            menu.close()
            trigger.focus()
            edit((root) => splitArea(root, area.id, orientation, crypto.randomUUID(), crypto.randomUUID()))
          }))
        }
        const remove = menuButton('Close area', () => {
          menu.close()
          edit((root) => closeArea(root, area.id))
        })
        remove.disabled = workspace.root.kind === 'area'
        actions.append(remove)
        panel.append(actions)
      }
      header.append(trigger, panel)
      if (editable && collapse) {
        const button = menuButton('−', collapse)
        button.setAttribute('aria-label', `Collapse ${title(area)} split`)
        header.append(button)
      }
      section.append(header)
      if (area.pin && (!binding || !sameBinding(binding, following))) {
        section.classList.add('layout-area--pinned')
        const banner = document.createElement('div')
        banner.className = 'area-pin'
        const icon = layoutIcon('pin')()
        icon.setAttribute('aria-hidden', 'true')
        const caption = document.createElement('span')
        const reference = area.pin.reference
        const scopeLabel = reference?.source === 'global' ? 'Global'
          : reference?.scope === 'file' ? 'File' : reference?.source === 'cloud' ? 'Project' : 'Folder'
        const label = binding ? describeBinding(binding, scopeDefinitions)
          : saved.visibleName ? `${scopeLabel} · ${saved.visibleName}`
          : reference?.source === 'cloud' ? 'saved cloud context' : 'saved context'
        caption.textContent = `Pinned to ${label}`
        banner.append(icon, caption)
        if (editable) {
          const clear = menuButton('×', () => {
            trigger.focus()
            setPin()
          })
          clear.setAttribute('aria-label', 'Clear pinned scope')
          banner.append(clear)
        }
        section.append(banner)
      }
      if (!binding) {
        const empty = document.createElement('div')
        empty.className = 'layout-context-empty'
        const message = document.createElement('p')
        message.textContent = saved.loading ? 'Restoring the pinned context…'
          : area.pin?.reference?.source === 'local' && !saved.binding ? 'Select the local context again to restore this pin.'
          : 'Assign a context to show this area.'
        empty.append(message)
        if (editable && !saved.loading) empty.append(menuButton('Assign a context', () => menu.open(trigger)))
        instance.body.replaceChildren(empty)
      }
      section.append(instance.body)
      return section
    }

    function renderTabs(tabs: Tabs, collapse?: () => void) {
      const container = document.createElement('div')
      container.className = 'layout-tabs'
      const bar = document.createElement('div')
      bar.className = 'layout-tablist'
      bar.setAttribute('role', 'tablist')
      bar.setAttribute('aria-label', 'Areas')
      const selected = tabs.children.find((child) => child.id === tabs.active) ?? tabs.children[0]
      const panel = document.createElement('div')
      panel.className = 'layout-tabpanel'
      panel.id = `tab-panel-${tabs.id}`
      panel.setAttribute('role', 'tabpanel')
      panel.setAttribute('aria-labelledby', `tab-${selected.id}`)
      const activate = (id: string) => {
        if (editable) change(tabs.id, (node) => node.kind === 'tabs' ? { ...node, active: id } : node)
        else catalog.selectBuiltInTab(workspace.id, tabs.id, id)
        Array.from(host.querySelectorAll<HTMLElement>('[role="tab"]'))
          .find((tab) => tab.id === `tab-${id}`)?.focus()
      }
      tabs.children.forEach((child, index) => {
        const tab = menuButton(title(child), () => activate(child.id))
        tab.id = `tab-${child.id}`
        tab.setAttribute('role', 'tab')
        tab.setAttribute('aria-selected', String(child === selected))
        tab.setAttribute('aria-controls', panel.id)
        tab.tabIndex = child === selected ? 0 : -1
        tab.addEventListener('keydown', (event) => {
          const offset = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
          if (!offset) return
          event.preventDefault()
          activate(tabs.children[(index + offset + tabs.children.length) % tabs.children.length].id)
        })
        bar.append(tab)
      })
      panel.append(renderNode(selected, collapse))
      container.append(bar, panel)
      return container
    }

    function renderSplit(split: Split) {
      const container = document.createElement('div')
      container.className = `layout-split layout-split--${split.orientation}`
      const horizontal = split.orientation === 'horizontal'
      function apply(ratio: number) {
        container.style.setProperty('--split-first', `${ratio}fr`)
        container.style.setProperty('--split-second', `${1 - ratio}fr`)
      }
      apply(split.ratio)
      function collapse(side?: Side) {
        change(split.id, (node) => node.kind === 'split' ? { ...node, collapsed: side } : node)
      }
      function renderSide(side: Side) {
        const node = split[side]
        const slot = document.createElement('div')
        slot.className = `layout-split-slot layout-split-slot--${side}`
        if (split.collapsed === side) {
          container.dataset.collapsed = side
          const rail = menuButton(title(node), () => collapse())
          rail.classList.add('layout-rail')
          rail.setAttribute('aria-label', `Expand ${title(node)} split`)
          rail.title = title(node)
          slot.append(rail)
        } else {
          slot.append(renderNode(node, split.collapsed ? undefined : () => collapse(side)))
        }
        return slot
      }
      const divider = document.createElement('div')
      divider.className = 'layout-divider'
      divider.dataset.layoutFocus = `split:${split.id}`
      if (editable && !split.collapsed) {
        divider.tabIndex = 0
        divider.setAttribute('role', 'separator')
        divider.setAttribute('aria-label', `Resize ${title(split.first)} and ${title(split.second)}`)
        divider.setAttribute('aria-orientation', horizontal ? 'vertical' : 'horizontal')
        divider.setAttribute('aria-valuemin', '15')
        divider.setAttribute('aria-valuemax', '85')
        divider.setAttribute('aria-valuenow', String(Math.round(split.ratio * 100)))
        divider.title = 'Drag or use arrow keys to resize. Double-click or press Enter to collapse.'
        const resize = (ratio: number) =>
          change(split.id, (node) => node.kind === 'split' ? { ...node, ratio: clampRatio(ratio) } : node)
        divider.addEventListener('dblclick', () => collapse('second'))
        divider.addEventListener('keydown', (event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            collapse(event.shiftKey ? 'first' : 'second')
          }
          const [back, forward] = horizontal ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown']
          if (event.key === back || event.key === forward) {
            event.preventDefault()
            resize(split.ratio + (event.key === back ? -.05 : .05))
          }
        })
        let drag: { pointer: number; start: number; ratio: number; length: number } | undefined
        function position(event: PointerEvent) { return horizontal ? event.clientX : event.clientY }
        divider.addEventListener('pointerdown', (event) => {
          if (event.button !== 0) return
          event.preventDefault()
          const box = container.getBoundingClientRect()
          drag = { pointer: event.pointerId, start: position(event), ratio: split.ratio, length: horizontal ? box.width : box.height }
          divider.setPointerCapture(event.pointerId)
        })
        divider.addEventListener('pointermove', (event) => {
          if (drag?.pointer !== event.pointerId || drag.length <= 0) return
          drag.ratio = clampRatio(split.ratio + (position(event) - drag.start) / drag.length)
          apply(drag.ratio)
          divider.setAttribute('aria-valuenow', String(Math.round(drag.ratio * 100)))
        })
        divider.addEventListener('pointerup', (event) => {
          if (drag?.pointer !== event.pointerId) return
          const ratio = drag.ratio
          drag = undefined
          if (ratio !== split.ratio) resize(ratio)
        })
        divider.addEventListener('lostpointercapture', () => {
          if (!drag) return
          drag = undefined
          apply(split.ratio)
          divider.setAttribute('aria-valuenow', String(Math.round(split.ratio * 100)))
        })
      }
      container.append(renderSide('first'), divider, renderSide('second'))
      return container
    }

    function renderNode(node: LayoutNode, collapse?: () => void): HTMLElement {
      switch (node.kind) {
        case 'area': return renderArea(node, collapse)
        case 'tabs': return renderTabs(node, collapse)
        case 'split': return renderSplit(node)
      }
    }

    host.replaceChildren(renderNode(workspace.root), pickersHost)
    for (const [id, instance] of mounted) {
      if (!next.has(id)) release(instance)
    }
    mounted = next
    if (focused) Array.from(host.querySelectorAll<HTMLElement>('[data-layout-focus]'))
      .find((node) => node.dataset.layoutFocus === focused)?.focus()
  })

  return () => {
    stop()
    for (const area of mounted.values()) release(area)
    mounted.clear()
    host.replaceChildren()
  }
}
