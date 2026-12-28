import { mountedCloudPath } from '@src/lib/cloudProjects/runtime/paths'
import { reportRejection } from '@src/lib/trap'
import type { KnownProjects } from '@src/lib/knownProjects/knownProjects'
import type { DirectoryProjectSummary } from '@src/lib/projectLibraries/directoryScanner'
import { computed, type ReadonlySignal, signal } from '@preact/signals-core'
import { ensureDirectory } from '@src/lib/fileSystem/ensureDirectory'
import { assertProjectPathWithoutSymlinks } from '@src/lib/fileSystem/projectPath'
import { getRelativePathIfContained } from '@src/lib/paths'
import fsZds from '@src/lib/fs-zds'
import type { Project } from '@src/lib/project'
import type { ProjectLibraryInitialProject } from '@src/lib/projectLibraries'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { FileContents } from '@src/lib/fileSystem/fileOperations'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'

export interface ProjectFileEdit {
  readonly path: string
  /** Null removes the path; bytes and strings create or replace a file. */
  readonly contents: FileContents | null
}

export interface CreateProjectOptions {
  readonly directory: string
  readonly name: string
  readonly title?: string
  readonly initialProject?: ProjectLibraryInitialProject
}

export interface ProjectOperationsDependencies {
  readonly known?: ReadonlySignal<KnownProjects>
  readonly operations: FileOperationsRegistryService
  readonly wasm: () => Promise<ModuleType>
  /** Own a bulk edit's persistence boundary, when supplied by a backend. */
  readonly batch?: <T>(
    root: string,
    run: (operations: FileOperationsRegistryService) => Promise<T>
  ) => Promise<T>
}

type WriteProgress = (progress: { written: number; total: number }) => void

async function writeProjectFiles(
  operations: FileOperationsRegistryService,
  files: readonly { path: string; contents: FileContents }[],
  overwrite: boolean,
  onProgress?: WriteProgress
) {
  const paths: string[] = []
  onProgress?.({ written: 0, total: files.length })
  for (const { path, contents } of files) {
    await ensureDirectory(operations, fsZds.dirname(path))
    if (overwrite) {
      await operations.writeFile(path, contents)
      paths.push(path)
    } else {
      const extension = fsZds.extname(path)
      paths.push(
        await operations.createUniqueFile(
          fsZds.dirname(path),
          { stem: fsZds.basename(path, extension), extension },
          contents
        )
      )
    }
    onProgress?.({ written: paths.length, total: files.length })
  }
  return paths
}

