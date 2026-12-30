import { type ReadonlySignal, signal } from '@preact/signals-core'
import { isCodeTheSame, normalizeLineEndings } from '@src/lib/codeEditor'
import { ensureDirectory } from '@src/lib/fileSystem/ensureDirectory'
import { assertProjectPathWithoutSymlinks } from '@src/lib/fileSystem/projectPath'
import { getRelativePathIfContained } from '@src/lib/paths'
import fsZds from '@src/lib/fs-zds'
import type { Project } from '@src/lib/project'
import type { ProjectLibraryInitialProject } from '@src/lib/projectLibraries'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import {
  FileNotFound,
  type FileContents,
} from '@src/lib/fileSystem/fileOperations'
import { readTextFile } from '@src/lib/fileSystem/readTextFile'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'

export interface ProjectFileEdit {
  readonly path: string
  /** Null removes the path; bytes and strings create or replace a file. */
  readonly contents: FileContents | null
  /** Accept only these prior versions. Null means missing. */
  readonly expectedContents?: readonly (string | null)[]
}

export class ProjectEditConflict extends Error {
  constructor() {
    super('The file has changed since this edit was made.')
  }
}

export interface CreateProjectOptions {
  readonly directory: string
  readonly name: string
  readonly title?: string
  readonly initialProject?: ProjectLibraryInitialProject
}

export interface ProjectOperationsDependencies {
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
  const projects = signal<readonly Project[]>([])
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
    projects: projects as ReadonlySignal<readonly Project[]>,
    pending,
    listProjects: (directory: string) =>
      run(async () => {
        const { readProjectsFromProjectDirectory } = await import(
          '@src/lib/projectLibraries/directoryScanner'
        )
        const generation = ++listGeneration
        const result = await readProjectsFromProjectDirectory({
          fileOperations: operations,
          projectDirectoryPath: directory,
          wasmInstancePromise: deps.wasm(),
        })
        if (generation === listGeneration) projects.value = result
        return result
      }),
    createProject: (options: CreateProjectOptions) =>
      run(async () => {
        const { createProjectInLocalDirectory } = await import(
          '@src/lib/projectLibraries/operations'
        )
        return createProjectInLocalDirectory({
          fileOperations: operations,
          projectDirectoryPath: options.directory,
          requestedProjectName: options.name,
          requestedProjectTitle: options.title ?? options.name,
          wasmInstancePromise: deps.wasm(),
          initialProject: options.initialProject,
        })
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
        return { ...result, path }
      }),
    deleteProject: (path: string) => run(() => operations.remove(path)),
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
        return deps.batch ? deps.batch(root, work) : work(operations)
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
        expectedContents: edit.expectedContents?.slice(),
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
          // Check the whole batch inside the persistence boundary, before
          // changing any paths. A retry may have already saved some files.
          const pendingEdits: ProjectFileEdit[] = []
          for (const edit of owned) {
            if (edit.expectedContents !== undefined) {
              const current = await readTextFile(operations, edit.path).catch(
                (error: unknown) =>
                  error instanceof FileNotFound ? null : Promise.reject(error)
              )
              const matches = (value: FileContents | null) =>
                current === value ||
                (current !== null &&
                  typeof value === 'string' &&
                  isCodeTheSame(current, value))
              if (matches(edit.contents)) continue
              if (!edit.expectedContents.some(matches))
                return Promise.reject(new ProjectEditConflict())
              // Editors submit LF even for files stored with CRLF. Preserve
              // the existing convention when writing the verified text.
              const eol = current?.match(/\r?\n/)?.[0]
              if (eol && typeof edit.contents === 'string') {
                pendingEdits.push({
                  ...edit,
                  contents: normalizeLineEndings(edit.contents, eol),
                })
                continue
              }
            }
            pendingEdits.push(edit)
          }
          const writes = pendingEdits.flatMap(({ path, contents }) =>
            contents === null ? [] : [{ path, contents }]
          )
          await writeProjectFiles(operations, writes, true, onProgress)
          // Delete only after all creates and writes have succeeded.
          for (const edit of pendingEdits) {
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
