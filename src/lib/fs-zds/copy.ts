import fs from 'node:fs/promises'
import { isPrivateProjectPath } from '@src/lib/fileSystem/pathContainment'
import type { CopyOptions } from '@src/lib/fs-zds/interface'

/** Keep the filter on the filesystem side of the Electron bridge. */
export function copy(
  source: string | URL,
  destination: string | URL,
  options?: CopyOptions
) {
  const { excludePrivateProjectFiles, ...native } = options ?? {}
  return fs.cp(
    source,
    destination,
    excludePrivateProjectFiles
      ? { ...native, filter: (path) => !isPrivateProjectPath(path) }
      : native
  )
}
