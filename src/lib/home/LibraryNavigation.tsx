import { createContext, useContext, type MouseEvent } from 'react'

export const LibraryListContext = createContext(false)

export const LibraryNavigation = createContext<
  | {
      selectLibrary: (id?: string) => void
      projectWorkspace?: string
    }
  | undefined
>(undefined)

// In a docked Area, drilling into a library must not replace the open file.
// Keep the regular link destination for modified clicks and copying the URL.
export function useLibraryLink(id?: string) {
  const navigation = useContext(LibraryNavigation)
  if (!navigation) return undefined
  return (event: MouseEvent<HTMLAnchorElement>) => {
    if (
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      event.defaultPrevented
    )
      return
    event.preventDefault()
    navigation.selectLibrary(id)
  }
}
