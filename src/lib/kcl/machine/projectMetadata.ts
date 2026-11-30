import { computed } from '@preact/signals-core'
import type { ModelingProjectMetadata } from '@src/lib/project'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { PROJECT_ENTRYPOINT } from '@src/lib/constants'
import fsZds from '@src/lib/fs-zds'

/** Project metadata for one view's captured opening. Metadata edits stay live,
 * but choosing another project cannot change this view's export name or root.
 * This adapter supplies no files, storage operations, or legacy project controller.
 */
export function createMachineProjectMetadata(
  opening: Pick<OpenProjectSession, 'project'> | undefined
) {
  const project = computed<ModelingProjectMetadata | undefined>(() => {
    const current = opening?.project.value
    if (!current) return undefined
    return {
      path: current.contents.path,
      name: current.contents.name,
      title: current.metadata.title,
      default_file: fsZds.resolve(
        current.contents.path,
        current.metadata.defaultFile ?? PROJECT_ENTRYPOINT
      ),
    }
  })
  return { project, projectPath: computed(() => project.value?.path ?? '') }
}
