import { computed } from '@preact/signals-core'
import { createKnownProjects } from '@src/lib/knownProjects/knownProjects'
import { personalStorage } from '@src/lib/resources/registry/personal'
import { factory } from 'plankton'

export const knownProjects = factory({
  dependencies: { collection: personalStorage },
  create({ collection }) {
    const scope = collection('known-projects')
    return { exports: computed(() => createKnownProjects(scope.value)) }
  },
})
