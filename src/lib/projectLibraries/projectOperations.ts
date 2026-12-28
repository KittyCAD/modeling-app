import { withProjectProgress } from '@src/lib/projectLibraries/progress'
import type { ProjectSessionService as Openings } from '@src/lib/projectSession/next/contract'
import { collectProjectFilesForClone } from '@src/lib/projectSession/projectFiles'
import type { ProjectSessionService } from '@src/registry/contracts/projectSession'
import {
  findCatalogProjectByPath,
  getCatalogProjectDisplayName,
  catalogProjectDisplayNameExists,
} from '@src/lib/projectLibraries/catalog'
import type {
  ProjectLibrary,
  ProjectLibraryType,
} from '@src/lib/projectLibraries'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import type { ProjectCatalogEntry } from '@src/lib/projectLibraries/registry/catalog'
import type {
  ProjectCopyTarget,
  LibraryProjectOperations,
} from '@src/lib/projectLibraries/registry/projectOperations'
import {
  getProjectLibraryOperation,
  type ProjectLibraryTypeOperations,
  type ProjectLibraryTypeContribution,
} from '@src/lib/projectLibraries/registry/contract'
import toast from 'react-hot-toast'

/** Resolve providers at execution time. Only progress belongs to the lifetime
 * of the library service. Sessions and catalog membership can change between calls. */
