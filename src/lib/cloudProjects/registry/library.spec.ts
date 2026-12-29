import { runCommand } from '@src/lib/commands/operation'
import { shellAddress } from '@src/lib/navigation/selection'
import {
  homeProjectActionsService,
  type HomeProjectActionsService,
} from '@src/lib/homeProjects/registry/contract'
import {
  clearSessionExpiredNotice,
  sessionExpiredNotice,
} from '@src/lib/sessionExpired'
import { provide, Registry } from 'plankton'
import { signal } from '@preact/signals-core'
import type { RenameProjectLibraryRequest, UserOrgInfo } from '@kittycad/lib'
import {
  CREATE_CLOUD_LIBRARY_COMMAND,
  SET_LIBRARY_DESCRIPTION_COMMAND,
} from '@src/lib/cloudProjects/commands'
import {
  authService,
  type AuthRegistryService,
} from '@src/lib/auth/registry/contract'
import {
  cloudStorageService,
  type CloudStorageService,
} from '@src/lib/cloudProjects/registry/contract'
import { projectCatalogEntriesFacet } from '@src/lib/projectLibraries/registry/catalog'
import {
  getProjectLibraryOperation,
  projectLibraryTypesFacet,
} from '@src/lib/projectLibraries/registry/contract'
import {
  runtimeService,
  type RuntimeRegistryService,
} from '@src/registry/contracts/runtime'
import cloudProjects from '@src/lib/cloudProjects/registry/library'
import { afterEach, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { createElement } from 'react'
import saveStatus from '@src/lib/projectSession/registry/saveStatus'
import { appHeaderStartItemsFacet } from '@src/lib/appHeader/registry/contract'
import {
  projectSession,
  type ProjectSessionService,
} from '@src/registry/contracts/projectSession'
import {
  BASE_COMMAND_SCOPE,
  commandSystemService,
  commandsFacet,
  isCommandSearchable,
  type CommandSystemService,
} from '@src/registry/contracts/commands'
import { DELETE_CLOUD_LIBRARY_COMMAND } from '@src/lib/cloudProjects/libraryDeletion'
import { MOVE_PROJECT_COMMAND } from '@src/lib/cloudProjects/projectLibraryChange'
import {
  routerService,
  type RouterRegistryService,
} from '@src/lib/navigation/registry/contract'
import { PATHS } from '@src/lib/navigation/paths'
import { PERSONAL_CLOUD_PROJECT_LIBRARY_ID } from '@src/lib/projectLibraries'
import type { RemoteProjectSummary } from '@src/lib/cloudProjects/runtime/types'
import type { MachineManager } from '@src/lib/MachineManager'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { commandBarMachine } from '@src/machines/commandBarMachine'
import { createActor } from 'xstate'

vi.mock('@src/lib/fs-zds', async () => ({
  default: (await import('@chainner/node-path')).posix,
}))

let registry: Registry | undefined
afterEach(async () => {
  await registry?.dispose()
  vi.unstubAllGlobals()
  clearSessionExpiredNotice()
})

it('omits root .zoo artifacts from the cloud duplicate archive', async () => {
  const stop = new Error('Stop after checking the upload')
  const createProject = vi.fn().mockRejectedValue(stop)
  registry = new Registry()
  await registry.configure([
    cloudProjects,
    provide(cloudStorageService, {
      createProject,
    } as unknown as CloudStorageService),
  ])
  const type = registry.get(projectLibraryTypesFacet).get('cloud')
  const library = type?.libraries?.find(
    ({ id }) => id === PERSONAL_CLOUD_PROJECT_LIBRARY_ID
  )
  if (!library) throw new Error('Expected the Personal Cloud library')
  const duplicate = getProjectLibraryOperation(type, library, 'cloneProjectTo')
  if (!duplicate) throw new Error('Expected the cloud clone operation')
  const encoder = new TextEncoder()
  const files = [
    ['main.kcl', '// project'],
    ['.gitignore', 'ignored.kcl\n'],
    ['ignored.kcl', '// project dependency'],
    ['parts/.zoo/notes.txt', 'user file'],
  ].map(([relativePath, text]) => ({
    relativePath,
    data: encoder.encode(text),
  }))
  await expect(
    duplicate.run({
      library,
      sourceLibrary: library,
      project: {
        id: 'cloud:original',
        name: 'Original',
        source: 'remote',
        status: 'cloud-only',
        remoteProjectId: 'original',
        libraryIds: [library.id],
        readWriteAccess: true,
      },
      source: {
        localProjectPath: '/__zoo_cloud__/original',
        localProjectName: 'Original',
        files: [
          ...files,
          { relativePath: '.zoo/.gitignore', data: encoder.encode('*\n') },
          { relativePath: '.zoo/thumbnail.png', data: new Uint8Array([1]) },
        ],
      },
    })
  ).rejects.toBe(stop)
  expect(createProject).toHaveBeenCalledExactlyOnceWith('Original', files, {
    libraryId: undefined,
  })
})

it.each(['success', 'failure', 'superseded success'] as const)(
  'edits populated libraries and keeps Delete visible after project list %s',
  async (initialListing) => {
    let deleted = false
    let conflict = true
    const remoteLibrary = {
      id: 'empty',
      name: 'Designs',
      description: '**Library notes**' as string | null,
      source: 'zds',
      can_manage: true,
      revision: 'library-revision',
    }
    const patches: RenameProjectLibraryRequest[] = []
    const renamedTitle = 'Renamed designs'
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input, init) => {
        if (init?.method === 'PATCH') {
          const body = JSON.parse(
            String(init.body)
          ) as RenameProjectLibraryRequest
          const { name, description, expected_revision } = body
          if (
            String(input) !== 'https://api.test/user/project-libraries/empty' ||
            expected_revision !== remoteLibrary.revision
          )
            return Response.json({}, { status: 409 })
          patches.push(body)
          if (name !== undefined) remoteLibrary.name = name
          if (description !== undefined) remoteLibrary.description = description
          remoteLibrary.revision = `library-revision-${patches.length}`
          return Response.json(remoteLibrary)
        }
        if (init?.method === 'DELETE') {
          if (conflict)
            return Response.json(
              { message: 'Library is not empty' },
              { status: 409 }
            )
          deleted = true
          return new Response(null, { status: 204 })
        }
        return Response.json({
          items: deleted ? [] : [remoteLibrary],
          next_page: null,
        })
      })
    )
    const listing = Promise.withResolvers<RemoteProjectSummary[]>()
    const projects = signal<RemoteProjectSummary[]>([])
    const projectsLoading = signal(false)
    const projectListStatus =
      signal<CloudStorageService['projectListStatus']['value']>('unloaded')
    const listProjects = vi
      .fn()
      .mockImplementationOnce(() => {
        projectsLoading.value = true
        return listing.promise.finally(() => {
          projectsLoading.value = false
        })
      })
      .mockImplementation(async () => {
        projectListStatus.value = 'loaded'
        return []
      })
    const navigate = vi.fn()
    const commandBar = createActor(commandBarMachine, {
      input: {
        commands: [],
        wasmInstancePromise: Promise.resolve({} as ModuleType),
        machineManager: {} as MachineManager,
      },
    })
    const send = vi.spyOn(commandBar, 'send')
    registry = new Registry()
    await registry.configure([
      cloudProjects,
      provide(
        commandSystemService,
        commandBar as unknown as CommandSystemService
      ),
      provide(authService, {
        user: signal({ id: 'user' }),
        token: signal('token'),
        isLoggedIn: signal(true),
        organization: {
          current: signal(undefined),
          loading: signal(false),
          error: signal(undefined),
          refresh: vi.fn(async () => {}),
        },
      } as unknown as AuthRegistryService),
      provide(runtimeService, {
        current: signal({ apiBaseUrl: 'https://api.test' }),
      } as unknown as RuntimeRegistryService),
      provide(routerService, {
        selection: signal({
          options: [['library', 'cloud-library-empty']],
          shell: shellAddress(PATHS.HOME),
        }),
        navigate,
      } as unknown as RouterRegistryService),
      provide(cloudStorageService, {
        projects,
        projectsLoading,
        projectListStatus,
        listProjects,
        thumbnails: signal(new Map()),
        root: '/__zoo_cloud__',
        saves: signal(new Map()),
      } as unknown as CloudStorageService),
    ])
    const libraryTypes = registry.observe(projectLibraryTypesFacet)
    const libraries = () => libraryTypes.value.get('cloud')?.libraries ?? []
    await vi.waitFor(() => expect(libraries()).toHaveLength(2))
    const personalCloud = libraries().find(
      ({ id }) => id === PERSONAL_CLOUD_PROJECT_LIBRARY_ID
    )!
    const library = libraries().find(
      (library) => library.id === 'cloud-library-empty'
    )!
    const Menu = registry.get(projectLibraryTypesFacet).get('cloud')!.homeMenu!
    const view = render(createElement(Menu, { library, key: library.id }))
    const openMenu = (title = library.title) =>
      fireEvent.click(
        screen.getByRole('button', { name: `Actions for ${title}` })
      )
    const deleteItem = () =>
      screen.findByRole('menuitem', { name: /Delete library/ })
    const expectDisabledDelete = async (reason: string) => {
      const item = await deleteItem()
      expect(item).toBeDisabled()
      expect(screen.getByText(reason)).toBeInTheDocument()
      const sends = send.mock.calls.length
      fireEvent.click(item)
      expect(send).toHaveBeenCalledTimes(sends)
    }
    if (initialListing === 'success') {
      view.rerender(
        createElement(Menu, { library: personalCloud, key: personalCloud.id })
      )
      openMenu(personalCloud.title)
      await expectDisabledDelete(
        'Personal Cloud is built in and cannot be deleted.'
      )
      expect(
        screen.queryByRole('menuitem', { name: 'Rename library' })
      ).toBeNull()
      expect(
        screen.queryByRole('menuitem', { name: 'Set library description' })
      ).toBeNull()
      view.rerender(createElement(Menu, { library, key: library.id }))
    }
    openMenu()
    await expectDisabledDelete('Wait for cloud projects to finish loading.')
    await act(async () => {
      projectListStatus.value =
        initialListing === 'success' ? 'loaded' : 'failed'
      if (initialListing === 'failure')
        listing.reject(new Error('Project list failed'))
      else listing.resolve([])
      await listing.promise.catch(() => undefined)
    })
    const command = () =>
      registry!
        .get(commandsFacet)
        .find((command) => command.name === DELETE_CLOUD_LIBRARY_COMMAND)!
    if (initialListing !== 'success') {
      expect(command().disabled).toBe(true)
      await expectDisabledDelete(
        'Refresh Cloud Libraries on Home to check whether this library is empty.'
      )
      await act(async () => {
        await libraryTypes.value.get('cloud')!.operations!.refresh!.run({
          library,
        })
      })
    }
    await vi.waitFor(() => expect(command().disabled).toBe(false))
    commandBar.start()
    try {
      commandBar.send({
        type: 'Add commands',
        data: { commands: [...registry.get(commandsFacet)] },
      })
      const enabledDelete = await deleteItem()
      expect(enabledDelete).toBeEnabled()
      fireEvent.click(enabledDelete)
      expect(commandBar.getSnapshot().context.selectedCommand?.name).toBe(
        DELETE_CLOUD_LIBRARY_COMMAND
      )
      expect(commandBar.getSnapshot().context.argumentsToSubmit.library).toBe(
        'empty'
      )
      commandBar.send({ type: 'Close' })
      act(() => {
        projects.value = [{ id: 'project', library_id: 'empty' }]
      })
      openMenu()
      await expectDisabledDelete(
        'Move or delete all projects in this library first.'
      )
      const expectPrefilledName = () => {
        const { context } = commandBar.getSnapshot()
        const name = context.currentArgument
        expect(name?.name).toBe('name')
        expect(
          name?.inputType === 'string' &&
            typeof name.defaultValue === 'function' &&
            name.defaultValue(context)
        ).toBe('Designs')
      }
      fireEvent.click(screen.getByRole('menuitem', { name: /Rename library/ }))
      expectPrefilledName()

      const renameCommand = commandBar.getSnapshot().context.selectedCommand!
      expect(
        isCommandSearchable(renameCommand, new Set([BASE_COMMAND_SCOPE]))
      ).toBe(true)
      commandBar.send({ type: 'Close' })
      commandBar.send({ type: 'Open' })
      commandBar.send({
        type: 'Select command',
        data: { command: renameCommand },
      })
      const libraryArg = commandBar.getSnapshot().context.currentArgument
      expect(libraryArg?.name).toBe('library')
      expect(
        libraryArg?.inputType === 'options' && libraryArg.options
      ).toMatchObject([{ name: 'Designs (Personal)', value: 'empty' }])
      commandBar.send({ type: 'Submit argument', data: { library: 'empty' } })
      await vi.waitFor(expectPrefilledName)

      commandBar.send({ type: 'Submit argument', data: { name: renamedTitle } })
      await vi.waitFor(() =>
        expect(libraries()).toContainEqual(
          expect.objectContaining({ id: library.id, title: renamedTitle })
        )
      )

      if (initialListing === 'success') {
        const descriptionCommand = registry
          .get(commandsFacet)
          .find(({ name }) => name === SET_LIBRARY_DESCRIPTION_COMMAND)!
        expect(
          isCommandSearchable(descriptionCommand, new Set([BASE_COMMAND_SCOPE]))
        ).toBe(true)
        commandBar.send({ type: 'Open' })
        commandBar.send({
          type: 'Select command',
          data: { command: descriptionCommand },
        })
        expect(commandBar.getSnapshot().context.currentArgument?.name).toBe(
          'library'
        )
        commandBar.send({
          type: 'Submit argument',
          data: { library: remoteLibrary.id },
        })
        await vi.waitFor(() => {
          const { context } = commandBar.getSnapshot()
          const description = context.currentArgument
          expect(description?.name).toBe('description')
          expect(
            description?.inputType === 'text' &&
              typeof description.defaultValue === 'function' &&
              description.defaultValue(context)
          ).toBe('**Library notes**')
        })
        expect(patches).toHaveLength(1)

        commandBar.send({ type: 'Submit argument', data: { description: '' } })
        await vi.waitFor(() =>
          expect(libraries()).toContainEqual(
            expect.objectContaining({
              id: library.id,
              title: renamedTitle,
              presentation: expect.objectContaining({
                descriptionMarkdown: undefined,
              }),
            })
          )
        )
        expect(patches[1]).toEqual({
          description: null,
          expected_revision: 'library-revision-1',
        })

        openMenu()
        fireEvent.click(
          await screen.findByRole('menuitem', {
            name: /Set library description/,
          })
        )
        const { currentArgument, argumentsToSubmit } =
          commandBar.getSnapshot().context
        expect(currentArgument?.name).toBe('description')
        expect(argumentsToSubmit.library).toBe(remoteLibrary.id)
      }
    } finally {
      commandBar.stop()
    }
    act(() => {
      projects.value = []
    })
    await expect(
      runCommand(command(), { library: 'empty' })
    ).resolves.toMatchObject({
      status: 409,
    })
    expect(libraries()).toContainEqual(
      expect.objectContaining({ id: library.id })
    )
    expect(navigate).not.toHaveBeenCalled()
    conflict = false
    await runCommand(command(), { library: 'empty' })
    await vi.waitFor(() => expect(libraries()).toHaveLength(1))
    expect(navigate).toHaveBeenCalledExactlyOnceWith(PATHS.HOME)
    view.unmount()
  }
)
it('discovers paged libraries, groups read-only projects, and drops an old account catalog response', async () => {
  const oldRequest = Promise.withResolvers<Response>()
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({
        items: [{ id: 'dataset', name: 'Dataset', source: 'org_dataset' }],
        next_page: 'next cursor',
      })
    )
    .mockResolvedValueOnce(
      Response.json({
        items: [
          { id: 'factory', name: 'Jobs', source: 'factory_portal' },
          { id: 'future', name: 'Future', source: 'new_source' },
          { id: 'workshop', name: 'Workshop', source: 'zds', user_id: 'first' },
          { id: 'team', name: 'Team', source: 'zds', org_id: 'organization-a' },
        ],
        next_page: null,
      })
    )
    .mockReturnValueOnce(oldRequest.promise)
    .mockImplementation(async () =>
      Response.json({
        items: [{ id: 'second', name: 'Second account' }],
        next_page: null,
      })
    )
  vi.stubGlobal('fetch', fetchMock)
  const user = signal({ id: 'first' })
  const token = signal('first-token')
  const activeOrganization = {
    id: 'organization-a',
    name: 'Design team',
    role: 'member',
    created_at: '2026-11-23T00:00:00Z',
    updated_at: '2026-11-23T00:00:00Z',
  } satisfies UserOrgInfo
  const organization = signal<UserOrgInfo | undefined>(undefined)
  const send = vi.fn()
  const datasetProject = {
    id: 'model',
    library_id: 'dataset',
    title: 'Model',
    access: {
      scope: 'organization',
      can_edit: false,
      can_delete: false,
      can_manage_organization: false,
    },
  } satisfies RemoteProjectSummary
  const personalProject = {
    id: 'personal-model',
    metadata_revision: 'metadata-revision',
    access: {
      scope: 'personal',
      can_edit: true,
      can_delete: true,
      can_manage_organization: false,
    },
  } satisfies RemoteProjectSummary
  let serverProject: RemoteProjectSummary = personalProject
  const projects = signal<RemoteProjectSummary[]>([
    datasetProject,
    serverProject,
  ])
  const transferProjectToOrganization = vi.fn(async () => {
    serverProject = {
      ...personalProject,
      metadata_revision: 'transferred-revision',
      access: {
        ...personalProject.access,
        scope: 'organization',
        organization_id: activeOrganization.id,
        can_manage_organization: true,
      },
    }
    return serverProject
  })
  const transferProjectToPersonal = vi.fn<
    CloudStorageService['transferProjectToPersonal']
  >(async (_id, needsRevision) => {
    serverProject = {
      ...personalProject,
      metadata_revision: 'personal-revision',
      access: { ...personalProject.access, can_manage_organization: true },
    }
    return needsRevision ? serverProject : undefined
  })
  const changeProjectLibrary = vi.fn<
    CloudStorageService['changeProjectLibrary']
  >(async (_id, libraryId) => {
    serverProject = { ...serverProject, library_id: libraryId }
  })
  const listProjects = async () => {
    projects.value = [datasetProject, serverProject]
    return projects.value
  }
  registry = new Registry()
  await registry.configure([
    cloudProjects,
    saveStatus,
    provide(projectSession, {
      project: signal({
        path: '/__zoo_cloud__/model',
        executingEditor: signal(undefined),
      }),
      storageFor: () => ({
        writeAvailability: signal({
          writable: false,
          reason: 'View-only project.',
        }),
      }),
    } as unknown as ProjectSessionService),
    provide(commandSystemService, { send } as unknown as CommandSystemService),
    provide(homeProjectActionsService, {
      canDuplicateToLibrary: () => true,
    } as unknown as HomeProjectActionsService),
    provide(authService, {
      user,
      token,
      isLoggedIn: signal(true),
      organization: {
        current: organization,
        loading: signal(false),
        error: signal(undefined),
        refresh: vi.fn(async () => {}),
      },
    } as unknown as AuthRegistryService),
    provide(runtimeService, {
      current: signal({ apiBaseUrl: 'https://api.test' }),
    } as unknown as RuntimeRegistryService),
    provide(cloudStorageService, {
      projects,
      projectListStatus: signal('loaded'),
      projectsLoading: signal(false),
      thumbnails: signal(new Map()),
      root: '/__zoo_cloud__',
      idFor: () => 'model',
      isReadOnlyProject: () => true,
      saves: signal(new Map()),
      transferProjectToOrganization,
      transferProjectToPersonal,
      changeProjectLibrary,
      listProjects,
    } as unknown as CloudStorageService),
  ])
  const libraryTypes = registry.observe(projectLibraryTypesFacet)
  const libraries = () => libraryTypes.value.get('cloud')?.libraries ?? []
  await vi.waitFor(() => expect(libraries()).toHaveLength(6))
  expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
    'https://api.test/user/project-libraries',
    'https://api.test/user/project-libraries?page_token=next+cursor',
  ])
  expect(
    new Headers(fetchMock.mock.calls[0][1]?.headers).get('Authorization')
  ).toBe('Bearer first-token')
  const createLibrary = registry
    .get(commandsFacet)
    .find((command) => command.name === CREATE_CLOUD_LIBRARY_COMMAND)
  const owner = createLibrary?.args?.scope
  if (owner?.inputType !== 'options' || typeof owner.options !== 'function')
    throw new Error('Expected library owner options')
  const ownerOptions = owner.options
  const ownerNames = () =>
    ownerOptions({ argumentsToSubmit: {} }).map((option) => option.name)
  expect(ownerNames()).toEqual(['Personal'])
  organization.value = activeOrganization
  expect(ownerNames()).toEqual(['Personal', 'Design team'])
  organization.value = undefined
  expect(ownerNames()).toEqual(['Personal'])
  expect(fetchMock).toHaveBeenCalledTimes(2)
  const type = libraryTypes.value.get('cloud')
  expect(
    libraries()
      .filter((library) => library.hiddenByDefault)
      .map((library) => library.id)
  ).toEqual(['cloud-library-factory'])
  const factoryLibrary = libraries().find(
    (library) => library.id === 'cloud-library-factory'
  )!
  const entries = registry.get(projectCatalogEntriesFacet)
  expect(entries).toEqual([
    expect.objectContaining({
      remoteProjectId: 'model',
      libraryIds: ['cloud-library-dataset'],
      readWriteAccess: false,
    }),
    expect.objectContaining({ remoteProjectId: 'personal-model' }),
  ])
  expect(
    getProjectLibraryOperation(type, factoryLibrary, 'createProject')
  ).toBeUndefined()
  expect(
    getProjectLibraryOperation(type, factoryLibrary, 'cloneProjectTo')
  ).toBeUndefined()
  const dataset = libraries().find(
    (library) => library.id === 'cloud-library-dataset'
  )!
  expect(
    getProjectLibraryOperation(type, dataset, 'createProject')
  ).toBeDefined()
  expect(
    getProjectLibraryOperation(
      type,
      dataset,
      'cloneProjectFrom'
    )?.canCloneProject?.({ library: dataset, project: entries[0] })
  ).toBe(true)
  const [{ Component }] = registry.get(appHeaderStartItemsFacet)
  const view = render(createElement(Component, { className: '' }))
  fireEvent.click(
    screen.getByRole('button', { name: 'Create an editable copy' })
  )
  expect(send).toHaveBeenCalledWith({
    type: 'Find and select command',
    data: {
      groupId: 'projects',
      name: 'Duplicate project',
      argDefaultValues: { project: entries[0].id },
    },
  })
  view.unmount()

  const moveCommand = () =>
    registry!
      .get(commandsFacet)
      .find(({ name }) => name === MOVE_PROJECT_COMMAND)!
  const selection = { project: 'personal-model' }
  expect(entries[0].changeLibrary).toBeUndefined()
  entries[1].changeLibrary?.()
  expect(send).toHaveBeenLastCalledWith({
    type: 'Find and select command',
    data: {
      groupId: 'projects',
      name: MOVE_PROJECT_COMMAND,
      argDefaultValues: selection,
    },
  })
  const destinationIds = () => {
    const destination = moveCommand().args?.destination
    if (
      destination?.inputType !== 'options' ||
      typeof destination.options !== 'function'
    )
      throw new Error('Expected destination options')
    return destination
      .options({ argumentsToSubmit: selection })
      .map(({ value }) => value)
  }
  const projectOnHome = () =>
    registry!
      .get(projectCatalogEntriesFacet)
      .find(({ remoteProjectId }) => remoteProjectId === selection.project)
  expect(destinationIds().toSorted()).toEqual([
    'dataset',
    'future',
    'team',
    'workshop',
  ])
  const moveToTeam = { ...selection, destination: 'team' }
  await expect(runCommand(moveCommand(), moveToTeam)).resolves.toMatchObject({
    message: expect.stringContaining('Switch to the destination organization'),
  })

  organization.value = activeOrganization
  const transferError = new Error('Ownership transfer was rejected')
  transferProjectToOrganization.mockRejectedValueOnce(transferError)
  await expect(runCommand(moveCommand(), moveToTeam)).resolves.toBe(
    transferError
  )

  changeProjectLibrary.mockRejectedValueOnce(
    new Error('Library assignment was rejected')
  )
  await expect(runCommand(moveCommand(), moveToTeam)).resolves.toMatchObject({
    message: expect.stringContaining('Unassigned projects'),
  })
  expect(changeProjectLibrary).toHaveBeenCalledExactlyOnceWith(
    'personal-model',
    'team',
    'transferred-revision'
  )
  expect(libraries()).toContainEqual(
    expect.objectContaining({
      id: 'cloud-org-unassigned',
      title: 'Unassigned projects',
    })
  )
  expect(projectOnHome()).toMatchObject({
    libraryIds: ['cloud-org-unassigned'],
    changeLibrary: expect.any(Function),
  })

  transferProjectToOrganization.mockClear()
  await expect(runCommand(moveCommand(), moveToTeam)).resolves.toBeUndefined()
  expect(transferProjectToOrganization).not.toHaveBeenCalled()
  expect(destinationIds()).toEqual([
    PERSONAL_CLOUD_PROJECT_LIBRARY_ID,
    'dataset',
    'future',
    'workshop',
  ])
  await expect(
    runCommand(moveCommand(), { ...selection, destination: 'workshop' })
  ).resolves.toBeUndefined()
  expect(changeProjectLibrary).toHaveBeenLastCalledWith(
    'personal-model',
    'workshop',
    'personal-revision'
  )
  expect(projectOnHome()?.libraryIds).toEqual(['cloud-library-workshop'])

  await expect(runCommand(moveCommand(), moveToTeam)).resolves.toBeUndefined()
  changeProjectLibrary.mockClear()
  await expect(
    runCommand(moveCommand(), {
      ...selection,
      destination: PERSONAL_CLOUD_PROJECT_LIBRARY_ID,
    })
  ).resolves.toBeUndefined()
  expect(changeProjectLibrary).not.toHaveBeenCalled()
  expect(projectOnHome()?.libraryIds).toEqual([
    PERSONAL_CLOUD_PROJECT_LIBRARY_ID,
  ])
  organization.value = undefined

  document.dispatchEvent(new Event('visibilitychange'))
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3))
  user.value = { id: 'second' }
  token.value = 'second-token'
  expect(
    libraries().some((library) => library.id === 'cloud-library-dataset')
  ).toBe(false)
  expect(moveCommand().disabled).toBe(true)
  await vi.waitFor(() =>
    expect(
      libraries().some((library) => library.id === 'cloud-library-second')
    ).toBe(true)
  )
  oldRequest.resolve(
    Response.json({ message: 'Old token expired' }, { status: 401 })
  )
  await new Promise<void>((resolve) => queueMicrotask(resolve))
  expect(libraries().map((library) => library.id)).toEqual([
    'cloud-personal',
    'cloud-library-second',
  ])
  expect(sessionExpiredNotice.value).toBeUndefined()

  const created = { id: 'designs', name: 'Designs', source: 'zds' }
  const refreshedCatalog = Promise.withResolvers<Response>()
  fetchMock
    .mockResolvedValueOnce(Response.json(created, { status: 201 }))
    .mockReturnValueOnce(refreshedCatalog.promise)
  try {
    await runCommand(createLibrary!, { name: 'Designs' })
    expect(libraries().map((library) => library.id)).toEqual([
      'cloud-personal',
      'cloud-library-designs',
      'cloud-library-second',
    ])
  } finally {
    refreshedCatalog.resolve(
      Response.json({
        items: [created, { id: 'second', name: 'Second account' }],
        next_page: null,
      })
    )
  }
})
