import { legacySources } from '@src/lib/assemblyInstructions/legacySources'
import { currentAssemblyGeometry } from '@src/lib/javascriptPages/currentAssembly'
import type { FileEntry } from '@src/lib/project'
import type { ZDSProject } from '@src/lib/projectSession/project'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'

export function projectPageSources(
  project: ZDSProject,
  files: FileEntry[],
  operations: FileOperationsRegistryService
) {
  const { read, capture } = legacySources(project, files, operations)
  return {
    read,
    capture,
    projectRoot: project.path,
    currentAssembly: (entry: string, signal: AbortSignal) =>
      currentAssemblyGeometry(
        () => project.executingEditor.peek(),
        entry,
        read,
        signal
      ),
  }
}
