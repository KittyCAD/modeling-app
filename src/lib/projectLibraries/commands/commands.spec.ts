import { signal } from '@preact/signals-core'
import { isCommandVisibleInSearch } from '@src/components/CommandBar/commandSearchVisibility'
import { apiProjectLibraries } from '@src/lib/cloudProjects/apiProjectLibraries'
import type { commandBarMachine } from '@src/machines/commandBarMachine'
import { runCommand, runOperation } from '@src/lib/commands/operation'
import type { CommandArgumentOption } from '@src/lib/commandTypes'
import { commandKey } from '@src/lib/commandUtils'
import type { Project } from '@src/lib/project'
import type { ProjectLibrary } from '@src/lib/projectLibraries'
import { createProjectCommands } from '@src/lib/projectLibraries/commands'
import { createFileCommands } from '@src/lib/projectLibraries/commands/fileCommands'
import type { ProjectCatalogEntry } from '@src/lib/projectLibraries/registry/catalog'
import type { LibraryProjectOperations } from '@src/lib/projectLibraries/registry/projectOperations'
import type { BaseUnit } from '@src/lib/settings/settingsTypes'
import { render, screen } from '@testing-library/react'
import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'
import type { ContextFrom } from 'xstate'

vi.mock('@src/lib/fs-zds', async () => ({
  default: (await import('@chainner/node-path')).posix,
}))

function createProject({
  name,
  title,
}: {
  name: string
  title?: string
}): Project {
  return {
    name,
    title,
    path: `/projects/${name}`,
    children: [],
    readWriteAccess: true,
    metadata: null,
    kcl_file_count: 1,
    directory_count: 0,
    default_file: `/projects/${name}/main.kcl`,
  }
}

function createCommandDependencies(folders: Project[] = []) {
  const library = createLibrary('local', 'Local')
  const create = vi.fn(async () => ({
    ...createProject({ name: 'created' }),
    address: { type: 'local' as const, path: '/projects/created' },
  }))
  return {
    create,
    getCreateProjectLibraryTargets: () => [
      { library, createProject: { run: create } },
    ],
    getProjectCatalogEntries: () =>
      folders.map((folder) =>
        createCatalogEntry({
          id: `local:${folder.path}`,
          title: folder.title ?? folder.name,
          localProjectName: folder.name,
          localProjectPath: folder.path,
          libraryIds: ['local'],
        })
      ),
    getDefaultProjectUnits: (): BaseUnit => 'mm',
    projectLibraries: {
      ...createLibraryOperations(),
      captureOwner: () => () => true,
      whenLocalProjectsReady: vi.fn(async () => {}),
      projectDirectoryPath: '/projects',
      defaultProjectName: 'untitled',
      refreshProjects: vi.fn(async () => {}),
    },
    projectOperations: {
      createProject: vi.fn(async () => createProject({ name: 'created' })),
      renameProject: vi.fn(async (path: string, title: string) => ({
        path,
        title,
      })),
      deleteProject: vi.fn(async () => undefined),
      writeFiles: vi.fn(async () => ['/projects/demo/main.kcl']),
    },
    navigateToProject: vi.fn(),
    projectSession: { openFile: vi.fn(async () => {}) },
  }
}

function createLibrary(
  id: string,
  title: string,
  type = 'directory'
): ProjectLibrary {
  return {
    id,
    title,
    path: `/projects/${id}`,
    type,
  }
}

const [personalDesigns, organizationDesigns] = apiProjectLibraries([
  { id: 'personal', name: 'Designs', source: 'zds' },
  { id: 'shared', name: 'Designs', org_id: 'org', source: 'zds' },
])

function createCatalogEntry({
  id,
  title,
  localProjectName,
  localProjectPath,
  libraryIds,
}: {
  id: string
  title: string
  localProjectName: string
  localProjectPath: string
  libraryIds: readonly string[]
}): ProjectCatalogEntry {
  return {
    id,
    source: 'local',
    status: 'local',
    libraryIds,
    name: localProjectName,
    title,
    localProjectName,
    localProjectPath,
    defaultFile: `${localProjectPath}/main.kcl`,
    readWriteAccess: true,
  }
}

function createLibraryOperations(
  overrides: Partial<LibraryProjectOperations> = {}
): LibraryProjectOperations {
  return {
    pendingActions: signal(new Map()),
    canOpen: vi.fn(() => true),
    canRename: vi.fn(() => true),
    canDelete: vi.fn(() => true),
    canDuplicateToLibrary: vi.fn(() => false),
    canSeparateProjectCopies: vi.fn(() => false),
    open: vi.fn(async (project) => ({
      address: { type: 'local' as const, path: project.localProjectPath },
      defaultFile: project.defaultFile ?? '',
    })),
    rename: vi.fn(async () => undefined),
    delete: vi.fn(async () => undefined),
    getDuplicateToLibraryTargets: vi.fn(() => []),
    duplicateToLibrary: vi.fn(async () => undefined),
    separateProjectCopies: vi.fn(async () => undefined),
    ...overrides,
  }
}

function projectOptions(
  command: ReturnType<typeof createProjectCommands>[number],
  argName: string
) {
  return (
    command.args?.[argName] as unknown as {
      options: () => CommandArgumentOption<string>[]
    }
  ).options()
}

