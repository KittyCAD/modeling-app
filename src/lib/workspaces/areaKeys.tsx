import styles from './AreaHeader.module.css'
import { signal, type ReadonlySignal } from '@preact/signals-core'
import type { AreaContribution } from '@src/lib/workspaces/registry/contract'
import { useLayoutEffect, useState, useRef } from 'react'
import {
  updateLayout,
  type Layout,
  type LayoutLeaf,
} from '@src/lib/workspaces/layout'

export interface AreaKeyHost {
  types: ReadonlySignal<ReadonlySet<string>>
  toggle: (type?: string) => void
}

export type AreaKeys = {
  shortcut: ReadonlySignal<string | undefined>
  direct: (type: string) => string | undefined
  attach: (host: AreaKeyHost) => () => void
  suspend: () => (() => void) | undefined
}

/** Only copies of the same type depend on layout order. Pad large groups
 * so choosing copy 1 never consumes the first digit of copy 10. */
export function placementKeys(
  items: readonly LayoutLeaf[],
  areas: readonly AreaContribution[],
  type?: string
) {
  const keys = new Map<string, string>()
  const placements = new Map<string, LayoutLeaf[]>()
  for (const item of items) {
    const copies = placements.get(item.areaId)
    if (copies) copies.push(item)
    else placements.set(item.areaId, [item])
  }
  const used: string[] = []
  for (const area of areas) {
    if (type && type !== area.id) continue
    const key = type ? '' : area.mnemonic?.toLowerCase()
    // A plugin may omit the mnemonic or collide with a registered prefix.
    // Its named command still works, including the numeric chooser.
    if (
      !type &&
      (!key ||
        !/^[a-z]+$/.test(key) ||
        used.some((other) => other.startsWith(key) || key.startsWith(other)))
    )
      continue
    const prefix = key ?? ''
    used.push(prefix)
    const copies = placements.get(area.id)
    if (!copies) continue
    copies.forEach((item, i) => {
      const suffix =
        copies.length > 1
          ? String(i + 1).padStart(String(copies.length).length, '0')
          : ''
      keys.set(item.id, prefix + suffix)
    })
  }
  return keys
}

export function useAreaKeys(
  controls: AreaKeys | undefined,
  layout: Layout,
  items: LayoutLeaf[],
  areas: readonly AreaContribution[],
  update: (layout: Layout) => void
) {
  const [choice, choose] = useState<{ type?: string; prefix: string }>()
  const prefix = choice?.prefix
  const keys = placementKeys(items, areas, choice?.type)
  const enabled = items.length ? controls : undefined
  const [types] = useState(() => signal(new Set<string>()))
  // Commands follow membership. Resizing a split should only refresh the
  // callback's layout, without re-registering every command.
  const toggle = useRef<AreaKeyHost['toggle']>(() => {})
  function flip(item: LayoutLeaf) {
    choose(undefined)
    update(
      updateLayout(layout, item.id, () => ({
        ...item,
        collapsed: !item.collapsed,
      }))
    )
  }
  useLayoutEffect(() => {
    toggle.current = (type) => {
      const copies = items.filter((item) => item.areaId === type)
      if (type && copies.length === 1) return flip(copies[0])
      if (!type || copies.length) choose({ type, prefix: '' })
    }
    const next = new Set(items.map((item) => item.areaId))
    const current = types.peek()
    if (next.size !== current.size || [...next].some((id) => !current.has(id)))
      types.value = next
  })
  useLayoutEffect(() => {
    choose(undefined)
    return enabled?.attach({ types, toggle: (type) => toggle.current(type) })
  }, [enabled, types])
  useLayoutEffect(() => {
    if (!enabled || prefix === undefined) return
    const resume = enabled.suspend()
    const cancel = () => choose(undefined)
    const onKey = (event: KeyboardEvent) => {
      if (['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)) return
      if (event.isComposing || event.metaKey || event.altKey) return cancel()
      event.preventDefault()
      event.stopImmediatePropagation()
      if (event.repeat) return
      const next = prefix + event.key.toLowerCase()
      const match = items.find((item) => keys.get(item.id) === next)
      if (match) flip(match)
      else if ([...keys.values()].some((key) => key.startsWith(next))) {
        choose({ type: choice?.type, prefix: next })
      } else cancel()
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('blur', cancel)
    window.addEventListener('pointerdown', cancel, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('blur', cancel)
      window.removeEventListener('pointerdown', cancel, true)
      resume?.()
    }
  })
  function shortcut(item: LayoutLeaf) {
    const direct = enabled?.direct(item.areaId)
    if (direct) {
      const suffix = placementKeys(items, areas, item.areaId).get(item.id)
      return suffix ? direct + ' ' + suffix : direct
    }
    const leader = enabled?.shortcut.value
    const key = keys.get(item.id)
    return leader && key ? leader + ' ' + key.toUpperCase() : undefined
  }
  return { keys, prefix, shortcut }
}

export function AreaKey({
  id,
  hints,
}: {
  id: string
  hints: ReturnType<typeof useAreaKeys>
}) {
  const key = hints.keys.get(id)
  if (hints.prefix === undefined || !key?.startsWith(hints.prefix)) return null
  return (
    <span aria-hidden className={`${styles.keyHint} ${styles.destination}`}>
      <kbd className="font-mono font-bold uppercase">
        {key.slice(hints.prefix.length)}
      </kbd>
    </span>
  )
}
