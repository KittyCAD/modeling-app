import type { MouseEvent } from 'react'

/** Keep ordinary clicks inside Libraries when another route owns the URL and preserve modified clicks on the real URL. */
export function libraryLink(select?: (id?: string) => void, id?: string) {
  if (!select) return undefined
  return (event: MouseEvent<HTMLAnchorElement>) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return
    event.preventDefault()
    select(id)
  }
}