describe('project command config', () => {
  it('opens an unlisted desktop folder by address and leaves selection alone on cancel', async () => {
    const open = vi
      .fn()
      .mockResolvedValueOnce({ canceled: true, filePaths: [] })
      .mockResolvedValueOnce({
        canceled: false,
        filePaths: ['/other/My parts'],
      })
    const navigate = vi.fn()
    vi.stubGlobal('electron', { open })
    const agent = vi
      .spyOn(navigator, 'userAgent', 'get')
      .mockReturnValue('Electron')
    try {
      const command = createProjectCommands({
        ...createCommandDependencies(),
        workspaceNavigation: () => navigate,
      }).find((command) => command.name === 'Open folder')
      if (!command) throw new Error('Open Folder command missing')
      const prepared = await Effect.runPromise(command.operation.prepare({}))
      expect(open).not.toHaveBeenCalled()
      await runOperation(prepared)
      expect(open).toHaveBeenCalledOnce()
      expect(navigate).not.toHaveBeenCalled()
      await runCommand(command)
      expect(navigate).toHaveBeenCalledExactlyOnceWith(
        '/local/%2Fother%2FMy%20parts'
      )
    } finally {
      agent.mockRestore()
      vi.unstubAllGlobals()
    }
  })
  it('keeps URL import registered but hidden from search', () => {
    const commands = createProjectCommands({
      ...createCommandDependencies(),
    })
    const importCommand = commands.find(
      (command) => command.name === 'Import file from URL'
    )
    if (!importCommand) throw new Error('URL import command is missing')

    expect(isCommandVisibleInSearch(importCommand, false)).toBe(false)
    expect(isCommandVisibleInSearch(importCommand, true)).toBe(false)
  })

  it('creates project directories from project titles', async () => {
    const dependencies = createCommandDependencies()
    const commands = createProjectCommands({
      ...dependencies,
      getDefaultProjectUnits: () => 'in',
    })
    const createCommand = commands.find(
      (command) => command.name === 'Create project'
    )

    await runCommand(createCommand!, {
      name: ' My Cool Project! ',
    })

    expect(dependencies.create).toHaveBeenCalledWith({
      library: createLibrary('local', 'Local'),
      requestedProjectName: 'my-cool-project',
      requestedProjectTitle: 'My Cool Project!',
      initialProject: {
        entrypointFilePath: 'main.kcl',
        files: [
          {
            requestedFileName: 'main.kcl',
            requestedData: new TextEncoder().encode(
              '@settings(defaultLengthUnit = in, kclVersion = 3.0)\n'
            ),
          },
        ],
      },
    })
  })

  it('creates projects with explicit units through the selected library target', async () => {
    const dependencies = createCommandDependencies()
    const library = createLibrary('client-projects', 'Client Projects')
    const createProject = {
      run: vi.fn(),
    }
    const commands = createProjectCommands({
      ...dependencies,
      getDefaultProjectUnits: () => 'in',
      getCreateProjectLibraryTargets: () => [
        {
          library,
          createProject,
        },
      ],
    })
    const createCommand = commands.find(
      (command) => command.name === 'Create project'
    )

    await runCommand(createCommand!, {
      name: ' Client Gear! ',
      libraryId: library.id,
      units: 'mm',
    })

    expect(createProject.run).toHaveBeenCalledWith({
      library,
      requestedProjectName: 'client-gear',
      requestedProjectTitle: 'Client Gear!',
      initialProject: {
        entrypointFilePath: 'main.kcl',
        files: [
          {
            requestedFileName: 'main.kcl',
            requestedData: new TextEncoder().encode(
              '@settings(defaultLengthUnit = mm, kclVersion = 3.0)\n'
            ),
          },
        ],
      },
    })
    expect(dependencies.projectOperations.createProject).not.toHaveBeenCalled()
  })

  it('does not create a project in a different library if the selected one disappears', async () => {
    const dependencies = createCommandDependencies()
    const personal = {
      library: createLibrary('personal', 'Personal'),
      createProject: { run: vi.fn() },
    }
    const shared = {
      library: createLibrary('shared', 'Shared'),
      createProject: { run: vi.fn() },
    }
    const targets = [personal, shared]
    const command = createProjectCommands({
      ...dependencies,
      getCreateProjectLibraryTargets: () => targets,
    }).find((item) => item.name === 'Create project')
    if (!command) throw new Error('Missing Create project command')
    expect(projectOptions(command, 'libraryId')).toContainEqual(
      expect.objectContaining({ value: shared.library.id })
    )
    targets.pop()
    await runCommand(command, { name: 'Bracket', libraryId: shared.library.id })
    expect(personal.createProject.run).not.toHaveBeenCalled()
    expect(shared.createProject.run).not.toHaveBeenCalled()
    expect(dependencies.projectOperations.createProject).not.toHaveBeenCalled()
  })

  it.each([
    {
      library: createLibrary('local', 'Local'),
      project: createProject({ name: 'bracket-2' }),
      href: '/local/%2Fprojects%2Fbracket-2',
    },
    {
      library: personalDesigns,
      project: {
        ...createProject({ name: 'mounted' }),
        cloudProjectId: 'remote-id',
      },
      href: '/project/remote-id',
    },
  ])(
    'opens a new $library.type project through the workspace router',
    async ({ library, project, href }) => {
      const navigate = vi.fn()
      const commands = createProjectCommands({
        ...createCommandDependencies(),
        getCreateProjectLibraryTargets: () => [
          {
            library,
            createProject: {
              run: async () => ({
                ...project,
                address: project.cloudProjectId
                  ? {
                      type: 'cloud' as const,
                      projectId: project.cloudProjectId,
                    }
                  : { type: 'local' as const, path: project.path },
              }),
            },
          },
        ],
        workspaceNavigation: () => navigate,
      })
      const create = commands.find(
        (command) => command.name === 'Create project'
      )
      if (!create) throw new Error('Missing create project command')
      await runCommand(create, { name: 'Bracket', libraryId: library.id })
      expect(navigate).toHaveBeenCalledWith(href)
    }
  )

  it('offers optional project units using the latest user default', () => {
    const getDefaultProjectUnits = vi.fn<() => BaseUnit>(() => 'cm')
    const commands = createProjectCommands({
      ...createCommandDependencies(),
      getDefaultProjectUnits,
    })
    const unitsArg = commands.find(
      (command) => command.name === 'Create project'
    )?.args?.units as unknown as {
      required: boolean
      defaultValue: () => BaseUnit
    }

    expect(unitsArg.required).toBe(false)
    expect(unitsArg.defaultValue()).toBe('cm')
    getDefaultProjectUnits.mockReturnValue('m')
    expect(unitsArg.defaultValue()).toBe('m')
  })

  it('creates projects through the only library target when the picker is hidden', async () => {
    const dependencies = createCommandDependencies()
    const library = createLibrary('client-projects', 'Client Projects')
    const createProjectOperation = {
      run: vi.fn(async () => ({
        ...createProject({ name: 'client-gear' }),
        address: { type: 'local' as const, path: '/projects/client-gear' },
      })),
    }
    const commands = createProjectCommands({
      ...dependencies,
      getCreateProjectLibraryTargets: () => [
        {
          library,
          createProject: createProjectOperation,
        },
      ],
    })
    const createCommand = commands.find(
      (command) => command.name === 'Create project'
    )
    const libraryArg = createCommand?.args?.libraryId as unknown as {
      hidden: () => boolean
      required: () => boolean
    }

    expect(libraryArg.hidden()).toBe(true)
    expect(libraryArg.required()).toBe(false)

    await runCommand(createCommand!, {
      name: ' Client Gear! ',
    })

    expect(createProjectOperation.run).toHaveBeenCalledWith(
      expect.objectContaining({
        library,
        requestedProjectName: 'client-gear',
        requestedProjectTitle: 'Client Gear!',
      })
    )
    expect(dependencies.projectOperations.createProject).not.toHaveBeenCalled()
  })

  it('distinguishes same-named create destinations and defaults to the current library', () => {
    const commands = createProjectCommands({
      ...createCommandDependencies(),
      getCurrentProjectLibraryId: () => organizationDesigns.id,
      getCreateProjectLibraryTargets: () =>
        [personalDesigns, organizationDesigns].map((library) => ({
          library,
          createProject: { run: vi.fn() },
        })),
    })
    const createCommand = commands.find(
      (command) => command.name === 'Create project'
    )
    const libraryArg = createCommand?.args?.libraryId as unknown as {
      defaultValue: () => string
      options: () => CommandArgumentOption<string>[]
    }

    expect(libraryArg.defaultValue()).toBe(organizationDesigns.id)
    expect(libraryArg.options()).toEqual([
      {
        name: 'Designs (Personal)',
        value: personalDesigns.id,
        isCurrent: false,
      },
      {
        name: 'Designs (Organization)',
        value: organizationDesigns.id,
        isCurrent: false,
      },
    ])
    expect(
      createCommand?.args?.libraryId.valueSummary?.(organizationDesigns.id)
    ).toBe('Designs (Organization)')
  })

  it('shows a prepopulated library picker when creating into multiple libraries', () => {
    const commands = createProjectCommands({
      ...createCommandDependencies(),
      getCreateProjectLibraryTargets: () => [
        {
          library: createLibrary('default-projects', 'Default Projects'),
          createProject: {
            run: vi.fn(),
          },
        },
        {
          library: createLibrary('client-projects', 'Client Projects'),
          createProject: {
            run: vi.fn(),
          },
        },
      ],
    })
    const createCommand = commands.find(
      (command) => command.name === 'Create project'
    )
    const libraryArg = createCommand?.args?.libraryId as unknown as {
      defaultValue: () => string
      hidden: () => boolean
      options: () => CommandArgumentOption<string>[]
      prepopulate: boolean
      required: () => boolean
    }

    expect(libraryArg.hidden()).toBe(false)
    expect(libraryArg.prepopulate).toBe(true)
    expect(libraryArg.required()).toBe(true)
    expect(libraryArg.defaultValue()).toBe('default-projects')
    expect(libraryArg.options()).toEqual([
      {
        name: 'Default Projects',
        value: 'default-projects',
        isCurrent: false,
      },
      {
        name: 'Client Projects',
        value: 'client-projects',
        isCurrent: false,
      },
    ])
  })

  it('labels existing project options by title while submitting catalog IDs', () => {
    const dependencies = createCommandDependencies([
      createProject({
        name: 'bracket-directory',
        title: 'Display Bracket',
      }),
    ])
    const commands = createProjectCommands({
      ...dependencies,
    })

    const openCommand = commands.find(
      (command) => command.name === 'Open project'
    )
    const deleteCommand = commands.find(
      (command) => command.name === 'Delete project'
    )
    const renameCommand = commands.find(
      (command) => command.name === 'Rename project'
    )

    expect(openCommand && projectOptions(openCommand, 'name')).toEqual([
      {
        name: 'Display Bracket',
        value: 'local:/projects/bracket-directory',
        isCurrent: false,
      },
    ])
    expect(deleteCommand && projectOptions(deleteCommand, 'name')).toEqual([
      {
        name: 'Display Bracket',
        value: 'local:/projects/bracket-directory',
        isCurrent: false,
      },
    ])
    expect(renameCommand && projectOptions(renameCommand, 'oldName')).toEqual([
      {
        name: 'Display Bracket',
        value: 'local:/projects/bracket-directory',
        isCurrent: false,
      },
    ])
  })

  it('rejects a blank project title on rename and accepts a correction', async () => {
    const commands = createProjectCommands(
      createCommandDependencies([createProject({ name: 'pinion' })])
    )
    const arg = commands.find((command) => command.name === 'Rename project')
      ?.args?.newName
    if (arg?.inputType !== 'string' || !arg.validation) {
      throw new Error('Missing project title validation')
    }
    const context = {
      argumentsToSubmit: { oldName: 'local:/projects/pinion' },
    } as unknown as ContextFrom<typeof commandBarMachine>

    expect(await arg.validation({ context, data: { newName: '   ' } })).toBe(
      'Enter a project name.'
    )
    expect(
      await arg.validation({ context, data: { newName: 'Pinion 2' } })
    ).toBe(true)
  })

  it('renames project titles without replacing the project directory identifier', async () => {
    const dependencies = createCommandDependencies([
      createProject({
        name: 'bracket-directory',
        title: 'Display Bracket',
      }),
    ])
    const commands = createProjectCommands({
      ...dependencies,
    })
    const renameCommand = commands.find(
      (command) => command.name === 'Rename project'
    )
    expect(renameCommand).toBeDefined()
    const newTitleArg = renameCommand?.args?.newName as unknown as {
      defaultValue: (
        context: ContextFrom<typeof commandBarMachine>
      ) => string | undefined
    }

    expect(
      newTitleArg.defaultValue({
        argumentsToSubmit: {
          oldName: 'local:/projects/bracket-directory',
        },
      } as unknown as ContextFrom<typeof commandBarMachine>)
    ).toBe('Display Bracket')

    await runCommand(renameCommand!, {
      oldName: 'local:/projects/bracket-directory',
      newName: 'Retitled Bracket',
    })

    expect(dependencies.projectLibraries.rename).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'local:/projects/bracket-directory' }),
      'Retitled Bracket'
    )
  })

  it('uses catalog entries for project command options', () => {
    const homeProject = createCatalogEntry({
      id: 'local:/client-projects/bracket',
      title: 'Client Bracket',
      localProjectName: 'bracket',
      localProjectPath: '/client-projects/bracket',
      libraryIds: ['client-projects'],
    })
    const commands = createProjectCommands({
      ...createCommandDependencies([
        createProject({
          name: 'default-project',
          title: 'Default Project',
        }),
      ]),
      getCurrentProjectPath: () => homeProject.localProjectPath,
      getProjectCatalogEntries: () => [homeProject],
    })
    const openCommand = commands.find(
      (command) => command.name === 'Open project'
    )
    const deleteCommand = commands.find(
      (command) => command.name === 'Delete project'
    )
    const renameCommand = commands.find(
      (command) => command.name === 'Rename project'
    )

    expect(openCommand && projectOptions(openCommand, 'name')).toEqual([
      {
        name: 'Client Bracket',
        value: 'local:/client-projects/bracket',
        isCurrent: true,
      },
    ])
    expect(deleteCommand && projectOptions(deleteCommand, 'name')).toEqual([
      {
        name: 'Client Bracket',
        value: 'local:/client-projects/bracket',
        isCurrent: true,
      },
    ])
    expect(renameCommand && projectOptions(renameCommand, 'oldName')).toEqual([
      {
        name: 'Client Bracket',
        value: 'local:/client-projects/bracket',
        isCurrent: true,
      },
    ])
  })

  it.each([
    { commandName: 'Open project', argName: 'name' },
    { commandName: 'Rename project', argName: 'oldName' },
    { commandName: 'Delete project', argName: 'name' },
    { commandName: 'Duplicate project', argName: 'project' },
  ])(
    'disambiguates projects across libraries in $commandName',
    ({ commandName, argName }) => {
      const libraries = [
        createLibrary('local', 'Local Projects'),
        createLibrary('client', 'Client Projects'),
        createLibrary('shared', 'Shared Projects'),
        createLibrary('cloud', 'Personal Cloud', 'cloud'),
      ]
      const localProject = createCatalogEntry({
        id: 'local:/projects/bracket',
        title: 'Bracket',
        localProjectName: 'bracket',
        localProjectPath: '/projects/bracket',
        libraryIds: ['local'],
      })
      const clientProject = createCatalogEntry({
        id: 'local:/client-projects/bracket',
        title: 'Bracket',
        localProjectName: 'bracket',
        localProjectPath: '/client-projects/bracket',
        libraryIds: ['client', 'shared'],
      })
      const cloudProject: ProjectCatalogEntry = {
        id: 'remote:bracket',
        name: 'bracket',
        title: 'Bracket',
        source: 'remote',
        status: 'cloud-only',
        remoteProjectId: 'bracket',
        libraryIds: ['cloud'],
        readWriteAccess: true,
      }
      const commands = createProjectCommands({
        ...createCommandDependencies(),
        getCurrentProjectPath: () => clientProject.localProjectPath,
        getProjectLibraries: () => libraries,
        projectLibraries: {
          ...createCommandDependencies().projectLibraries,
          canDuplicateToLibrary: () => true,
        },
        getProjectCatalogEntries: () => [
          localProject,
          clientProject,
          cloudProject,
        ],
      })
      const command = commands.find((command) => command.name === commandName)
      if (!command) throw new Error(`${commandName} is missing`)

      expect(projectOptions(command, argName)).toEqual([
        {
          name: 'Bracket',
          description: 'Local Projects',
          value: localProject.id,
          isCurrent: false,
        },
        {
          name: 'Bracket',
          description: 'Client Projects, Shared Projects',
          value: clientProject.id,
          isCurrent: true,
        },
        {
          name: 'Bracket',
          description: 'Personal Cloud',
          value: cloudProject.id,
          isCurrent: false,
        },
      ])

      libraries[0].title = 'Renamed Library'
      expect(projectOptions(command, argName)[0].description).toBe(
        'Renamed Library'
      )
    }
  )

  it('opens a project without a default file through the workspace router', async () => {
    const project = {
      ...createCatalogEntry({
        id: 'local:/projects/empty',
        title: 'Empty',
        localProjectName: 'empty',
        localProjectPath: '/projects/empty',
        libraryIds: ['projects'],
      }),
      defaultFile: undefined,
    }
    const actions = createLibraryOperations()
    const navigate = vi.fn()
    const deps = createCommandDependencies()
    let enabled = true
    const commands = createProjectCommands({
      ...deps,
      projectLibraries: { ...deps.projectLibraries, ...actions },
      getProjectCatalogEntries: () => [project],
      workspaceNavigation: () => (enabled ? navigate : undefined),
    })
    const command = commands.find((command) => command.name === 'Open project')
    if (!command) throw new Error('Open project command missing')
    expect(
      projectOptions(command, 'name').map((option) => option.value)
    ).toEqual([project.id])
    await runCommand(command, { name: project.id })
    expect(navigate).toHaveBeenCalledExactlyOnceWith(
      '/local/%2Fprojects%2Fempty'
    )
    enabled = false
    expect(projectOptions(command, 'name')).toEqual([])
    await runCommand(command, { name: project.id })
    expect(deps.projectSession.openFile).not.toHaveBeenCalled()
    expect(navigate).toHaveBeenCalledOnce()
    expect(actions.open).not.toHaveBeenCalled()
  })
  it('opens, renames, and deletes catalog entries through library operations', async () => {
    const dependencies = createCommandDependencies()
    const homeProject = createCatalogEntry({
      id: 'local:/client-projects/bracket',
      title: 'Client Bracket',
      localProjectName: 'bracket',
      localProjectPath: '/client-projects/bracket',
      libraryIds: ['client-projects'],
    })
    const homeProjectActions = createLibraryOperations()
    const commands = createProjectCommands({
      ...dependencies,
      projectLibraries: {
        ...dependencies.projectLibraries,
        ...homeProjectActions,
      },
      getProjectCatalogEntries: () => [homeProject],
    })
    const openCommand = commands.find(
      (command) => command.name === 'Open project'
    )
    const deleteCommand = commands.find(
      (command) => command.name === 'Delete project'
    )
    const renameCommand = commands.find(
      (command) => command.name === 'Rename project'
    )

    await runCommand(openCommand!, {
      name: homeProject.id,
    })
    await runCommand(renameCommand!, {
      oldName: homeProject.id,
      newName: 'Updated Client Bracket',
    })
    await runCommand(deleteCommand!, {
      name: homeProject.id,
    })

    expect(homeProjectActions.open).toHaveBeenCalledWith(homeProject)
    expect(dependencies.navigateToProject).toHaveBeenCalledWith({
      type: 'local',
      path: '/client-projects/bracket',
    })
    expect(homeProjectActions.rename).toHaveBeenCalledWith(
      homeProject,
      'Updated Client Bracket'
    )
    expect(homeProjectActions.delete).toHaveBeenCalledWith(homeProject)
    expect(dependencies.projectOperations.createProject).not.toHaveBeenCalled()
  })

  it('clarifies command-bar deletion for cloud-backed non-cloud library projects', () => {
    const homeProject = {
      ...createCatalogEntry({
        id: 'remote:remote-123',
        title: 'Client Bracket',
        localProjectName: 'bracket',
        localProjectPath: '/client-projects/bracket',
        libraryIds: ['client-projects'],
      }),
      source: 'local',
      status: 'synced',
      remoteProjectId: 'remote-123',
      deleteRemoteOnDelete: false,
    } satisfies ProjectCatalogEntry
    const commands = createProjectCommands({
      ...createCommandDependencies(),
      getProjectCatalogEntries: () => [homeProject],
    })
    const deleteCommand = commands.find(
      (command) => command.name === 'Delete project'
    )
    const reviewMessage = deleteCommand?.reviewMessage
    expect(typeof reviewMessage).toBe('function')
    if (typeof reviewMessage !== 'function') {
      return
    }

    render(
      reviewMessage({
        argumentsToSubmit: {
          name: homeProject.id,
        },
      } as unknown as ContextFrom<typeof commandBarMachine>)
    )

    expect(
      screen.getByText(
        'This will delete the local copy of "Client Bracket". The cloud version will not be deleted.'
      )
    ).toBeInTheDocument()
  })

  it('duplicates catalog entries to a selected library through library operations', async () => {
    const dependencies = createCommandDependencies()
    const sourceLibrary = createLibrary('client-projects', 'Client Projects')
    const targetLibrary = organizationDesigns
    const homeProject = createCatalogEntry({
      id: 'local:/client-projects/bracket',
      title: 'Client Bracket',
      localProjectName: 'bracket',
      localProjectPath: '/client-projects/bracket',
      libraryIds: [sourceLibrary.id],
    })
    const homeProjectActions = createLibraryOperations({
      canDuplicateToLibrary: vi.fn(() => true),
      getDuplicateToLibraryTargets: vi.fn(() =>
        [targetLibrary, personalDesigns].map((library) => ({
          sourceLibrary,
          library,
        }))
      ),
      duplicateToLibrary: vi.fn(async () => ({
        address: { type: 'cloud' as const, projectId: 'bracket' },
        defaultFile: '/cloud/bracket/main.kcl',
      })),
    })
    const commands = createProjectCommands({
      ...dependencies,
      getProjectLibraries: () => [
        sourceLibrary,
        targetLibrary,
        personalDesigns,
      ],
      projectLibraries: {
        ...dependencies.projectLibraries,
        ...homeProjectActions,
      },
      getProjectCatalogEntries: () => [homeProject],
    })
    const duplicateCommand = commands.find(
      (command) => command.name === 'Duplicate project'
    )
    expect(duplicateCommand?.displayName).toBe('Duplicate project')
    expect(duplicateCommand && commandKey(duplicateCommand)).toBe(
      'projects:Duplicate project'
    )
    const projectArg = duplicateCommand?.args?.project as unknown as {
      hidden: (context: {
        argumentsToSubmit: Record<string, unknown>
      }) => boolean
    }
    const libraryArg = duplicateCommand?.args?.library as unknown as {
      defaultValue: (
        context: ContextFrom<typeof commandBarMachine>
      ) => string | undefined
      hidden: (context: {
        argumentsToSubmit: Record<string, unknown>
      }) => boolean
      options: (context: {
        argumentsToSubmit: Record<string, unknown>
      }) => CommandArgumentOption<string>[]
    }

    expect(
      duplicateCommand && projectOptions(duplicateCommand, 'project')
    ).toEqual([
      {
        name: 'Client Bracket',
        description: 'Client Projects',
        value: 'local:/client-projects/bracket',
        isCurrent: false,
      },
    ])
    expect(
      libraryArg.options({
        argumentsToSubmit: {
          project: homeProject.id,
        },
      })
    ).toEqual([
      {
        name: 'Designs (Organization)',
        value: targetLibrary.id,
        isCurrent: false,
      },
      {
        name: 'Designs (Personal)',
        value: personalDesigns.id,
        isCurrent: false,
      },
    ])
    expect(
      libraryArg.defaultValue({
        argumentsToSubmit: {
          project: homeProject.id,
        },
      } as unknown as ContextFrom<typeof commandBarMachine>)
    ).toBe(targetLibrary.id)
    // Arguments remain editable on review; Step back can return to the library.
    expect(projectArg.hidden).toBeUndefined()
    expect(libraryArg.hidden).toBeUndefined()
    const summaries = duplicateCommand!.args!
    expect(summaries.project.valueSummary!(homeProject.id)).toBe(
      'Client Bracket'
    )
    expect(summaries.library.valueSummary!(targetLibrary.id)).toBe(
      'Designs (Organization)'
    )

    await runCommand(duplicateCommand!, {
      project: homeProject.id,
      library: targetLibrary.id,
    })

    expect(homeProjectActions.duplicateToLibrary).toHaveBeenCalledWith(
      homeProject,
      targetLibrary.id
    )
    expect(dependencies.projectOperations.createProject).not.toHaveBeenCalled()
  })

  it('defaults duplication to the source library even when another destination is listed first', () => {
    const sourceLibrary = createLibrary('source', 'Source')
    const otherLibrary = createLibrary('other', 'Other')
    const project = createCatalogEntry({
      id: 'project',
      title: 'Bracket',
      localProjectName: 'bracket',
      localProjectPath: '/source/bracket',
      libraryIds: [sourceLibrary.id],
    })
    const actions = createLibraryOperations({
      canDuplicateToLibrary: () => true,
      getDuplicateToLibraryTargets: () => [
        { sourceLibrary, library: otherLibrary },
        { sourceLibrary, library: sourceLibrary },
      ],
    })
    const command = createProjectCommands({
      ...createCommandDependencies(),
      projectLibraries: {
        ...createCommandDependencies().projectLibraries,
        ...actions,
      },
      getProjectCatalogEntries: () => [project],
    }).find((command) => command.name === 'Duplicate project')!
    const libraryArg = command.args!.library
    if (libraryArg.inputType !== 'options')
      throw new Error('Expected a library picker')
    const context = {
      argumentsToSubmit: { project: project.id },
    } as unknown as ContextFrom<typeof commandBarMachine>
    expect(libraryArg.prepopulate).not.toBe(true)
    expect(typeof libraryArg.defaultValue).toBe('function')
    if (typeof libraryArg.defaultValue !== 'function')
      throw new Error('Missing default destination')
    expect(libraryArg.defaultValue(context)).toBe(sourceLibrary.id)
  })

  it('opens the editable copy when duplicating the current read-only cloud project', async () => {
    const sourceLibrary = createLibrary('dataset', 'Dataset', 'cloud')
    const targetLibrary = createLibrary(
      'cloud-personal',
      'Personal Cloud',
      'cloud'
    )
    const project: ProjectCatalogEntry = {
      id: 'remote:model',
      name: 'model',
      title: 'Model',
      source: 'remote',
      status: 'cloud-only',
      libraryIds: [sourceLibrary.id],
      remoteProjectId: 'model',
      projectPath: '/__zoo_cloud__/model',
      readWriteAccess: false,
    }
    const actions = createLibraryOperations({
      canDuplicateToLibrary: () => true,
      getDuplicateToLibraryTargets: () => [
        { sourceLibrary, library: targetLibrary },
      ],
      duplicateToLibrary: async () => ({
        address: { type: 'cloud', projectId: 'copy' },
        defaultFile: '/memory/second/main.kcl',
      }),
    })
    const dependencies = createCommandDependencies()
    const commands = createProjectCommands({
      ...dependencies,
      getCurrentProjectPath: () => project.projectPath,
      getProjectLibraries: () => [sourceLibrary, targetLibrary],
      projectLibraries: { ...dependencies.projectLibraries, ...actions },
      getProjectCatalogEntries: () => [project],
    })
    const duplicate = commands.find(
      (command) => command.name === 'Duplicate project'
    )
    if (!duplicate) throw new Error('Duplicate project command is missing')

    await runCommand(duplicate, {
      project: project.id,
      library: targetLibrary.id,
    })
    expect(dependencies.navigateToProject).toHaveBeenCalledWith({
      type: 'cloud',
      projectId: 'copy',
    })
  })

  it('defaults project rename titles from the selected entry', () => {
    const homeProject = createCatalogEntry({
      id: 'local:/client-projects/bracket',
      title: 'Client Bracket',
      localProjectName: 'bracket',
      localProjectPath: '/client-projects/bracket',
      libraryIds: ['client-projects'],
    })
    const commands = createProjectCommands({
      ...createCommandDependencies(),
      getProjectCatalogEntries: () => [homeProject],
    })
    const renameCommand = commands.find(
      (command) => command.name === 'Rename project'
    )
    const newTitleArg = renameCommand?.args?.newName as unknown as {
      defaultValue: (
        context: ContextFrom<typeof commandBarMachine>
      ) => string | undefined
    }

    expect(
      newTitleArg.defaultValue({
        argumentsToSubmit: {
          oldName: homeProject.id,
        },
      } as unknown as ContextFrom<typeof commandBarMachine>)
    ).toBe('Client Bracket')
  })

  it('marks the current project directory option as current', () => {
    const dependencies = createCommandDependencies([
      createProject({
        name: 'bracket-directory',
        title: 'Display Bracket',
      }),
      createProject({
        name: 'other-directory',
        title: 'Other Project',
      }),
    ])
    const commands = createProjectCommands({
      ...dependencies,
      getCurrentProjectPath: () => '/projects/bracket-directory',
    })
    const renameCommand = commands.find(
      (command) => command.name === 'Rename project'
    )

    expect(renameCommand && projectOptions(renameCommand, 'oldName')).toEqual([
      {
        name: 'Display Bracket',
        value: 'local:/projects/bracket-directory',
        isCurrent: true,
      },
      {
        name: 'Other Project',
        value: 'local:/projects/other-directory',
        isCurrent: false,
      },
    ])
  })

  it('never treats a vanished catalog ID as a directory during deletion', async () => {
    const deps = createCommandDependencies()
    const project: ProjectCatalogEntry = {
      id: 'cloud:one',
      source: 'remote',
      remoteProjectId: 'one',
      name: 'one',
      status: 'cloud-only',
      readWriteAccess: true,
    }
    const entries = signal([project])
    const command = createProjectCommands({
      ...deps,
      getProjectCatalogEntries: () => entries.value,
    }).find((command) => command.name === 'Delete project')!
    expect(projectOptions(command, 'name')[0].value).toBe(project.id)
    entries.value = []
    expect(await runCommand(command, { name: project.id })).toEqual(
      new Error('This project is no longer available to delete.')
    )
    expect(deps.projectLibraries.delete).not.toHaveBeenCalled()
    expect(deps.projectOperations.deleteProject).not.toHaveBeenCalled()
  })

  it('rejects renaming a cloud project removed after selection', async () => {
    const id = 'cloud:cloud-id'
    const entries = signal<ProjectCatalogEntry[]>([
      {
        id,
        name: 'cloud-id',
        title: 'Cloud Bracket',
        source: 'remote',
        status: 'cloud-only',
        readWriteAccess: true,
      },
    ])
    const dependencies = createCommandDependencies()
    const actions = createLibraryOperations()
    const rename = createProjectCommands({
      ...dependencies,
      projectLibraries: { ...dependencies.projectLibraries, ...actions },
      getProjectCatalogEntries: () => entries.value,
    }).find((command) => command.name === 'Rename project')!

    expect(projectOptions(rename, 'oldName')[0].value).toBe(id)
    entries.value = []

    const result = await runCommand(rename, {
      oldName: id,
      newName: 'New title',
    })
    expect(dependencies.projectOperations.renameProject).not.toHaveBeenCalled()
    expect(result).toEqual(
      new Error('This project is no longer available to rename.')
    )
  })
})

