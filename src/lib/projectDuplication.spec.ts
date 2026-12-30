import { MAX_PROJECT_NAME_LENGTH } from '@src/lib/constants'
import { getProjectInfo } from '@src/lib/desktop'
import { readTextFile } from '@src/lib/fileSystem/readTextFile'
import fsZds, { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import {
  type DuplicateProjectResult,
  duplicateProjectInDirectory,
} from '@src/lib/projectDuplication'
import { cloneProjectIntoLocalDirectory } from '@src/lib/projectLibraries/operations'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { buildTheWorldNode } from '@src/unitTestUtils'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'

const createdProjectPaths: string[] = []
let wasmInstance: ModuleType

beforeAll(async () => {
  await moduleFsViaModuleImport({
    type: StorageName.NodeFS,
    options: {},
  })
  const { instance } = await buildTheWorldNode()
  wasmInstance = await instance
})

async function makeProject({
  directoryName = 'source-project',
  title = 'Source project',
  mainKcl = 'disk = true',
  projectToml = `title = "${title}"\ndefault_file = "main.kcl"\n`,
}: {
  directoryName?: string
  title?: string
  mainKcl?: string
  projectToml?: string
} = {}) {
  const projectDirectoryPath = `/tmp/duplicate-project-${crypto.randomUUID()}`
  const sourcePath = fsZds.join(projectDirectoryPath, directoryName)
  createdProjectPaths.push(projectDirectoryPath)

  await fsZds.mkdir(sourcePath, { recursive: true })
  await fsZds.writeFile(
    fsZds.join(sourcePath, 'main.kcl'),
    new TextEncoder().encode(mainKcl)
  )
  await fsZds.writeFile(
    fsZds.join(sourcePath, 'project.toml'),
    new TextEncoder().encode(projectToml)
  )

  return {
    directoryName,
    title,
    projectDirectoryPath,
    sourcePath,
  }
}

async function duplicateSourceProject({
  directoryName,
  title,
  projectDirectoryPath,
  sourcePath,
  currentFilePath,
  currentFileContents,
}: Awaited<ReturnType<typeof makeProject>> & {
  currentFilePath?: string | null
  currentFileContents?: string
}) {
  const result = await duplicateProjectInDirectory({
    fileOperations: testFileOperations,
    source: {
      directoryName,
      displayName: title,
      path: sourcePath,
    },
    projectDirectoryPath,
    requestedProjectTitle: title,
    currentFilePath,
    currentFileContents,
    wasmInstance,
  })
  const targetPath = fsZds.join(projectDirectoryPath, result.name)

  return { result, targetPath }
}

async function readText(path: string) {
  return await readTextFile(fsZds, path)
}

describe('local project duplication', () => {
  afterEach(async () => {
    await Promise.all(
      createdProjectPaths.map((projectPath) =>
        fsZds.rm(projectPath, { recursive: true, force: true })
      )
    )
    createdProjectPaths.length = 0
  })

  it.each([
    { length: 254, library: 'same', stemLength: 235, suffix: '-copy' },
    { length: 254, library: 'other', stemLength: 240, suffix: '' },
    { length: 240, library: 'same', stemLength: 240, suffix: '-1' },
  ])(
    'clones a $length-character folder into the $library library',
    async ({ length, library, stemLength, suffix }) => {
      const source = await makeProject({ directoryName: 'a'.repeat(length) })
      const destination =
        library === 'same'
          ? source.projectDirectoryPath + fsZds.sep
          : fsZds.join(source.projectDirectoryPath, 'other')
      await fsZds.mkdir(destination, { recursive: true })
      const { localProjectPath } = await cloneProjectIntoLocalDirectory({
        fileOperations: testFileOperations,
        projectDirectoryPath: destination,
        sourceProjectPath: source.sourcePath,
        sourceProjectName: source.directoryName,
        requestedProjectTitle: source.title,
        wasmInstancePromise: wasmInstance,
      })
      const copy = await getProjectInfo(
        testFileOperations,
        localProjectPath,
        wasmInstance
      )
      expect(copy.title).toBe(source.title + suffix)
      expect(copy.name).toBe('a'.repeat(stemLength) + suffix)
      await expect(readText(copy.default_file)).resolves.toBe('disk = true')
      await expect(
        readText(fsZds.join(source.sourcePath, 'main.kcl'))
      ).resolves.toBe('disk = true')
    }
  )

  it('copies current editor contents without overwriting the source file', async () => {
    const project = await makeProject({
      mainKcl: 'disk = true',
    })

    const { result, targetPath } = await duplicateSourceProject({
      ...project,
      currentFilePath: fsZds.join(project.sourcePath, 'main.kcl'),
      currentFileContents: 'editor = true',
    })

    expect(result).toEqual<DuplicateProjectResult>({
      message:
        'Successfully duplicated "Source project" as "Source project-copy"',
      name: 'source-project-copy',
      title: 'Source project-copy',
    })
    await expect(readText(fsZds.join(targetPath, 'main.kcl'))).resolves.toBe(
      'editor = true'
    )
    await expect(
      readText(fsZds.join(project.sourcePath, 'main.kcl'))
    ).resolves.toBe('disk = true')
  })

  it('shortens only the folder name when duplicating a long title twice', async () => {
    const title = 'A'.repeat(251)
    const project = await makeProject({ title })
    const stem = 'a'.repeat(MAX_PROJECT_NAME_LENGTH - '-copy'.length)

    for (const suffix of ['-copy', '-copy-1']) {
      const { result, targetPath } = await duplicateSourceProject(project)
      expect(result.name).toBe(stem + suffix)
      expect(result.title).toBe(title + suffix)
      await expect(
        readText(fsZds.join(targetPath, 'project.toml'))
      ).resolves.toContain(`title = "${title}${suffix}"`)
    }
  })

  it('keeps duplicated project metadata even when project.toml is the active file', async () => {
    const conversationId = 'b9e0a35a-56b8-4cb4-9c67-afc14bdf820f'
    const project = await makeProject({
      projectToml: `title = "Source project"\ndefault_file = "main.kcl"\n\n[zookeeper."zoo.dev"]\nconversation_ids = ["${conversationId}"]\n`,
    })

    const { targetPath } = await duplicateSourceProject({
      ...project,
      currentFilePath: fsZds.join(project.sourcePath, 'project.toml'),
      currentFileContents: 'title = "Unsaved source metadata edit"\n',
    })

    await expect(
      readText(fsZds.join(targetPath, 'project.toml'))
    ).resolves.toContain('title = "Source project-copy"')
    await expect(
      readText(fsZds.join(targetPath, 'project.toml'))
    ).resolves.not.toContain('Unsaved source metadata edit')
    await expect(
      readText(fsZds.join(targetPath, 'project.toml'))
    ).resolves.not.toContain('zookeeper')
    await expect(
      readText(fsZds.join(project.sourcePath, 'project.toml'))
    ).resolves.toContain(conversationId)
  })
})
