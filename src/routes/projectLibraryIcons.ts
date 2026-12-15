import {
  isCustomIconName,
  type CustomIconName,
} from '@src/components/CustomIcon'
import {
  CLOUD_PROJECT_LIBRARY_TYPE,
  type ProjectLibrary,
} from '@src/lib/projectLibraries'

export function getProjectLibraryIconName(
  library: Pick<ProjectLibrary, 'icon' | 'type'>
): CustomIconName {
  if (isCustomIconName(library.icon)) return library.icon
  return library.type === CLOUD_PROJECT_LIBRARY_TYPE ? 'cloud' : 'folder'
}
