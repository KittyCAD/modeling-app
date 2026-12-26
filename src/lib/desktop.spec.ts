import { posix } from 'node:path'
import type { Configuration } from '@rust/kcl-lib/bindings/Configuration'
import type { EnvironmentConfiguration } from '@src/lib/constants'
import {
  getEnvironmentConfigurationPath,
  getEnvironmentFilePath,
  getDefaultKclFileForDir,
  getProjectInfo,
  listProjects,
  writeEnvironmentFile,
  writeTelemetryFile,
  writeRawTelemetryFile,
  writeEnvironmentConfigurationToken,
  writeEnvironmentConfigurationKittycadWebSocketUrl,
  writeEnvironmentConfigurationZookeeperWebSocketUrl,
  readEnvironmentConfigurationApiSubdomain,
  writeEnvironmentConfigurationApiSubdomain,
  readEnvironmentConfigurationFile,
  readEnvironmentConfigurationToken,
  readEnvironmentFile,
} from '@src/lib/desktop'
import { projectPaneData } from '@src/lib/projectSession/next/projectPaneData'
import {
  getProjectContents,
  readProject,
} from '@src/lib/projectSession/next/utils'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { fsZdsConstants } from '@src/lib/fs-zds/constants'
import { FileAlreadyExists } from '@src/lib/fileSystem/fileOperations'
import { webSafeJoin, webSafePathSplit } from '@src/lib/paths'
import type { DeepPartial } from '@src/lib/types'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import { buildTheWorldNode } from '@src/unitTestUtils'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const { mockElectron } = vi.hoisted(() => {
  // Mock the electron window global
  const mockElectron = {
    readdir: vi.fn(),
    access: vi.fn(),
    getPath: vi.fn(),
    cp: vi.fn(),
    rm: vi.fn(),
    mkdir: vi.fn(),
    rename: vi.fn(),
    path: {
      join: vi.fn(),
      resolve: vi.fn(),
      relative: vi.fn(),
      extname: vi.fn(),
      sep: '/',
      basename: vi.fn(),
      dirname: vi.fn(),
    },
    stat: vi.fn(),
    statIsDirectory: vi.fn(),
    exists: vi.fn(),
    writeFile: vi.fn(),
    readFile: vi.fn(),
    platform: 'linux',
    os: {
      isMac: false,
      isWindows: false,
      isLinux: true,
    },
    process: {
      env: {},
    },
    kittycad: vi.fn(),
    canReadWriteDirectory: vi.fn(),
    getAppTestProperty: vi.fn(),
    packageJson: {
      name: '',
    },
  }

  vi.stubGlobal('window', {
    electron: mockElectron,
    localStorage: {
      getItem: (key: string) => undefined,
    },
  })

  return { mockElectron }
})

beforeAll(async () => {
  await moduleFsViaModuleImport({
    type: StorageName.ElectronFS,
    options: {},
  })
})

