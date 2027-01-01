import { pathInput } from '@src/lib/homeProjects/PathControl'
import { composerInputsFacet } from '@src/lib/composer/registry/contract'
import { contribute, factory, provide } from 'plankton'
import { observe, observeService } from '@src/registry/inputs'
import { projectSession } from '@src/registry/contracts/projectSession'
import { settingsService } from '@src/registry/contracts/settings'
import {
  projectLibraryTypesFacet,
  projectLibrariesService,
} from '@src/registry/contracts/projectLibraries'
import { newProjectService } from '@src/lib/homeProjects/registry/contract'
import { creationTargets } from '@src/lib/homeProjects/create'
import { createProjectInLibrary } from '@src/lib/homeProjects/createProject'

export default factory({
  key: 'home.newProject',
  dependencies: {
    types: observe(projectLibraryTypesFacet),
    libraries: observeService(projectLibrariesService),
    settings: observeService(settingsService),
    session: observeService(projectSession),
  },
  create(inputs) {
    return {
      items: [
        contribute(composerInputsFacet, () => pathInput),
        provide(newProjectService, {
          destination() {
            const settings = inputs.settings.current.value?.current.value
            const libraries = inputs.libraries.current.value
            if (!settings || !libraries) return
            const targets = creationTargets(
              settings.app.libraries.current,
              inputs.types.value
            )
            const current =
              inputs.session.current.value?.currentProjectLibraryId.value
            const target =
              targets.find((item) => item.library.id === current) ?? targets[0]
            if (!target) return
            return {
              label: target.library.commandLabel ?? target.library.title,
              async create(details) {
                const title = libraries.defaultProjectName
                const project = await createProjectInLibrary(
                  { ...details, libraryId: target.library.id },
                  targets,
                  title,
                  settings.modeling.defaultUnit.getFallback('project')
                )
                if (project instanceof Error) return Promise.reject(project)
                return project?.default_file ? project : undefined
              },
            }
          },
        }),
      ],
    }
  },
})
