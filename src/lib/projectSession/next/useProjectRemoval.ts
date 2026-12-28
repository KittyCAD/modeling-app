import { invalidateProjectLibraryRealizations } from '@src/lib/projectLibraries/registry/invalidation'
import { projectMount } from '@src/lib/projectSession/next/types'
import { normalizeFilesystemPathForComparison } from '@src/lib/paths'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { PATHS } from '@src/lib/navigation/paths'
import { uuidv4 } from '@src/lib/utils'
import type { RouterRegistryService } from '@src/lib/navigation/registry/contract'
import { useEffect } from 'react'

/** A local project can disappear outside the app even when the Files pane is closed. */
export function useProjectRemoval(
  session: OpenProjectSession,
  router?: RouterRegistryService
) {
  useEffect(() => {
    const electron = window.electron
    const project = session.project.peek()
    if (
      !electron?.watchFileOn ||
      !projectMount(project).watchLocalDirectory ||
      !router
    )
      return
    const root = project.contents.path
    const key = uuidv4()
    electron.watchFileOn(
      root,
      key,
      (event, path) => {
        if (event !== 'unlinkDir' || session.signal.aborted) return
        if (
          normalizeFilesystemPathForComparison(path) ===
          normalizeFilesystemPathForComparison(root)
        ) {
          invalidateProjectLibraryRealizations()
          void router.navigate(PATHS.HOME)
        }
      },
      { depth: 0 }
    )
    return () => electron.watchFileOff(root, key)
  }, [session, router])
}
