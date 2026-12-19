import { LibraryListContext } from '@src/lib/home/LibraryNavigation'
import { lazy } from 'react'
import { useSignals } from '@preact/signals-react/runtime'
import { useApp } from '@src/lib/boot'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import type { GlobalAreaProps } from '@src/lib/workspaces/registry/contract'
import styles from './LibrariesArea.module.css'

const DockedLibraries = lazy(async () => ({
  default: (await import('@src/routes/Home')).DockedLibraries,
}))

// The Home route owns URL state. A docked browser owns its selection and sort
// order so browsing never changes the active project, file or job.
export function LibrariesArea({ libraries }: GlobalAreaProps) {
  useSignals()
  const { registry } = useApp()
  const projectWorkspace =
    registry.optional(workspaceTabsService)?.selection.value?.workspace
      .projectWorkspaceId
  return (
    <LibraryListContext.Provider value={true}>
      <div className={styles.frame}>
        <div className={styles.libraries}>
          {libraries == null || projectWorkspace ? (
            <DockedLibraries projectWorkspace={projectWorkspace} />
          ) : (
            libraries
          )}
        </div>
      </div>
    </LibraryListContext.Provider>
  )
}
