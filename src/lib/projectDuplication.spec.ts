import { readTextFile } from '@src/lib/fileSystem/readTextFile'
import fsZds, { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import {
  type DuplicateProjectResult,
  duplicateProjectInDirectory,
} from '@src/lib/projectDuplication'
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
  mainKcl = 'disk = true',
  projectToml = 'title = "Source project"\ndefault_file = "main.kcl"\n',
}: {
  directoryName?: string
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
    projectDirectoryPath,
    sourcePath,
  }
}

async function duplicateSourceProject({
  directoryName,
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
      displayName: 'Source project',
      path: sourcePath,
    },
    projectDirectoryPath,
    requestedProjectTitle: 'Source project',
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

describe('duplicateProjectInDirectory', () => {
  afterEach(async () => {
    await Promise.all(
      createdProjectPaths.map((projectPath) =>
        fsZds.rm(projectPath, { recursive: true, force: true })
      )
    )
    createdProjectPaths.length = 0
  })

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

  it('duplicates game source and nested CAD files without Play history or open chats', async () => {
    const project = await makeProject({
      projectToml: 'default_workspace = "playground"\n',
    })
    const chat = '.zoo/playground/chats/turn.json'
    for (const name of [
      'play/game.ts',
      '.zoo/thumbnail.png',
      'projects/a/main.kcl',
      chat,
      'projects/a/.zoo/playground/world.git/HEAD',
    ]) {
      const path = fsZds.join(project.sourcePath, name)
      await fsZds.mkdir(fsZds.dirname(path), { recursive: true })
      await testFileOperations.writeFile(path, name)
    }
    const { targetPath } = await duplicateSourceProject({
      ...project,
      currentFilePath: fsZds.join(project.sourcePath, chat),
      currentFileContents: 'private',
    })
    for (const name of [
      'play/game.ts',
      '.zoo/thumbnail.png',
      'projects/a/main.kcl',
    ]) {
      expect(await readText(fsZds.join(targetPath, name))).toBe(name)
    }
    for (const folder of [targetPath, fsZds.join(targetPath, 'projects/a')]) {
      expect(
        await testFileOperations.exists(fsZds.join(folder, '.zoo/playground'))
      ).toBe(false)
    }
    expect(await readText(fsZds.join(project.sourcePath, chat))).toBe(chat)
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
