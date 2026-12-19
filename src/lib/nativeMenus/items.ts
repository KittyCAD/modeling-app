import { isArray } from '@src/lib/utils'
/** Only display data and an opaque key cross the process boundary. */
export interface NativeItem {
  id: string
  menu: 'File' | 'Edit' | 'View' | 'Help'
  label: string
  enabled: boolean
}

export function parseItems(raw: unknown): NativeItem[] | undefined {
  if (!isArray(raw) || raw.length > 256) return
  const items: NativeItem[] = []
  const ids = new Set<string>()
  for (const entry of raw) {
    if (
      !entry ||
      typeof entry !== 'object' ||
      !(
        'id' in entry &&
        'menu' in entry &&
        'label' in entry &&
        'enabled' in entry
      )
    )
      return
    const { id, menu, label, enabled } = entry
    if (
      typeof id !== 'string' ||
      !id ||
      id.length > 160 ||
      ids.has(id) ||
      (menu !== 'File' &&
        menu !== 'Edit' &&
        menu !== 'View' &&
        menu !== 'Help') ||
      typeof label !== 'string' ||
      !label.trim() ||
      label.length > 160 ||
      typeof enabled !== 'boolean'
    )
      return
    ids.add(id)
    items.push({ id, menu, label, enabled })
  }
  return items
}
