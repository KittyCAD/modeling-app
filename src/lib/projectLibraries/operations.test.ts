import { tmpdir } from 'node:os'
import { getProjectInfo } from '@src/lib/desktop'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import fsZds, { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { readProjectImport } from '@src/lib/homeProjects/importProject'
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

  it.each([
    {
      scenario: 'honors the configured entrypoint',
      paths: ['main.kcl', 'parts/bracket.kcl'],
      entrypointFilePath: 'parts/bracket.kcl',
      configured: true,
    },
    {
      scenario: 'opens a game in Play without adding a KCL entrypoint',
      paths: ['play/game.ts'],
      entrypointFilePath: '',
      configured: true,
    },
    {
      scenario: 'skips documentation folders without creating a main.kcl',
      paths: [
        'docs/README.md',
        'projects/assembly/main.kcl',
        'projects/parts/part.kcl',
      ],
      entrypointFilePath: 'projects/assembly/main.kcl',
      configured: false,
    },
  ])(
    'imports and reopens a folder and $scenario',
    async ({ paths, entrypointFilePath, configured }) => {
      const toml = entrypointFilePath
        ? `default_file = "${entrypointFilePath}"`
        : 'default_workspace = "playground"'
      const imported = await readProjectImport({
        kind: 'folder',
        name: 'Bracket',
        files: [...paths, ...(configured ? ['project.toml'] : [])].map(
          (path) => {
            const file = new File(
              [path === 'project.toml' ? toml : 'x = 1\n'],
              fsZds.basename(path)
            )
            Object.defineProperty(file, 'webkitRelativePath', {
              value: `Bracket/${path}`,
            })
            return file
          }
        ),
      })
      if (imported instanceof Error) throw imported
      const libraryPath = fsZds.join(
        tmpdir(),
        `local-project-import-${crypto.randomUUID()}`
      )
      await fsZds.mkdir(libraryPath, { recursive: true })
      const wasmInstance = {
        default_app_settings: () => ({}),
        parse_app_settings: () => ({}),
      } as unknown as ModuleType
      try {
        const project = await createProjectInLocalDirectory({
          fileOperations: testFileOperations,
          projectDirectoryPath: libraryPath,
          requestedProjectName: 'bracket',
          requestedProjectTitle: 'Bracket',
          wasmInstancePromise: wasmInstance,
          initialProject: {
            entrypointFilePath: imported.entrypointFilePath,
            files: imported.files.map(({ relativePath, data }) => ({
              requestedFileName: relativePath,
              requestedData: data,
            })),
          },
        })
        const reopened = await getProjectInfo(
          testFileOperations,
          project.path,
          wasmInstance
        )
        if (entrypointFilePath) {
          expect(reopened.default_file).toBe(
            fsZds.join(project.path, entrypointFilePath)
          )
        } else {
          expect(reopened.defaultWorkspace).toBe('playground')
          expect(reopened.default_file).toBe('')
          expect(await fsZds.readdir(project.path)).not.toContain('main.kcl')
        }
        if (!configured) {
          expect(await fsZds.readdir(fsZds.join(project.path, 'docs'))).toEqual(
            ['README.md']
          )
          expect(await fsZds.readdir(project.path)).not.toContain('main.kcl')
        }
      } finally {
        await fsZds.rm(libraryPath, { recursive: true, force: true })
      }
    }
  )
})