describe('desktop utilities', () => {
  const mockConfig: DeepPartial<Configuration> = {
    settings: {
      project: {
        directory: '/test/projects',
      },
    },
  }

  const TEST_PROJECTS_CLEARED: string[] = []
  const TEST_PROJECTS_DEFAULT: string[] = [
    '.hidden-project',
    'valid-project',
    '.git',
    'project-without-kcl-files',
    'another-valid-project',
  ]

  const mockFileSystem: { [key: string]: string[] } = {
    '/test/projects': TEST_PROJECTS_DEFAULT,
    '/test/projects/valid-project': [
      'file1.kcl',
      'file2.stp',
      'notes.txt',
      'project.toml',
      'settings.toml',
      'boot.txt',
      'raw-metrics.txt',
      'environment.txt',
      '.gitignore',
      'file3.kcl',
      '.hidden-dir',
      '.zoo',
      'directory1',
      'dist',
    ],
    '/test/projects/valid-project/.hidden-dir': ['secret.txt'],
    '/test/projects/valid-project/.zoo': ['.gitignore', 'thumbnail.png'],
    '/test/projects/valid-project/directory1': [],
    '/test/projects/valid-project/dist': ['ignored.kcl'],
    '/test/projects/project-without-kcl-files': ['file3.glb'],
    '/test/projects/another-valid-project': [
      'a.KCL',
      'file.kcl.bak',
      'file4.KCL',
      'directory3',
    ],
    '/test/projects/another-valid-project/a.KCL': [],
    '/test/projects/another-valid-project/directory3': [],
  }

  const testFileOperations = {
    stat: async (path: string) => {
      const stat = await mockElectron.stat(path)
      return {
        kind: path in mockFileSystem ? 'directory' : 'file',
        device: 0,
        inode: 0,
        size: stat.size,
        accessedAt: stat.atimeMs,
        modifiedAt: stat.mtimeMs,
        changedAt: stat.ctimeMs,
        createdAt: stat.birthtimeMs ?? stat.ctimeMs,
      }
    },
    canReadWrite: async (path: string) =>
      (await mockElectron.canReadWriteDirectory(path)).value,
    exists: mockElectron.exists,
    readDirectory: mockElectron.readdir,
    readFile: async (path: string) =>
      new TextEncoder().encode(await mockElectron.readFile(path)),
    writeFile: mockElectron.writeFile,
    createFile: async (path: string, contents: string | Uint8Array) => {
      try {
        await mockElectron.writeFile(
          path,
          typeof contents === 'string'
            ? new TextEncoder().encode(contents)
            : new Uint8Array(contents),
          { flag: 'wx' }
        )
      } catch (cause) {
        if (cause === 'EEXIST') {
          throw new FileAlreadyExists({
            operation: 'create-file',
            path,
            cause,
            message: `Unable to create-file ${path}`,
          })
        }
        throw cause
      }
    },
  } as unknown as FileOperationsRegistryService

  beforeEach(() => {
    vi.clearAllMocks()

    // Setup default mock implementations
    mockElectron.path.join.mockImplementation((...parts: string[]) =>
      webSafeJoin(parts)
    )
    mockElectron.path.basename.mockImplementation((path: string) =>
      // The tests is hard coded to / so webSafe is defaulted to /
      webSafePathSplit(path).pop()
    )
    mockElectron.path.dirname.mockImplementation((path: string) =>
      // The tests is hard coded to / so webSafe is defaulted to /
      webSafeJoin(webSafePathSplit(path).slice(0, -1))
    )
    mockElectron.path.relative.mockImplementation(
      (from: string, to: string) => {
        const fromParts = webSafePathSplit(from)
        const toParts = webSafePathSplit(to)
        let sharedPrefixLength = 0
        while (
          sharedPrefixLength < fromParts.length &&
          sharedPrefixLength < toParts.length &&
          fromParts[sharedPrefixLength] === toParts[sharedPrefixLength]
        ) {
          sharedPrefixLength += 1
        }
        const up = fromParts.slice(sharedPrefixLength).map(() => '..')
        const down = toParts.slice(sharedPrefixLength)
        const relativePath = webSafeJoin([...up, ...down])
        return relativePath === '' ? '.' : relativePath
      }
    )

    // Mock readdir to return the entries for the given path
    mockElectron.readdir.mockImplementation(async (path: string) => {
      return mockFileSystem[path] || []
    })

    mockElectron.canReadWriteDirectory.mockImplementation(
      async (path: string) => {
        return { value: path in mockFileSystem, error: undefined }
      }
    )

    // Mock stat to always resolve with dummy metadata
    mockElectron.stat.mockImplementation(async (path: string) => {
      if (path in mockFileSystem) {
        return {
          mtimeMs: 123,
          atimeMs: 456,
          ctimeMs: 789,
          size: 100,
          mode: fsZdsConstants.S_IFDIR,
        }
      } else {
        return {
          mtimeMs: 123,
          atimeMs: 456,
          ctimeMs: 789,
          size: 100,
          mode: 0o666,
        }
      }
    })

    mockElectron.exists.mockResolvedValue(true)
    mockElectron.readFile.mockImplementation(async (path: string) => {
      if (path === '/test/projects/valid-project/.gitignore') {
        return 'dist\nnotes.txt\n'
      }
      if (path === '/test/projects/valid-project/.zoo/.gitignore') {
        return '*\n'
      }

      return ''
    })
    mockElectron.writeFile.mockResolvedValue(undefined)
    mockElectron.getPath.mockResolvedValue('/appData')
    mockElectron.kittycad.mockResolvedValue({})
  })

  describe('listProjects', () => {
    it('does not create an entrypoint during read-only project discovery', async () => {
      const { instance } = await buildTheWorldNode()
      const projectPath = '/test/projects/project-without-kcl-files'
      const originalStat = mockElectron.stat.getMockImplementation()!
      mockElectron.stat.mockImplementation((path: string) =>
        path === `${projectPath}/main.kcl`
          ? Promise.reject('ENOENT')
          : originalStat(path)
      )
      await getDefaultKclFileForDir(
        testFileOperations,
        projectPath,
        {
          name: 'empty',
          path: projectPath,
          children: [],
          metadata: null,
        },
        await instance,
        false
      )
      expect(mockElectron.writeFile).not.toHaveBeenCalled()
    })

    it('prefers folder.kcl/part.kcl over a top-level .KCL fallback', async () => {
      const { instance } = await buildTheWorldNode()
      const projectPath = '/test/projects/project-without-kcl-files'
      const folder = `${projectPath}/folder.kcl`
      const nested = `${folder}/part.kcl`
      const originalStat = mockElectron.stat.getMockImplementation()!
      mockElectron.stat.mockImplementation((path: string) =>
        path.endsWith('/main.kcl')
          ? Promise.reject('ENOENT')
          : originalStat(path === folder ? projectPath : path)
      )
      await expect(
        getDefaultKclFileForDir(
          {
            ...testFileOperations,
            stat: (path) =>
              testFileOperations.stat(path === folder ? projectPath : path),
          },
          projectPath,
          {
            name: 'project-without-kcl-files',
            path: projectPath,
            children: [
              {
                name: 'other.KCL',
                path: `${projectPath}/other.KCL`,
                children: null,
              },
              {
                name: 'folder.kcl',
                path: folder,
                children: [{ name: 'part.kcl', path: nested, children: null }],
              },
            ],
          },
          await instance
        )
      ).resolves.toBe(nested)
    })

    it.each(['main.kcl', 'part.kcl', 'part.KcL', undefined])(
      'selects the entrypoint after checking all folders (nested KCL: %s)',
      async (nestedFileName) => {
        const { instance } = await buildTheWorldNode()
        const projectPath = '/test/projects/project-without-kcl-files'
        const rootMain = `${projectPath}/main.kcl`
        const docs = `${projectPath}/docs`
        const projects = `${projectPath}/projects`
        const nestedFile = nestedFileName && `${projects}/${nestedFileName}`
        const operations = {
          ...testFileOperations,
          stat: (path: string) =>
            path.endsWith('/main.kcl') && path !== nestedFile
              ? Promise.reject('ENOENT')
              : testFileOperations.stat(path === docs ? projectPath : path),
        }
        await expect(
          getDefaultKclFileForDir(
            operations,
            projectPath,
            {
              name: 'project-without-kcl-files',
              path: projectPath,
              children: [
                {
                  name: 'docs',
                  path: docs,
                  children: [
                    {
                      name: 'README.md',
                      path: `${docs}/README.md`,
                      children: null,
                    },
                  ],
                },
                {
                  name: 'projects',
                  path: projects,
                  children:
                    nestedFileName && nestedFile
                      ? [
                          {
                            name: nestedFileName,
                            path: nestedFile,
                            children: null,
                          },
                        ]
                      : [],
                },
              ],
            },
            await instance
          )
        ).resolves.toBe(nestedFile ?? rootMain)
        if (nestedFile) {
          expect(mockElectron.writeFile).not.toHaveBeenCalled()
        } else {
          expect(mockElectron.writeFile).toHaveBeenCalledExactlyOnceWith(
            rootMain,
            expect.any(Uint8Array),
            { flag: 'wx' }
          )
        }
      }
    )

    it('preserves main.kcl created after discovery observed an empty project', async () => {
      const { instance } = await buildTheWorldNode()
      const projectPath = '/test/projects/project-without-kcl-files'
      const mainPath = `${projectPath}/main.kcl`
      const originalStat = mockElectron.stat.getMockImplementation()!
      let fileExists = false
      mockElectron.stat.mockImplementation((path: string) =>
        path === mainPath && !fileExists
          ? Promise.reject('ENOENT')
          : originalStat(path)
      )

      // An import can publish its source after discovery's stat but before
      // the default-file write. Model the filesystem's exclusive-create rule.
      const importedCode = 'part = fillet(solid, radius = 2)\n'
      let diskCode = importedCode
      mockElectron.writeFile.mockImplementation(
        async (path: string, data: Uint8Array, options?: { flag?: string }) => {
          if (path !== mainPath) return
          fileExists = true
          if (options?.flag === 'wx') return Promise.reject('EEXIST')
          diskCode = new TextDecoder().decode(data)
        }
      )

      await expect(
        getDefaultKclFileForDir(
          testFileOperations,
          projectPath,
          {
            name: 'project-without-kcl-files',
            path: projectPath,
            children: [],
            metadata: null,
          },
          await instance
        )
      ).resolves.toBe(mainPath)
      expect(diskCode).toBe(importedCode)
    })

    it('does not list .git directories', async () => {
      const { instance } = await buildTheWorldNode()
      const projects = await listProjects(
        testFileOperations,
        instance,
        mockConfig
      )
      expect(projects.map((p) => p.name)).not.toContain('.git')
    })
    it('lists projects excluding hidden and without .kcl files', async () => {
      const { instance } = await buildTheWorldNode()
      const originalStat = mockElectron.stat.getMockImplementation()!
      mockElectron.stat.mockImplementation((path: string) =>
        path.endsWith('/main.kcl')
          ? Promise.reject('ENOENT')
          : originalStat(path)
      )
      const projects = await listProjects(
        testFileOperations,
        instance,
        mockConfig
      )

      // Verify only non-dot projects with .kcl files were included
      expect(projects.map((p) => p.name)).toEqual([
        'valid-project',
        'another-valid-project',
      ])
      expect(projects[1].default_file).toBe(
        '/test/projects/another-valid-project/file4.KCL'
      )

      // Verify we didn't try to get project info for dot directories
      expect(mockElectron.stat).not.toHaveBeenCalledWith(
        expect.stringContaining('/.hidden-project')
      )
      expect(mockElectron.stat).not.toHaveBeenCalledWith(
        expect.stringContaining('/.git')
      )

      // Verify that projects without .kcl files are not included
      expect(projects.map((p) => p.name)).not.toContain(
        'project-without-kcl-files'
      )
      expect(mockElectron.writeFile).not.toHaveBeenCalled()
    })

    it('correctly counts directories and files', async () => {
      const { instance } = await buildTheWorldNode()
      const projects = await listProjects(
        testFileOperations,
        instance,
        mockConfig
      )
      // Verify that directories and files are counted correctly
      expect(projects).toHaveLength(2)
      expect(projects[0].directory_count).toEqual(1)
      expect(projects[0].kcl_file_count).toEqual(2)
      expect(projects[1].directory_count).toEqual(2)
      expect(projects[1].kcl_file_count).toEqual(1)

      const project = await readProject(testFileOperations, projects[1].path)
      const pane = projectPaneData(project, project.contents.children)
      expect(pane.kcl_file_count).toBe(1)
    })

    it('handles empty project directory', async () => {
      const { instance } = await buildTheWorldNode()
      // Adjust mockFileSystem to simulate empty directory
      mockFileSystem['/test/projects'] = TEST_PROJECTS_CLEARED

      const projects = await listProjects(
        testFileOperations,
        instance,
        mockConfig
      )

      // Restore for future tests!
      mockFileSystem['/test/projects'] = TEST_PROJECTS_DEFAULT
      expect(projects).toEqual([])
    })

    it('shows all non-dot files except settings files in project contents', async () => {
      const { instance } = await buildTheWorldNode()
      const wasmInstance = await instance
      const instanceWithProjectSettings = {
        ...wasmInstance,
        parse_app_settings: vi.fn(() => ({})),
        parse_project_settings: vi.fn(() => ({})),
      }
      const project = await getProjectInfo(
        testFileOperations,
        '/test/projects/valid-project',
        instanceWithProjectSettings
      )

      expect(project.children?.map((child) => child.name)).toEqual([
        'file1.kcl',
        'file3.kcl',
        'file2.stp',
        'boot.txt',
        'raw-metrics.txt',
        'environment.txt',
        'directory1',
      ])
    })

    it('reads the complete project tree without creating settings or default files', async () => {
      const contents = await getProjectContents(
        testFileOperations,
        '/test/projects/valid-project'
      )

      expect(contents.name).toBe('valid-project')
      expect(contents.children.map((child) => child.name)).toContain(
        'directory1'
      )
      expect(
        contents.children
          ?.find((child) => child.name === '.hidden-dir')
          ?.children?.map((child) => child.name)
      ).toEqual(['secret.txt'])
      expect(contents.children.map((child) => child.name)).toEqual(
        expect.arrayContaining([
          'project.toml',
          'settings.toml',
          '.gitignore',
          'dist',
          'notes.txt',
        ])
      )
      expect(mockElectron.writeFile).not.toHaveBeenCalled()
    })

    it('reads project title and ids from project.toml metadata', async () => {
      mockElectron.readFile.mockImplementation(async (path: string) => {
        if (path === '/test/projects/valid-project/.gitignore') {
          return 'dist\nnotes.txt\n'
        }
        if (path === '/test/projects/valid-project/project.toml') {
          return 'title = "Some demo"\n\n[settings.meta]\nid = "local-project-123"\n\n[cloud."dev.zoo.dev"]\nproject_id = "project-123"\n'
        }

        return ''
      })

      const { instance } = await buildTheWorldNode()
      const wasmInstance = await instance
      const project = await getProjectInfo(
        testFileOperations,
        '/test/projects/valid-project',
        {
          ...wasmInstance,
          parse_app_settings: vi.fn(() => ({})),
          parse_project_settings: vi.fn(() => ({})),
        }
      )

      expect(project.title).toBe('Some demo')
      expect(project.projectId).toBe('local-project-123')
      expect(project.cloudProjectId).toBe('project-123')
    })

    it('shows config, dot files, and .zoo artifacts when app settings enable all files', async () => {
      mockElectron.readFile.mockImplementation(async (path: string) => {
        if (path === '/appData/settings.toml') {
          return '[settings.app]\nshow_all_files = true\n'
        }
        if (path === '/test/projects/valid-project/.gitignore') {
          return 'dist\nnotes.txt\n'
        }
        if (path === '/test/projects/valid-project/.zoo/.gitignore') {
          return '*\n'
        }

        return ''
      })

      const { instance } = await buildTheWorldNode()
      const wasmInstance = await instance
      const instanceWithAppSettings = {
        ...wasmInstance,
        parse_app_settings: vi.fn(() => ({
          settings: { app: { show_all_files: true } },
        })),
      }
      const project = await getProjectInfo(
        testFileOperations,
        '/test/projects/valid-project',
        instanceWithAppSettings
      )

      expect(project.children?.map((child) => child.name)).toEqual([
        'file1.kcl',
        'file3.kcl',
        'file2.stp',
        'project.toml',
        'settings.toml',
        'boot.txt',
        'raw-metrics.txt',
        'environment.txt',
        '.gitignore',
        '.hidden-dir',
        '.zoo',
        'directory1',
      ])
      expect(
        project.children
          ?.find((child) => child.name === '.zoo')
          ?.children?.map((child) => child.name)
      ).toEqual(['.gitignore', 'thumbnail.png'])
    })
  })

  describe('getEnvironmentConfigurationPath', () => {
    it('should return a wonky path because appConfig is not set by default', async () => {
      const expected = '/appData/-local/envs/development.json'
      const actual = await getEnvironmentConfigurationPath('development')
      expect(actual).toBe(expected)
    })
    it('should return path to the configuration file for development', async () => {
      const expected = '/appData/zoo-modeling-app-local/envs/development.json'
      mockElectron.packageJson.name = 'zoo-modeling-app'
      const actual = await getEnvironmentConfigurationPath('development')
      mockElectron.packageJson.name = ''
      expect(actual).toBe(expected)
    })
    it('should return path to the configuration file for production', async () => {
      const expected = '/appData/zoo-modeling-app-local/envs/production.json'
      mockElectron.packageJson.name = 'zoo-modeling-app'
      const actual = await getEnvironmentConfigurationPath('production')
      mockElectron.packageJson.name = ''
      expect(actual).toBe(expected)
    })
  })

  describe('getEnvironmentPath', () => {
    it('should return a wonky path because appConfig is not set by default', async () => {
      const expected = '/appData/-local/environment.txt'
      const actual = await getEnvironmentFilePath()
      expect(actual).toBe(expected)
    })
    it('should return path to the environment.txt file', async () => {
      const expected = '/appData/zoo-modeling-app-local/environment.txt'
      mockElectron.packageJson.name = 'zoo-modeling-app'
      const actual = await getEnvironmentFilePath()
      mockElectron.packageJson.name = ''
      expect(actual).toBe(expected)
    })
  })

  describe('readEnvironmentConfigurationFile', () => {
    it('should return null for development', async () => {
      const expected = null
      const actual = await readEnvironmentConfigurationFile(
        testFileOperations,
        'dev.zoo.dev'
      )
      expect(actual).toBe(expected)
    })
    it('should return a empty string object for development', async () => {
      mockElectron.exists.mockImplementation(() => true)
      mockElectron.readFile.mockImplementation(() => {
        return '{"token":"","domain":"dev.zoo.dev"}'
      })
      mockElectron.packageJson.name = 'zoo-modeling-app'
      const expected: EnvironmentConfiguration = {
        domain: 'dev.zoo.dev',
        token: '',
      }
      const actual = await readEnvironmentConfigurationFile(
        testFileOperations,
        'dev.zoo.dev'
      )

      // mock clean up
      mockElectron.packageJson.name = ''
      expect(actual).toStrictEqual(expected)
    })
    it('should return an empty string object for production', async () => {
      mockElectron.exists.mockImplementation(() => true)
      mockElectron.readFile.mockImplementation(() => {
        return '{"token":"","domain":"zoo.dev"}'
      })
      mockElectron.packageJson.name = 'zoo-modeling-app'
      const expected: EnvironmentConfiguration = {
        domain: 'zoo.dev',
        token: '',
      }
      const actual = await readEnvironmentConfigurationFile(
        testFileOperations,
        'zoo.dev'
      )

      // mock clean up
      mockElectron.packageJson.name = ''
      expect(actual).toStrictEqual(expected)
    })
  })

  describe('readEnvironmentFile', () => {
    it('should return the empty string', async () => {
      const expected = ''
      const actual = await readEnvironmentFile(testFileOperations)
      expect(actual).toBe(expected)
    })
    it('should return development', async () => {
      const expected = 'dev.zoo.dev'
      mockElectron.exists.mockImplementation(() => true)
      mockElectron.readFile.mockImplementation(() => 'dev.zoo.dev')
      mockElectron.packageJson.name = 'zoo-modeling-app'
      const actual = await readEnvironmentFile(testFileOperations)
      mockElectron.packageJson.name = ''
      expect(actual).toBe(expected)
    })
    it('should return production', async () => {
      const expected = 'zoo.dev'
      mockElectron.exists.mockImplementation(() => true)
      mockElectron.readFile.mockImplementation(() => 'zoo.dev')
      mockElectron.packageJson.name = 'zoo-modeling-app'
      const actual = await readEnvironmentFile(testFileOperations)
      mockElectron.packageJson.name = ''
      expect(actual).toBe(expected)
    })
  })

  it('places environment and telemetry files beside the test settings file', async () => {
    const operations = {
      ...testFileOperations,
      createDirectory: vi.fn().mockResolvedValue(undefined),
    }
    for (const write of [
      writeEnvironmentFile,
      writeTelemetryFile,
      writeRawTelemetryFile,
    ]) {
      mockElectron.getAppTestProperty.mockResolvedValueOnce(
        '/isolated/settings.toml'
      )
      mockElectron.path.resolve.mockImplementationOnce((...parts: string[]) =>
        posix.resolve(...parts)
      )
      await write(operations, 'contents')
    }
    expect(mockElectron.writeFile.mock.calls.map(([path]) => path)).toEqual([
      '/isolated/environment.txt',
      '/isolated/boot.txt',
      '/isolated/raw-metrics.txt',
    ])
  })

  describe('environment configuration updates', () => {
    const cases = [
      {
        setter: writeEnvironmentConfigurationToken,
        field: 'token',
        value: ' value ',
        environment: 'development',
      },
      {
        setter: writeEnvironmentConfigurationKittycadWebSocketUrl,
        field: 'kittycadWebSocketUrl',
        value: 'value',
        environment: ' development ',
      },
      {
        setter: writeEnvironmentConfigurationApiSubdomain,
        field: 'apiSubdomain',
        value: 'value',
        environment: ' development ',
      },
      {
        setter: writeEnvironmentConfigurationZookeeperWebSocketUrl,
        field: 'zookeeperWebSocketUrl',
        value: 'value',
        environment: ' development ',
      },
    ]
    const original = {
      domain: 'existing-domain',
      token: 'old-token',
      apiSubdomain: 'api-pr-3072',
      kittycadWebSocketUrl: 'old-engine',
      zookeeperWebSocketUrl: 'old-zookeeper',
    }

    it.each(cases)(
      'preserves other fields and the trimming policy for $field',
      async ({ setter, field, value, environment }) => {
        mockElectron.readFile.mockResolvedValue(JSON.stringify(original))
        const operations = {
          ...testFileOperations,
          createDirectory: vi.fn().mockResolvedValue(undefined),
        }
        await setter(operations, ' development ', ' value ')
        const [path, contents] = mockElectron.writeFile.mock.calls[0]
        expect(path).toBe(`/appData/-local/envs/${environment}.json`)
        expect(JSON.parse(contents)).toEqual({ ...original, [field]: value })
      }
    )

    it('propagates a failed write without reporting success', async () => {
      mockElectron.readFile.mockResolvedValue(JSON.stringify(original))
      const failure = new Error('write denied')
      const operations = {
        ...testFileOperations,
        createDirectory: vi.fn().mockResolvedValue(undefined),
        writeFile: vi.fn().mockRejectedValue(failure),
      }
      const log = vi.spyOn(console, 'log').mockImplementation(() => {})
      try {
        await expect(
          writeEnvironmentConfigurationToken(
            operations,
            'development',
            'new-token'
          )
        ).rejects.toBe(failure)
        expect(log).not.toHaveBeenCalled()
      } finally {
        log.mockRestore()
      }
    })
  })

  describe('readEnvironmentConfigurationToken', () => {
    it('should return the empty string for dev.zoo.dev', async () => {
      const expected = ''
      const actual = await readEnvironmentConfigurationToken(
        testFileOperations,
        'dev.zoo.dev'
      )
      expect(actual).toBe(expected)
    })
    it('should return the empty string for production', async () => {
      const expected = ''
      const actual = await readEnvironmentConfigurationToken(
        testFileOperations,
        'zoo.dev'
      )
      expect(actual).toBe(expected)
    })
    it('should return the string dog-dog-dog for development', async () => {
      mockElectron.exists.mockImplementation(() => true)
      mockElectron.readFile.mockImplementation(() => {
        return '{"token":"dog-dog-dog","domain":"development"}'
      })
      mockElectron.packageJson.name = 'zoo-modeling-app'
      const expected = 'dog-dog-dog'
      const actual = await readEnvironmentConfigurationToken(
        testFileOperations,
        'development'
      )
      // mock clean up
      mockElectron.packageJson.name = ''
      expect(actual).toBe(expected)
    })
    it('should return the string cat-cat-cat for production', async () => {
      mockElectron.exists.mockImplementation(() => true)
      mockElectron.readFile.mockImplementation(() => {
        return '{"token":"cat-cat-cat","domain":"production"}'
      })
      mockElectron.packageJson.name = 'zoo-modeling-app'
      const expected = 'cat-cat-cat'
      const actual = await readEnvironmentConfigurationToken(
        testFileOperations,
        'production'
      )
      // mock clean up
      mockElectron.packageJson.name = ''
      expect(actual).toBe(expected)
    })
  })

  it.each([
    ['https://api-pr-3072.dev.zoo.dev', 'api-pr-3072'],
    ['api/path', ''],
  ])('validates a stored API override: %s', async (value, expected) => {
    mockElectron.exists.mockResolvedValue(true)
    mockElectron.readFile.mockResolvedValue(
      JSON.stringify({ apiSubdomain: value })
    )
    mockElectron.packageJson.name = 'zoo-modeling-app'
    expect(
      await readEnvironmentConfigurationApiSubdomain(
        testFileOperations,
        'dev.zoo.dev'
      )
    ).toBe(expected)
    mockElectron.packageJson.name = ''
  })
})
