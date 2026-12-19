import { FILE_EXT } from '@src/lib/constants'
import {
  fileNameHasExtension,
  isExtensionAnImportExtension,
} from '@src/lib/paths'

export function projectFileIcon(name: string, importExtensions: string[]) {
  if (name.toLowerCase().endsWith(FILE_EXT)) return 'fileBox'
  if (
    fileNameHasExtension(name) &&
    isExtensionAnImportExtension(name, importExtensions)
  ) {
    return 'box'
  }
  return 'file'
}
