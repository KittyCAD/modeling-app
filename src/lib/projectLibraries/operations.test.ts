import { tmpdir } from 'node:os'
import { getProjectInfo } from '@src/lib/desktop'
import { readTextFile } from '@src/lib/fileSystem/readTextFile'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import fsZds, { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { createProjectInLocalDirectory } from '@src/lib/projectLibraries/operations'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('@src/lib/wasm_lib_wrapper', () => ({}))

beforeAll(async () => {
  await moduleFsViaModuleImport({
    type: StorageName.NodeFS,
    options: {},
  })
})

describe('createProjectInLocalDirectory', () => {
  it('rejects project names outside the selected library', async () => {
    const testRoot = fsZds.join(
      tmpdir(),
      `shared-project-import-${crypto.randomUUID()}`
    )
    const projectDirectoryPath = fsZds.join(testRoot, 'library')
    await fsZds.mkdir(projectDirectoryPath, { recursive: true })

    try {
      await expect(
        createProjectInLocalDirectory({
          fileOperations: testFileOperations,
          projectDirectoryPath,
          requestedProjectName: '..',
          requestedProjectTitle: 'Unsafe project',
          initialProject: {
            files: [
              {
                requestedFileName: 'main.kcl',
                requestedData: new TextEncoder().encode('x = 1\n'),
              },
            ],
            entrypointFilePath: 'main.kcl',
          },
          wasmInstancePromise: {} as ModuleType,
        })
      ).rejects.toThrow('invalid project directory name')

      await expect(
        fsZds.stat(fsZds.join(testRoot, 'main.kcl'))
      ).rejects.toBeDefined()
      await expect(fsZds.readdir(projectDirectoryPath)).resolves.toEqual([])
    } finally {
      await fsZds.rm(testRoot, { recursive: true, force: true })
    }
  })

  it('imports into a new folder and reopens the configured entrypoint', async () => {
    const libraryPath = fsZds.join(
      tmpdir(),
      `local-project-import-${crypto.randomUUID()}`
    )
    const existingPath = fsZds.join(libraryPath, 'bracket')
    await fsZds.mkdir(existingPath, { recursive: true })
    const existingFile = fsZds.join(existingPath, 'main.kcl')
    await testFileOperations.writeFile(existingFile, 'original')
    const wasmInstance = {
      default_app_settings: () => ({}),
      parse_app_settings: () => ({}),
    } as unknown as ModuleType
    const encoder = new TextEncoder()

    try {
      const project = await createProjectInLocalDirectory({
        fileOperations: testFileOperations,
        projectDirectoryPath: libraryPath,
        requestedProjectName: 'bracket',
        requestedProjectTitle: 'Bracket',
        wasmInstancePromise: wasmInstance,
        initialProject: {
          entrypointFilePath: 'parts/bracket.kcl',
          files: [
            {
              requestedFileName: 'assets/part.step',
              requestedData: new Uint8Array([1, 2, 3]),
            },
            {
              requestedFileName: 'parts/bracket.kcl',
              requestedData: encoder.encode('x = 1\n'),
            },
            {
              requestedFileName: 'main.kcl',
              requestedData: encoder.encode('y = 2\n'),
            },
          ],
        },
      })
      expect(project.path).toBe(fsZds.join(libraryPath, 'bracket-1'))
      expect(await readTextFile(testFileOperations, existingFile)).toBe(
        'original'
      )
      const reopened = await getProjectInfo(
        testFileOperations,
        project.path,
        wasmInstance
      )
      expect(reopened.default_file).toBe(
        fsZds.join(project.path, 'parts', 'bracket.kcl')
      )
      expect(
        await readTextFile(testFileOperations, reopened.default_file)
      ).toBe('x = 1\n')
    } finally {
      await fsZds.rm(libraryPath, { recursive: true, force: true })
    }
  })
})