describe('catalog command destinations', () => {
  it('rejects a directory name even when it matches a known project', async () => {
    const deps = createCommandDependencies([createProject({ name: 'plate' })])
    const commands = createProjectCommands(deps)
    const open = commands.find((c) => c.name === 'Open project')!
    const add = commands.find((c) => c.name === 'Import file from URL')!
    expect(await runCommand(open, { name: 'plate' })).toBeInstanceOf(Error)
    expect(
      await runCommand(add, {
        method: 'existingProject',
        projectName: 'plate',
        name: 'part.kcl',
      })
    ).toBeInstanceOf(Error)
    expect(deps.projectLibraries.open).not.toHaveBeenCalled()
    expect(deps.projectOperations.writeFiles).not.toHaveBeenCalled()
    expect(deps.navigateToProject).not.toHaveBeenCalled()
  })

  it('writes to the exact nested destination and opens the unique path returned by the writer', async () => {
    const deps = createCommandDependencies(
      ['plate', 'shop/plate', '../outside', 'locked'].map((name) =>
        createProject({ name, title: 'Plate' })
      )
    )
    const entries = deps
      .getProjectCatalogEntries()
      .map((entry) => ({ ...entry, readWriteAccess: entry.name !== 'locked' }))
    const command = createProjectCommands({
      ...deps,
      getProjectCatalogEntries: () => entries,
    }).find((c) => c.name === 'Import file from URL')!
    expect(
      projectOptions(command, 'projectName').map((option) => option.value)
    ).toEqual(['local:/projects/plate', 'local:/projects/shop/plate'])
    expect(
      projectOptions(command, 'projectName').map((option) => option.name)
    ).toEqual(['Plate (/projects/plate)', 'Plate (/projects/shop/plate)'])
    const root = '/projects/shop/plate'
    deps.projectOperations.writeFiles.mockResolvedValue([root + '/part-1.kcl'])
    const input = {
      method: 'existingProject',
      projectName: 'local:' + root,
      name: 'part.kcl',
      code: 'x = 2',
    }
    await runCommand(command, input)
    expect(deps.projectOperations.writeFiles).toHaveBeenCalledWith(root, [
      { path: 'part.kcl', contents: 'x = 2' },
    ])
    expect(deps.projectSession.openFile).toHaveBeenCalledWith(
      root + '/part-1.kcl',
      { projectPath: root }
    )
    entries[1].readWriteAccess = false
    expect(await runCommand(command, input)).toBeInstanceOf(Error)
    expect(deps.projectOperations.writeFiles).toHaveBeenCalledTimes(1)
  })

  it('creates URL imports through the chosen provider and rejects a stale library', async () => {
    const deps = createCommandDependencies()
    const command = createProjectCommands(deps).find(
      (c) => c.name === 'Import file from URL'
    )!
    const input = { method: 'newProject', name: 'main.kcl', code: 'x = 3' }
    expect(
      await runCommand(command, { ...input, libraryId: 'removed' })
    ).toBeInstanceOf(Error)
    await runCommand(command, { ...input, libraryId: 'local' })
    expect(deps.create).toHaveBeenCalledTimes(1)
    expect(deps.create).toHaveBeenCalledWith(
      expect.objectContaining({
        library: expect.objectContaining({ id: 'local' }),
        initialKclFile: { fileName: 'main.kcl', code: 'x = 3' },
      })
    )
    expect(deps.projectOperations.createProject).not.toHaveBeenCalled()
  })

  it('does not write when the selected project disappears while reading a file', async () => {
    const folders = [createProject({ name: 'plate' })]
    const deps = createCommandDependencies(folders)
    const readFile = vi.fn(async () => {
      folders.pop()
      return new Uint8Array([1])
    })
    const { addKCLFileToProject } = createFileCommands({
      ...deps,
      usesProjectSession: () => false,
      getProject: () => undefined,
      getCurrentProjectLibraryId: () => undefined,
      fileOperations: { readFile, createUniqueDirectory: vi.fn() },
    })
    const result = await runCommand(addKCLFileToProject, {
      method: 'existingProject',
      projectName: 'local:/projects/plate',
      source: 'local',
      files: ['/downloads/part.kcl'],
    })
    expect(readFile).toHaveBeenCalledOnce()
    expect(result).toBeInstanceOf(Error)
    expect(deps.projectOperations.writeFiles).not.toHaveBeenCalled()
    expect(deps.projectSession.openFile).not.toHaveBeenCalled()
  })

  it('creates a project with a KCL entrypoint alongside an imported model', async () => {
    const deps = createCommandDependencies()
    const bytes = new Uint8Array([1, 2, 3])
    const { addKCLFileToProject } = createFileCommands({
      ...deps,
      usesProjectSession: () => false,
      getProject: () => undefined,
      getCurrentProjectLibraryId: () => 'local',
      fileOperations: {
        readFile: async () => bytes,
        createUniqueDirectory: vi.fn(),
      },
    })
    await runCommand(addKCLFileToProject, {
      method: 'newProject',
      newProjectName: 'Plate',
      source: 'local',
      files: ['/downloads/plate.stl'],
    })
    expect(deps.create).toHaveBeenCalledWith(
      expect.objectContaining({
        requestedProjectTitle: 'Plate',
        initialProject: {
          entrypointFilePath: 'main.kcl',
          files: [
            { requestedFileName: 'main.kcl', requestedData: new Uint8Array() },
            { requestedFileName: 'plate.stl', requestedData: bytes },
          ],
        },
      })
    )
    expect(deps.projectOperations.writeFiles).not.toHaveBeenCalled()
  })
})
