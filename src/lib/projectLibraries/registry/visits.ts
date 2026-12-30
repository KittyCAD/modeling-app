import { effect } from '@preact/signals-core'
import { knownProjects } from '@src/lib/knownProjects/registry'
import { invalidateProjectLibraryRealizations } from '@src/lib/projectLibraries/registry/invalidation'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { selectedProject } from '@src/lib/workspaces/tabs'
import { reportRejection } from '@src/lib/trap'
import { observeService } from '@src/registry/inputs'
import { factory } from 'plankton'

/** A prepared session can be superseded before any tab shows it. Only
 * the selected workspace with a committed entry counts as a visit. */
export const rememberVisits = factory({
  dependencies: {
    known: knownProjects,
    tabs: observeService(workspaceTabsService),
  },
  create({ known, tabs }) {
    return {
      start() {
        let previous: string | undefined
        let disposed = false
        const stop = effect(() => {
          const active = tabs.current.value
          if (!active?.selection.value?.entryKey) return
          const project = selectedProject(active)
          const path =
            project && !project.storage && !project.version
              ? project.contents.path
              : undefined
          if (previous === path) return
          previous = path
          const owner = known.peek()
          if (path)
            void owner
              .remember([path], Date.now())
              .then((added) => {
                if (added && !disposed && owner === known.peek())
                  invalidateProjectLibraryRealizations()
              })
              .catch(reportRejection)
        })
        return () => {
          disposed = true
          stop()
        }
      },
    }
  },
})
