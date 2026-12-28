import { withCreationPlaceholders } from '@src/components/Explorer/placeholders'
import type { Project } from '@src/lib/project'

export function getProjectExplorerProjectWithPlaceholders({
  loadedProject,
  projects,
}: {
  loadedProject: Project
  projects: Project[] | undefined
}) {
  const sourceProject =
    projects?.find((p) => p.name === loadedProject.name) ??
    (projects === undefined ? loadedProject : null)

  return sourceProject ? withCreationPlaceholders(sourceProject) : null
}
