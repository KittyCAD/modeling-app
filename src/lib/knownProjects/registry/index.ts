import { createKnownProjects } from '@src/lib/knownProjects/knownProjects'
import { factory } from 'plankton'

export const knownProjects = factory({
  dependencies: {},
  create() {
    const projects = createKnownProjects(globalThis.indexedDB)
    return { exports: projects, dispose: () => projects.dispose() }
  },
})