export function createLibraryProjectOperations({
  getOwner,
  getConfiguredProjectLibraries,
  getTypes,
  getEntries,
  getOpenings,
  getSession,
  getFiles,
}: {
  getOwner: () => object
  getConfiguredProjectLibraries: () => readonly ProjectLibrary[]
  getTypes: () => ReadonlyMap<
    ProjectLibraryType,
    ProjectLibraryTypeContribution
  >
  getEntries: () => readonly ProjectCatalogEntry[]
  getOpenings: () => Openings | undefined
  getSession: () => ProjectSessionService | undefined
  getFiles: () => FileOperationsRegistryService
}): LibraryProjectOperations {
  // Provider precedence follows configured order for overlapping libraries.
  const getProjectOperation = <
    OperationName extends keyof ProjectLibraryTypeOperations,
  >(
    project: ProjectCatalogEntry,
    operationName: OperationName
  ):
    | {
        library: ProjectLibrary
        operation: NonNullable<ProjectLibraryTypeOperations[OperationName]>
      }
    | undefined => {
    const projectLibraryIds = new Set(project.libraryIds ?? [])
    if (projectLibraryIds.size === 0) {
      return undefined
    }
    const libraryTypes = getTypes()
    for (const library of getConfiguredProjectLibraries()) {
      if (!projectLibraryIds.has(library.id)) {
        continue
      }
      const operation = getProjectLibraryOperation(
        libraryTypes.get(library.type),
        library,
        operationName
      )
      if (!operation) {
        continue
      }
      return {
        library,
        operation,
      }
    }
    return undefined
  }
  const getDuplicateToLibraryTargets = (
    project: ProjectCatalogEntry
  ): ProjectCopyTarget[] => {
    const libraryTypes = getTypes()
    const libraries = getConfiguredProjectLibraries()
    const targets: ProjectCopyTarget[] = []
    const targetLibraryIds = new Set<string>()
    for (const sourceLibrary of libraries) {
      if (!project.libraryIds?.includes(sourceLibrary.id)) continue
      const cloneFrom = getProjectLibraryOperation(
        libraryTypes.get(sourceLibrary.type),
        sourceLibrary,
        'cloneProjectFrom'
      )
      if (
        !cloneFrom ||
        cloneFrom.canCloneProject?.({
          library: sourceLibrary,
          project,
        }) === false
      ) {
        continue
      }
      for (const library of libraries) {
        if (targetLibraryIds.has(library.id)) {
          continue
        }
        const cloneTo = getProjectLibraryOperation(
          libraryTypes.get(library.type),
          library,
          'cloneProjectTo'
        )
        if (
          !cloneTo ||
          cloneTo.canReceiveProject?.({
            library,
            sourceLibrary,
            project,
          }) === false
        ) {
          continue
        }
        targets.push({
          library,
          sourceLibrary,
        })
        targetLibraryIds.add(library.id)
      }
    }
    return targets
  }
  const getDuplicateToLibraryTarget = (
    project: ProjectCatalogEntry,
    targetLibraryId: string
  ) =>
    getDuplicateToLibraryTargets(project).find(
      (target) => target.library.id === targetLibraryId
    )
  return withProjectProgress({
    canOpen: (project) =>
      Boolean(
        (project.readWriteAccess &&
          (project.defaultFile || project.localProjectPath) &&
          getProjectOperation(project, 'openProject')) ||
          project.remoteProjectId
      ),
    // A local materialization is not required: cloud library operations can act
    // on a remote-only project directly. Each library type's operation guards
    // its own local-vs-remote handling, so the shared capability check only
    // needs write access plus a registered operation.
    canRename: (project) =>
      Boolean(
        project.readWriteAccess && getProjectOperation(project, 'renameProject')
      ),
    canDelete: (project) =>
      Boolean(
        project.readWriteAccess && getProjectOperation(project, 'deleteProject')
      ),
    canDuplicateToLibrary: (project) =>
      getDuplicateToLibraryTargets(project).length > 0,
    canSeparateProjectCopies: (project) =>
      Boolean(
        project.readWriteAccess &&
          project.localProjectPath &&
          project.duplicateProjectIdPaths?.length &&
          getProjectOperation(project, 'separateProjectCopies')
      ),
    open: async (project) => {
      const target = getProjectOperation(project, 'openProject')
      return target?.operation.run({
        library: target.library,
        project,
      })
    },
    rename: async (project, requestedName, options) => {
      const renameProject = getProjectOperation(project, 'renameProject')
      if (!project.readWriteAccess || !renameProject) {
        return
      }
      if (
        catalogProjectDisplayNameExists({
          entries: getEntries(),
          requestedName,
          projectId: project.id,
        })
      ) {
        const message = `Project with title "${requestedName}" already exists`
        return Promise.reject(new Error(message))
      }
      const projects = getOpenings()
      const opening = projects?.currentSession.peek()
      const ownsOpening =
        opening &&
        findCatalogProjectByPath(
          [project],
          opening.project.peek().contents.path
        )
      await renameProject.operation.run({
        library: renameProject.library,
        project,
        requestedName,
      })
      if (opening && ownsOpening) {
        projects?.updateMetadata(opening, { title: requestedName })
      }
      const session = getSession()
      if (
        session &&
        project.localProjectPath &&
        session.project.peek()?.path === project.localProjectPath
      )
        await session.refreshProject()
      if (options?.notify !== false) {
        toast.success(
          `Successfully renamed "${getCatalogProjectDisplayName(project)}" to "${requestedName}"`
        )
      }
    },
    delete: async (project) => {
      const deleteProject = getProjectOperation(project, 'deleteProject')
      if (!project.readWriteAccess || !deleteProject) {
        return
      }
      await deleteProject.operation.run({
        library: deleteProject.library,
        project,
      })
      toast.success(
        `Successfully deleted "${getCatalogProjectDisplayName(project)}"`
      )
    },
    getDuplicateToLibraryTargets,
    duplicateToLibrary: async (project, targetLibraryId, options) => {
      // Local and cloud destinations can have the same ID across accounts.
      const owner = getOwner()
      const changed = () => owner !== getOwner()
      const cancelled = () =>
        Promise.reject(new Error('Account changed during duplication.'))
      const target = getDuplicateToLibraryTarget(project, targetLibraryId)
      if (!target) {
        return undefined
      }
      const openProject = getSession()?.project.peek()
      if (
        openProject &&
        findCatalogProjectByPath([project], openProject.path)
      ) {
        const editor = openProject.executingEditor.peek()
        if (editor && !(await editor.flushWriteToFile())) {
          return Promise.reject(
            new Error('Save the project before duplicating it.')
          )
        }
      }
      if (changed()) return cancelled()
      const libraryTypes = getTypes()
      const cloneFrom = getProjectLibraryOperation(
        libraryTypes.get(target.sourceLibrary.type),
        target.sourceLibrary,
        'cloneProjectFrom'
      )
      const cloneTo = getProjectLibraryOperation(
        libraryTypes.get(target.library.type),
        target.library,
        'cloneProjectTo'
      )
      if (!cloneFrom || !cloneTo) {
        return undefined
      }
      const source = await cloneFrom.run({
        library: target.sourceLibrary,
        project,
        targetLibrary: target.library,
      })
      if (!source) {
        return undefined
      }
      if (changed()) return cancelled()
      const current = getSession()?.getProject()
      const files = await collectProjectFilesForClone({
        fileOperations: getFiles(),
        projectRoot: source.localProjectPath,
        editorFiles:
          current?.path === source.localProjectPath
            ? [...current.editors].map(([path, editor]) => ({
                path: path.value,
                contents: editor.codeSignal.value,
              }))
            : [],
      })
      if (changed()) return cancelled()
      const result = await cloneTo.run({
        library: target.library,
        sourceLibrary: target.sourceLibrary,
        project,
        source: { ...source, files },
        requestedProjectTitle: options?.title,
      })
      toast.success(
        `Created a duplicate of "${getCatalogProjectDisplayName(project)}" in "${target.library.title}".`
      )
      return result?.defaultFile
        ? {
            address: result.address,
            defaultFile: result.defaultFile,
            localProjectPath: result.localProjectPath,
          }
        : undefined
    },
    separateProjectCopies: async (project, keepProjectPath) => {
      const target = getProjectOperation(project, 'separateProjectCopies')
      if (
        !target ||
        !project.readWriteAccess ||
        !project.localProjectPath ||
        !project.duplicateProjectIdPaths?.length
      )
        return
      await target.operation.run({
        library: target.library,
        project,
        keepProjectPath,
      })
      toast.success(
        keepProjectPath
          ? 'Separated project copies. The selected project kept its Zookeeper history.'
          : 'Separated project copies and cleared their Zookeeper history.'
      )
    },
  })
}
