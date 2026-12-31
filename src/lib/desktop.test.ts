import { tmpdir } from 'node:os'
import { PROJECT_SETTINGS_FILE_NAME } from '@src/lib/constants'
import {
  createNewProjectDirectory,
  getProjectInfo,
  overwriteProjectTomlWithNewSettings,
} from '@src/lib/desktop'
import { createFileOperationsScheduler } from '@src/lib/fileSystem/scheduler'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import fsZds, { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { createMemoryFileSystem } from '@src/lib/fs-zds/memory'
import {
  homeProjectOpenTarget,
  recentProjectHref,
} from '@src/lib/homeProjects/openTarget'
import { normalizeLibraryPath } from '@src/lib/projectLibraries'
import { readProjectsFromProjectDirectory } from '@src/lib/projectLibraries/directoryScanner'
import { projectLibraryRealizationFromProject } from '@src/lib/projectLibraries/realizations'
import { readProject } from '@src/lib/projectSession/next/utils'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { combineHomeProjectEntryContributions } from '@src/registry/contracts/homeProjects'
import { combineProjectLibraryRealizationContributions } from '@src/registry/contracts/projectLibraries'
import { deriveHomeProjectEntryContributions } from '@src/registry/extensions/homeProjects'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

const createdProjectDirectoryPaths: string[] = []
const wasmInstance = {
  change_default_units: vi.fn((kcl: string, len: string) => {
    const defaultLengthUnit = JSON.parse(len)
    return `@settings(defaultLengthUnit = ${defaultLengthUnit})\n\n${kcl}`
  }),
  change_kcl_version: vi.fn((kcl: string, versionString: string) => {
    const version = JSON.parse(versionString)
    return `@settings(kclVersion = ${version})\n\n${kcl}`
  }),
} as unknown as ModuleType

beforeAll(async () => {
  await moduleFsViaModuleImport({
    type: StorageName.NodeFS,
    options: {},
  })
})

const createTempDirectoryPath = () =>
  fsZds.join(tmpdir(), `create-project-${crypto.randomUUID()}`)

it('discovers a Play-only project without inventing a KCL entrypoint', async () => {
  const memory = createMemoryFileSystem(fsZds)
  const scheduler = createFileOperationsScheduler(memory)
  const library = fsZds.resolve('projects')
  const repo = (name: string) =>
    fsZds.join(library, name, '.zoo', 'playground', 'world.git')
  const wasm = { default_app_settings: () => ({}) } as unknown as ModuleType
  try {
    await memory.mkdir(repo('lake'), { recursive: true })
    await memory.writeFile(
      fsZds.join(repo('lake'), 'HEAD'),
      new TextEncoder().encode('ref: refs/heads/main\n')
    )
    await memory.mkdir(repo('incomplete'), { recursive: true })
    await memory.mkdir(fsZds.join(repo('folder'), 'HEAD'), { recursive: true })
    await memory.mkdir(fsZds.join(library, 'empty'))
    const projects = await readProjectsFromProjectDirectory({
      fileOperations: scheduler.operations,
      projectDirectoryPath: library,
      wasmInstancePromise: Promise.resolve(wasm),
    })
    expect(projects).toMatchObject([
      {
        name: 'lake',
        playOnly: true,
        defaultWorkspace: 'playground',
        kcl_file_count: 0,
        default_file: '',
        children: [],
      },
    ])
    const opened = await getProjectInfo(
      scheduler.operations,
      projects[0].path,
      wasm,
      { createMissingEntrypoint: true }
    )
    expect(opened.default_file).toBe('')
    expect(await memory.readdir(opened.path)).toEqual(['.zoo'])

    const readDirectory = vi.spyOn(scheduler.operations, 'readDirectory')
    const showAll = {
      default_app_settings: () => ({
        settings: { app: { show_all_files: true } },
      }),
    } as unknown as ModuleType
    const visible = await getProjectInfo(
      scheduler.operations,
      opened.path,
      showAll
    )
    const session = await readProject(scheduler.operations, opened.path)
    for (const tree of [visible, session.contents]) {
      expect(tree.children).toMatchObject([{ name: '.zoo', children: [] }])
    }
    expect(readDirectory).not.toHaveBeenCalledWith(fsZds.dirname(repo('lake')))
  } finally {
    await scheduler.dispose()
  }
})

it('opens an opted-in Play source project without history, play.json, or KCL', async () => {
  const memory = createMemoryFileSystem(fsZds)
  const scheduler = createFileOperationsScheduler(memory)
  const files = scheduler.operations
  const library = fsZds.resolve('projects')
  const path = fsZds.join(library, 'lake')
  const source = fsZds.join(path, 'play', 'game.ts')
  const wasm = { default_app_settings: () => ({}) } as unknown as ModuleType
  try {
    await memory.mkdir(fsZds.dirname(source), { recursive: true })
    await memory.writeFile(source, new Uint8Array())
    expect((await getProjectInfo(files, path, wasm)).playOnly).toBeUndefined()
    await memory.writeFile(
      fsZds.join(path, PROJECT_SETTINGS_FILE_NAME),
      new TextEncoder().encode('default_workspace = "playground"')
    )
    const read = vi.spyOn(files, 'readFile')
    const stat = vi.spyOn(files, 'stat')
    const [project] = await readProjectsFromProjectDirectory({
      fileOperations: files,
      projectDirectoryPath: library,
      wasmInstancePromise: Promise.resolve(wasm),
    })
    expect(project).toMatchObject({
      playOnly: true,
      defaultWorkspace: 'playground',
      default_file: '',
    })
    expect(stat.mock.calls.map(([file]) => file)).not.toContain(
      fsZds.join(path, '.zoo')
    )
    expect(stat).toHaveBeenCalledWith(source, { followSymlinks: false })
    const reopened = await getProjectInfo(files, project.path, wasm, {
      createMissingEntrypoint: true,
    })
    expect(reopened.default_file).toBe('')
    const session = await readProject(files, path)
    expect(session.metadata.defaultFile).toBeUndefined()
    expect(read.mock.calls.map(([file]) => file)).not.toContain(source)
    expect(await memory.readdir(path)).toEqual(['play', 'project.toml'])
  } finally {
    await scheduler.dispose()
  }
})

it('only probes a KCL project for Play when project.toml opts in', async () => {
  const memory = createMemoryFileSystem(fsZds)
  const scheduler = createFileOperationsScheduler(memory)
  const stat = vi.spyOn(scheduler.operations, 'stat')
  const path = fsZds.resolve('projects', 'warehouse')
  const main = fsZds.join(path, 'main.kcl')
  const artifacts = fsZds.join(path, '.zoo')
  const repo = fsZds.join(artifacts, 'playground', 'world.git')
  const writeToml = (text: string) =>
    memory.writeFile(
      fsZds.join(path, PROJECT_SETTINGS_FILE_NAME),
      new TextEncoder().encode(text)
    )
  const wasm = { default_app_settings: () => ({}) } as unknown as ModuleType
  const inspect = () => getProjectInfo(scheduler.operations, path, wasm)
  try {
    await memory.mkdir(repo, { recursive: true })
    await memory.writeFile(main, new Uint8Array())
    await writeToml('default_file = "main.kcl"')
    expect((await inspect()).defaultWorkspace).toBeUndefined()
    await writeToml('default_workspace = "other"')
    expect((await inspect()).defaultWorkspace).toBeUndefined()
    expect(stat.mock.calls.map(([target]) => target)).not.toContain(artifacts)

    await writeToml(
      'default_file = "main.kcl"\ndefault_workspace = "playground"'
    )
    expect((await inspect()).defaultWorkspace).toBeUndefined()
    await memory.writeFile(
      fsZds.join(repo, 'HEAD'),
      new TextEncoder().encode('ref: refs/heads/main\n')
    )
    expect((await inspect()).defaultWorkspace).toBe('playground')
    await memory.rm(artifacts, { recursive: true, force: true })
    await memory.mkdir(fsZds.join(path, 'play'))
    await memory.writeFile(
      fsZds.join(path, 'play', 'play.json'),
      new Uint8Array()
    )
    expect((await inspect()).defaultWorkspace).toBeUndefined()
    await memory.writeFile(
      fsZds.join(path, 'play', 'game.ts'),
      new Uint8Array()
    )
    const project = await inspect()
    expect(project.default_file).toBe(main)
    expect(project.playOnly).toBeUndefined()
    const realizations = combineProjectLibraryRealizationContributions([
      projectLibraryRealizationFromProject(project),
    ])
    const [entry] = combineHomeProjectEntryContributions(
      deriveHomeProjectEntryContributions({ realizations })
    )
    const href = `/local/${encodeURIComponent(normalizeLibraryPath(path))}`
    const navigate = vi.fn()
    const target = homeProjectOpenTarget(
      entry,
      { canOpen: () => true },
      navigate
    )
    if (target?.kind !== 'workspace') throw new Error('Expected workspace link')
    await target.open()
    expect(navigate).toHaveBeenCalledExactlyOnceWith(
      `${href}?workspace=playground&scope=project`
    )
    expect(recentProjectHref(entry, 'design')).toBe(`${href}?workspace=design`)
  } finally {
    await scheduler.dispose()
  }
})

describe('createNewProjectDirectory', () => {
  afterEach(async () => {
    vi.restoreAllMocks()
    await Promise.all(
      createdProjectDirectoryPaths.map((projectDirectoryPath) =>
        fsZds.rm(projectDirectoryPath, { recursive: true, force: true })
      )
    )
    createdProjectDirectoryPaths.length = 0
  })

  it('creates project.toml title metadata for new projects', async () => {
    const projectDirectoryPath = createTempDirectoryPath()
    createdProjectDirectoryPaths.push(projectDirectoryPath)

    const project = await createNewProjectDirectory(
      testFileOperations,
      'Human Project',
      wasmInstance,
      undefined,
      {
        settings: {
          project: {
            directory: projectDirectoryPath,
          },
        },
      }
    )

    const projectToml = await fsZds.readFile(
      fsZds.join(project.path, PROJECT_SETTINGS_FILE_NAME),
      { encoding: 'utf-8' }
    )

    expect(project.title).toBe('Human Project')
    expect(projectToml).toContain('default_file = "main.kcl"')
    expect(projectToml).toContain('title = "Human Project"')
  })

  it('can create project directories with separate project titles', async () => {
    const projectDirectoryPath = createTempDirectoryPath()
    createdProjectDirectoryPaths.push(projectDirectoryPath)

    const project = await createNewProjectDirectory(
      testFileOperations,
      'human-project',
      wasmInstance,
      undefined,
      {
        settings: {
          project: {
            directory: projectDirectoryPath,
          },
        },
      },
      undefined,
      undefined,
      'Human Project'
    )

    const projectToml = await fsZds.readFile(
      fsZds.join(project.path, PROJECT_SETTINGS_FILE_NAME),
      { encoding: 'utf-8' }
    )

    expect(project.name).toBe('human-project')
    expect(project.title).toBe('Human Project')
    expect(projectToml).toContain('title = "Human Project"')
  })

  it('uses the default directory library when creating new projects from settings', async () => {
    const projectDirectoryPath = createTempDirectoryPath()
    const legacyProjectDirectoryPath = createTempDirectoryPath()
    createdProjectDirectoryPaths.push(projectDirectoryPath)
    createdProjectDirectoryPaths.push(legacyProjectDirectoryPath)

    const project = await createNewProjectDirectory(
      testFileOperations,
      'library-project',
      wasmInstance,
      undefined,
      {
        settings: {
          app: {
            libraries: [
              {
                title: 'Projects',
                path: projectDirectoryPath,
                type: 'directory',
              },
            ],
          },
          project: {
            directory: legacyProjectDirectoryPath,
          },
        },
      }
    )

    expect(project.path).toBe(
      fsZds.join(projectDirectoryPath, 'library-project')
    )
  })

  it('treats serialized ENOENT strings as missing project.toml metadata', async () => {
    const projectDirectoryPath = createTempDirectoryPath()
    createdProjectDirectoryPaths.push(projectDirectoryPath)
    await fsZds.mkdir(fsZds.join(projectDirectoryPath, 'Serialized ENOENT'), {
      recursive: true,
    })

    const originalReadFile = fsZds.readFile
    let hasThrownSerializedEnoent = false
    fsZds.readFile = (async (filePath: string, options?: unknown) => {
      if (
        !hasThrownSerializedEnoent &&
        fsZds.basename(filePath) === PROJECT_SETTINGS_FILE_NAME
      ) {
        hasThrownSerializedEnoent = true
        return Promise.reject(
          `ENOENT: no such file or directory, open '${filePath}'`
        )
      }

      return originalReadFile(filePath, options as never)
    }) as typeof fsZds.readFile

    try {
      const project = await createNewProjectDirectory(
        testFileOperations,
        'Serialized ENOENT',
        wasmInstance,
        undefined,
        {
          settings: {
            project: {
              directory: projectDirectoryPath,
            },
          },
        }
      )

      const projectToml = await fsZds.readFile(
        fsZds.join(project.path, PROJECT_SETTINGS_FILE_NAME),
        { encoding: 'utf-8' }
      )

      expect(hasThrownSerializedEnoent).toBe(true)
      expect(project.title).toBe('Serialized ENOENT')
      expect(projectToml).toContain('title = "Serialized ENOENT"')
    } finally {
      fsZds.readFile = originalReadFile
    }
  })

  it('treats Electron ENOENT errors as missing project.toml metadata', async () => {
    const projectDirectoryPath = createTempDirectoryPath()
    createdProjectDirectoryPaths.push(projectDirectoryPath)
    await fsZds.mkdir(fsZds.join(projectDirectoryPath, 'Electron ENOENT'), {
      recursive: true,
    })

    const originalReadFile = fsZds.readFile
    let hasThrownElectronEnoent = false
    fsZds.readFile = (async (filePath: string, options?: unknown) => {
      if (
        !hasThrownElectronEnoent &&
        fsZds.basename(filePath) === PROJECT_SETTINGS_FILE_NAME
      ) {
        hasThrownElectronEnoent = true
        return Promise.reject(
          new Error(`ENOENT: no such file or directory, open '${filePath}'`)
        )
      }

      return originalReadFile(filePath, options as never)
    }) as typeof fsZds.readFile

    try {
      const project = await createNewProjectDirectory(
        testFileOperations,
        'Electron ENOENT',
        wasmInstance,
        undefined,
        {
          settings: {
            project: {
              directory: projectDirectoryPath,
            },
          },
        }
      )

      const projectToml = await fsZds.readFile(
        fsZds.join(project.path, PROJECT_SETTINGS_FILE_NAME),
        { encoding: 'utf-8' }
      )

      expect(hasThrownElectronEnoent).toBe(true)
      expect(project.title).toBe('Electron ENOENT')
      expect(projectToml).toContain('title = "Electron ENOENT"')
    } finally {
      fsZds.readFile = originalReadFile
    }
  })

  it('does not read project.toml before writing metadata for newly created project directories', async () => {
    const projectDirectoryPath = createTempDirectoryPath()
    createdProjectDirectoryPaths.push(projectDirectoryPath)

    const originalReadFile = fsZds.readFile
    let attemptedProjectTomlRead = false
    fsZds.readFile = (async (filePath: string, options?: unknown) => {
      if (fsZds.basename(filePath) === PROJECT_SETTINGS_FILE_NAME) {
        attemptedProjectTomlRead = true
        return Promise.reject(
          new Error(`UNKNOWN: unknown error, open '${filePath}'`)
        )
      }

      return originalReadFile(filePath, options as never)
    }) as typeof fsZds.readFile

    let projectPath = ''
    try {
      const project = await createNewProjectDirectory(
        testFileOperations,
        'Windows Dropbox',
        wasmInstance,
        undefined,
        {
          settings: {
            project: {
              directory: projectDirectoryPath,
            },
          },
        }
      )
      projectPath = project.path

      expect(attemptedProjectTomlRead).toBe(false)
      expect(project.title).toBe('Windows Dropbox')
    } finally {
      fsZds.readFile = originalReadFile
    }

    const projectToml = await fsZds.readFile(
      fsZds.join(projectPath, PROJECT_SETTINGS_FILE_NAME),
      { encoding: 'utf-8' }
    )

    expect(projectToml).toContain('title = "Windows Dropbox"')
  })

  it('preserves project metadata and skips unchanged project settings writes', async () => {
    const projectDirectoryPath = createTempDirectoryPath()
    const projectPath = fsZds.join(projectDirectoryPath, 'test-1')
    createdProjectDirectoryPaths.push(projectDirectoryPath)

    await fsZds.mkdir(projectPath, { recursive: true })
    await fsZds.writeFile(
      fsZds.join(projectPath, PROJECT_SETTINGS_FILE_NAME),
      new TextEncoder().encode(
        'title = "Test-1"\ndefault_file = "main.kcl"\n\n[cloud."dev.zoo.dev"]\nproject_id = "project-123"\n\n[settings.meta]\nid = "old-settings-id"\n'
      )
    )

    const writeFile = vi.spyOn(testFileOperations, 'writeFile')
    await overwriteProjectTomlWithNewSettings(
      testFileOperations,
      projectPath,
      '[settings.meta]\nid = "new-settings-id"\n'
    )

    const projectToml = await fsZds.readFile(
      fsZds.join(projectPath, PROJECT_SETTINGS_FILE_NAME),
      { encoding: 'utf-8' }
    )

    expect(projectToml).toContain('title = "Test-1"')
    expect(projectToml).toContain('default_file = "main.kcl"')
    expect(projectToml).toContain('[cloud."dev.zoo.dev"]')
    expect(projectToml).toContain('project_id = "project-123"')
    expect(projectToml).toContain('id = "new-settings-id"')
    expect(projectToml).not.toContain('old-settings-id')

    expect(writeFile).toHaveBeenCalledTimes(1)

    writeFile.mockClear()
    await overwriteProjectTomlWithNewSettings(
      testFileOperations,
      projectPath,
      '[settings.meta]\nid = "new-settings-id"\n'
    )
    expect(writeFile).not.toHaveBeenCalled()
  })
})
