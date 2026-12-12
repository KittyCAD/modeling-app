import { checkedPath } from '../file-system/contract.ts'
import type { FileResource } from '../file-system/contract.ts'

export function markdownPath(file: FileResource, href: string) {
  if (!file.folder || !href || /^[/?#]|^[\w+.-]+:/.test(href)) return
  const parent = file.folder.path
  const base = file.path.slice(parent.length, -1)
  const path = href.split(/[?#]/)[0]
  if (!path) return

  try {
    for (const encoded of path.split('/')) {
      const segment = decodeURIComponent(encoded)
      if (segment === '.') continue
      if (segment === '..') {
        if (!base.length) return
        base.pop()
      } else {
        base.push(checkedPath([segment])[0])
      }
    }
  } catch {
    return
  }
  return base.length ? base : undefined
}
