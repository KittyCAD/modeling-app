import { libraryView } from '@src/lib/workspaces/presets'
import { PATHS } from '@src/lib/navigation/paths'
import { globalNavigation } from '@src/lib/workspaces/globalNavigation'
import type { Selection } from '@src/lib/navigation/selection'

export const libraryResource = globalNavigation('library', (id) => ({
  kind: 'library',
  id,
  label: 'Library',
  defaultWorkspace: libraryView.id,
  problem: id ? undefined : 'This library address is invalid.',
}))

export function libraryHref(id: string) {
  return (
    PATHS.HOME +
    '?' +
    new URLSearchParams(libraryResource.publish(id)).toString()
  )
}

/** The cloud catalog may need the requested library before the Area mounts. */
export function requestedLibrary(selection: Selection | undefined) {
  if (selection?.shell.kind !== 'home') return
  return (
    libraryResource.read(new URLSearchParams(selection.options))?.id ??
    undefined
  )
}
