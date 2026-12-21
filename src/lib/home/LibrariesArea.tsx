import { LibraryListContext } from '@src/lib/home/LibraryNavigation'
import { lazy, type ReactNode } from 'react'
import { useSignals } from '@preact/signals-react/runtime'
import { useApp } from '@src/lib/boot'
import { libraryProjectWorkspaceFacet } from '@src/lib/home/registry/contract'
import styles from './LibrariesArea.module.css'

const DockedLibraries = lazy(async () => ({
  default: (await import('@src/lib/home/Libraries')).DockedLibraries,
}))

// The Home route owns URL state. A docked browser owns its selection and sort
// order so browsing never changes the active project, file or job.
export function LibrariesArea({
  children: libraries,
}: {
  children?: ReactNode
}) {
  useSignals()
  const { registry } = useApp()
  const projectWorkspace = registry.observe(libraryProjectWorkspaceFacet).value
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