/** Project operations share one storage boundary and have no navigation effects. */
export function createProjectOperations(deps: ProjectOperationsDependencies) {
  const listing = signal<{
    owner?: KnownProjects
    rows: readonly DirectoryProjectSummary[]
  }>({ rows: [] })
  const projects = computed(() =>
    listing.value.owner === deps.known?.value ? listing.value.rows : []
  )
  let listGeneration = 0
  const pending = signal(0)
  const run = async <T>(work: () => Promise<T>): Promise<T> => {
    pending.value += 1
    try {
      return await work()
    } finally {
      pending.value -= 1
    }
  }
  const { operations } = deps
  return {
    projects,
    pending,
    listProjects: (directory: string) =>
      run(async () => {
        const known = deps.known?.peek()
        const generation = ++listGeneration
        const { readKnownProjects } = await import(
          '@src/lib/projectLibraries/directoryScanner'
        )
        const result = await readKnownProjects({
          known: known ?? { inDirectory: async () => [] },
          fileOperations: operations,
          projectDirectoryPath: directory,
        })
        if (known !== deps.known?.peek()) return []
        if (generation === listGeneration)
          listing.value = { owner: known, rows: result }
        return result
      }),
    createProject: (options: CreateProjectOptions) =>
      run(async () => {
        const known = deps.known?.peek()
        const { createProjectInLocalDirectory } = await import(
          '@src/lib/projectLibraries/operations'
        )
        const project = await createProjectInLocalDirectory({
          fileOperations: operations,
          projectDirectoryPath: options.directory,
          requestedProjectName: options.name,
          requestedProjectTitle: options.title ?? options.name,
          wasmInstancePromise: deps.wasm(),
          initialProject: options.initialProject,
        })
        await known?.remember([project.path]).catch(reportRejection)
        return project
      }),
    renameProject: (path: string, title: string) =>
      run(async () => {
        const { writeProjectTitleToProjectToml } = await import(
          '@src/lib/desktop'
        )
        await writeProjectTitleToProjectToml(operations, path, title)
        return { path, title }
      }),
    duplicateProject: (
      project: Project,
      title: string,
      editor?: { path: string; contents: string }
    ) =>
      run(async () => {
        const known = deps.known?.peek()
        const { duplicateProjectInDirectory } = await import(
          '@src/lib/projectDuplication'
        )
        const result = await duplicateProjectInDirectory({
          fileOperations: operations,
          source: {
            path: project.path,
            directoryName: project.name,
            displayName: title,
          },
          projectDirectoryPath: fsZds.dirname(project.path),
          requestedProjectTitle: title,
          currentFilePath: editor?.path,
          currentFileContents: editor?.contents,
          wasmInstance: await deps.wasm(),
        })
        const path = fsZds.join(fsZds.dirname(project.path), result.name)
        await known?.remember([path]).catch(reportRejection)
        return { ...result, path }
      }),
    deleteProject: (path: string) =>
      run(async () => {
        const known = deps.known?.peek()
        await operations.remove(path)
        await known?.forget(path).catch(reportRejection)
      }),
    writeFiles: (
      root: string,
      files: readonly { path: string; contents: FileContents }[],
      options: {
        overwrite?: boolean
        onProgress?: WriteProgress
      } = {}
    ) => {
      const owned = files.map((file) => ({
        ...file,
        contents:
          typeof file.contents === 'string'
            ? file.contents
            : new Uint8Array(file.contents),
      }))
      return run(async () => {
        const known = deps.known?.peek()
        for (const file of owned) {
          if (!getRelativePathIfContained(root, fsZds.resolve(root, file.path)))
            return Promise.reject(
              new Error('File edit is outside its project.')
            )
        }
        const work = async (operations: FileOperationsRegistryService) => {
          for (const file of owned)
            await assertProjectPathWithoutSymlinks(
              operations,
              root,
              fsZds.resolve(root, file.path)
            )
          const paths = await writeProjectFiles(
            operations,
            owned.map((file) => ({
              ...file,
              path: fsZds.resolve(root, file.path),
            })),
            options.overwrite ?? false,
            options.onProgress
          )
          if (paths.length) {
            const { ensureProjectTomlTitle } = await import('@src/lib/desktop')
            await ensureProjectTomlTitle({
              fileOperations: operations,
              projectPath: root,
              title: fsZds.basename(root),
              defaultFile: fsZds.relative(root, paths[0]),
            })
          }
          return paths
        }
        const paths = await (deps.batch
          ? deps.batch(root, work)
          : work(operations))
        if (paths.length && !mountedCloudPath(root))
          await known?.remember([root]).catch(reportRejection)
        return paths
      })
    },
    applyEdits: (
      root: string,
      edits: readonly ProjectFileEdit[],
      onProgress?: WriteProgress
    ) => {
      // Snapshot inputs before queuing or yielding to asynchronous work.
      const owned = edits.map((edit) => ({
        ...edit,
        contents:
          edit.contents instanceof Uint8Array
            ? new Uint8Array(edit.contents)
            : edit.contents,
      }))
      return run(async () => {
        const work = async (operations: FileOperationsRegistryService) => {
          for (const edit of owned) {
            const relative = getRelativePathIfContained(root, edit.path)
            if (relative === '') {
              return Promise.reject(
                new Error('File edit must target a file inside its project.')
              )
            }
            if (relative === undefined) {
              return Promise.reject(
                new Error('File edit is outside its project.')
              )
            }
          }
          for (const edit of owned)
            await assertProjectPathWithoutSymlinks(operations, root, edit.path)
          const writes = owned.flatMap(({ path, contents }) =>
            contents === null ? [] : [{ path, contents }]
          )
          await writeProjectFiles(operations, writes, true, onProgress)
          // Delete only after all creates and writes have succeeded.
          for (const edit of owned) {
            if (edit.contents === null) await operations.remove(edit.path)
          }
        }
        if (deps.batch) await deps.batch(root, work)
        else await work(operations)
      })
    },
  }
}

export type ProjectOperationsService = ReturnType<
  typeof createProjectOperations
>
