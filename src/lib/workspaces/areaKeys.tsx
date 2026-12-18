import type { ReadonlySignal } from '@preact/signals-core'
import { useLayoutEffect, useState } from 'react'
import {
  updateLayout,
  type Layout,
  type LayoutLeaf,
} from '@src/lib/workspaces/layout'

export type AreaKeys = {
  shortcut: ReadonlySignal<string | undefined>
  attach: (begin: () => void) => () => void
  suspend: () => (() => void) | undefined
}

const letters = 'fjdkslaghrueiwoqptyvmcnxbz'

/** Layout order includes collapsed Areas. Expanding the last key into a
 * second row of choices keeps every placement reachable in large layouts. */
export function placementKeys(items: readonly LayoutLeaf[]) {
  const keys = [...letters]
  while (keys.length < items.length) {
    const prefix = keys.pop()
    for (const key of letters) keys.push(prefix + key)
  }
  return new Map(items.map((item, i) => [item.id, keys[i]]))
}

export function useAreaKeys(
  controls: AreaKeys | undefined,
  layout: Layout,
  items: LayoutLeaf[],
  update: (layout: Layout) => void
) {
  const [prefix, setPrefix] = useState<string>()
  const keys = placementKeys(items)
  const enabled = items.length ? controls : undefined
  useLayoutEffect(() => {
    setPrefix(undefined)
    return enabled?.attach(() => setPrefix(''))
  }, [enabled])
  useLayoutEffect(() => {
    if (!enabled || prefix === undefined) return
    const resume = enabled.suspend()
    const cancel = () => setPrefix(undefined)
    const onKey = (event: KeyboardEvent) => {
      if (['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)) return
      if (event.isComposing || event.metaKey || event.altKey) return cancel()
      event.preventDefault()
      event.stopImmediatePropagation()
      if (event.repeat) return
      const next = prefix + event.key.toLowerCase()
      const match = items.find((item) => keys.get(item.id) === next)
      if (match) {
        cancel()
        update(
          updateLayout(layout, match.id, () => ({
            ...match,
            collapsed: !match.collapsed,
          }))
        )
      } else if ([...keys.values()].some((key) => key.startsWith(next))) {
        setPrefix(next)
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
  }, [enabled, prefix, items, keys, layout, update])
  return { keys, prefix, shortcut: enabled?.shortcut.value }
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
    <span
      aria-hidden
      className="pointer-events-none absolute inset-0 z-40 grid place-items-center rounded-[inherit] bg-primary/10"
    >
      <kbd className="rounded border border-primary bg-default px-1 font-mono text-sm font-bold uppercase text-primary shadow-md">
        {key.slice(hints.prefix.length)}
      </kbd>
    </span>
  )
}
