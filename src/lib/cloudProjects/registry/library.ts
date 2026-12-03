import type { ProjectLibraryResponse } from '@kittycad/lib'
import { computed, effect, signal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { createElement } from 'react'
import { CloudLibraryCreateButton } from '@src/lib/cloudProjects/CloudLibraryCreateButton'
import { CloudLibraryTrainingDisclosure } from '@src/lib/cloudProjects/CloudLibraryTrainingDisclosure'
import { ContextMenu, ContextMenuItem } from '@src/components/ContextMenu'
import {
  canDeleteCloudLibrary,
  createCloudLibraryDeleteCommand,
  DELETE_CLOUD_LIBRARY_COMMAND,
} from '@src/lib/cloudProjects/libraryDeletion'
import {
  apiProjectLibraries,
  apiProjectLibraryId,
  getApiProjectLibraryId,
} from '@src/lib/cloudProjects/apiProjectLibraries'
import { createCloudLibraryCommand } from '@src/lib/cloudProjects/commands'
import { describeCloudLibrary } from '@src/lib/cloudProjects/libraryPresentation'
import {
  MOVE_PROJECT_COMMAND,
  canMoveCloudProject,
  createCloudProjectLibraryChangeCommand,
  getCloudProjectMoveDestinations,
  UNASSIGNED_ORG_LIBRARY_ID,
  UNASSIGNED_ORG_LIBRARY_TITLE,
  type ShareProjectMove,
  type ShareProjectMoveRequest,
} from '@src/lib/cloudProjects/projectLibraryChange'
import { selectCommand } from '@src/lib/commandUtils'
import { newKclFile } from '@src/lang/project'
import {
  observations as cloudProjectsObservations,
  shareProjectMoveService,
} from '@src/lib/cloudProjects/registry/contract'
import {
  listRemoteProjectLibraries,
  createRemoteProjectLibrary,
  deleteRemoteProjectLibrary,
} from '@src/lib/cloudProjects/runtime/api'
import type { RemoteProject } from '@src/lib/cloudProjects/runtime/types'
import {
  DEFAULT_DEFAULT_LENGTH_UNIT,
  PROJECT_ENTRYPOINT,
} from '@src/lib/constants'
import { getProjectInfo, readAppSettingsFile } from '@src/lib/desktop'
import fsZds from '@src/lib/fs-zds'
import {
  findHomeProjectByPath,
  getHomeProjectDisplayName,
} from '@src/lib/homeProjects'
import { isOffline } from '@src/lib/networkStatus'
import { PATHS } from '@src/lib/paths'
import {
  CLOUD_PROJECT_LIBRARY_TYPE,
  getDefaultCloudProjectLibrarySetting,
  PERSONAL_CLOUD_PROJECT_LIBRARY_ID,
  type ProjectLibrary,
} from '@src/lib/projectLibraries'
import { invalidateProjectLibraryRealizations } from '@src/lib/projectLibraries/registry/invalidation'
import { collectProjectFilesForUpload } from '@src/lib/projectSession/projectFiles'
import { isErr, reportRejection } from '@src/lib/trap'
import { observations as authObservations } from '@src/registry/contracts/auth'
import {
  commandsFacet,
  observations as commandsObservations,
} from '@src/registry/contracts/commands'
import { observations as fileOperationsObservations } from '@src/registry/contracts/fileOperations'
import {
  type HomeProjectEntry,
  type HomeProjectEntryContribution,
  homeProjectEntriesFacet,
  homeProjectLoadingLibraryIdsFacet,
  homeProjectSettledLibraryIdsFacet,
  observations as homeProjectsObservations,
} from '@src/registry/contracts/homeProjects'
import {
  projectLibrarySettingDefaultPoliciesFacet,
  projectLibraryTypesFacet,
  type ProjectLibraryHomeContextMenuProps,
} from '@src/registry/contracts/projectLibraries'
import { observations as routerObservations } from '@src/registry/contracts/router'
import { runtimeService } from '@src/registry/contracts/runtime'
import { observations as wasmObservations } from '@src/registry/contracts/wasm'
import { observeService } from '@src/registry/inputs'
import {
  factory as defineFactory,
  contribute,
  provide,
  type InputOf,
  type Factory,
} from 'plankton'

/** Cloud library entries come from the server; configured legacy disk paths are never opened. */
export default defineFactory({
  dependencies: {
    cloudProjects: cloudProjectsObservations,
    fileOperations: fileOperationsObservations,
    wasm: wasmObservations,
    auth: authObservations,
    router: routerObservations,
    runtime: observeService(runtimeService),
    commands: commandsObservations,
    homeProjects: homeProjectsObservations,
  },
  key: 'cloud-projects-library',
  create: ({
    cloudProjects: cloudProjectsInputs,
    fileOperations: fileOperationsInputs,
    wasm: wasmInputs,
    auth: authInputs,
    router: routerInputs,
    runtime: runtimeInput,
    commands: commandsInputs,
    homeProjects: homeProjectsInputs,
  }) => {
    const cloud = () => cloudProjectsInputs.cloudStorageService.required()
    const operations = () =>
      fileOperationsInputs.fileOperationsService.required()
    const wasm = () =>
      wasmInputs.wasmPromiseFacet.value ??
      Promise.reject(new Error('Missing WASM promise.'))
    const auth = authInputs.authService.current
    const router = routerInputs.routerService.current
    const runtime = runtimeInput.current
    const pathname = computed(() => router.value?.location.value.pathname)
    const organization = computed(() => auth.value?.organization.current.value)
    const remoteLibraries = signal<ProjectLibraryResponse[]>([])
    const personalCloudLibrary = {
      ...getDefaultCloudProjectLibrarySetting(),
      id: PERSONAL_CLOUD_PROJECT_LIBRARY_ID,
    }
    const libraries = computed(() => {
      const available: ProjectLibrary[] = [
        personalCloudLibrary,
        ...apiProjectLibraries(remoteLibraries.value),
      ]
      if (!auth.value?.isLoggedIn.value) return available
      const unassigned =
        cloudProjectsInputs.cloudStorageService.current.value?.projects.value.find(
          (project) =>
            !project.library_id && project.access?.scope === 'organization'
        )
      const organizationId =
        unassigned?.access?.organization_id ?? organization.value?.id
      if (
        unassigned ||
        (organizationId &&
          pathname.value === `${PATHS.LIBRARY}/${UNASSIGNED_ORG_LIBRARY_ID}`)
      ) {
        available.push({
          id: UNASSIGNED_ORG_LIBRARY_ID,
          title: UNASSIGNED_ORG_LIBRARY_TITLE,
          type: CLOUD_PROJECT_LIBRARY_TYPE,
          path: 'zoo://project-libraries/unassigned',
          organizationId,
        })
      }
      return available
    })
    const refreshCatalog = signal(0)
    const libraryIds = computed(() => libraries.value.map(({ id }) => id))
    const settledAccount = signal<
      | {
          id: string | undefined
          projectsLoaded: boolean
        }
      | undefined
    >(undefined)
    let disposed = false
    const finishProjectListing = (
      id: string | undefined,
      projectsLoaded: boolean
    ) => {
      if (!disposed && auth.peek()?.user.peek()?.id === id)
        settledAccount.value = { id, projectsLoaded }
    }
    const moveDestinations = computed(() =>
      getCloudProjectMoveDestinations(libraries.value)
    )
    const moveProject = async (
      id: string,
      libraryId: string | undefined,
      revision: string,
      transferOrganizationId?: string
    ) => {
      const storage = cloud()
      if (!transferOrganizationId) {
        await storage.changeProjectLibrary(id, libraryId, revision)
        await storage.listProjects().catch(reportRejection)
        return
      }

      if (!libraryId || organization.peek()?.id !== transferOrganizationId)
        return Promise.reject(
          new Error(
            'Switch to the destination organization before moving this project.'
          )
        )
      const accountId = auth.peek()?.user.peek()?.id
      let transferred: RemoteProject | undefined
      try {
        transferred = await storage.transferProjectToOrganization(id)
        const sameOrganization =
          auth.peek()?.user.peek()?.id === accountId &&
          organization.peek()?.id === transferOrganizationId &&
          transferred.access?.organization_id === transferOrganizationId
        await (sameOrganization && transferred.metadata_revision
          ? storage.changeProjectLibrary(
              id,
              libraryId,
              transferred.metadata_revision
            )
          : Promise.reject(
              new Error(
                'The organization or project details changed before the library could be assigned.'
              )
            ))
      } catch (cause) {
        if (!transferred) return Promise.reject(cause)
        const location = transferred.library_id
          ? 'its current library'
          : UNASSIGNED_ORG_LIBRARY_TITLE
        const detail = cause instanceof Error ? ` ${cause.message}` : ''
        return Promise.reject(
          new Error(
            `Project ownership transferred. Find it in ${location} and use Move project to retry the library assignment.${detail}`,
            { cause }
          )
        )
      } finally {
        await storage.listProjects().catch(reportRejection)
      }
    }
    const findShareProject = (path: string) =>
      findHomeProjectByPath(
        homeProjectsInputs.homeProjectEntriesFacet.value,
        path
      )
    const remoteForShare = (project: HomeProjectEntry | undefined) =>
      project?.source === 'remote'
        ? cloud().projects.value.find(
            ({ id }) => id === project.remoteProjectId
          )
        : undefined
    const getShareMove = (value: unknown): ShareProjectMove | undefined => {
      const request = value as ShareProjectMoveRequest | undefined
      const accountId = auth.value?.user.value?.id
      const organizationId = organization.value?.id
      if (
        !auth.value?.isLoggedIn.value ||
        isOffline() ||
        !accountId ||
        !organizationId ||
        typeof request?.projectPath !== 'string' ||
        request.accountId !== accountId ||
        request.organizationId !== organizationId
      )
        return

      const project = findShareProject(request.projectPath)
      if (!project) return
      const remote = remoteForShare(project)
      const organizationLibraries = remoteLibraries.value.filter(
        ({ org_id, source }) =>
          org_id === request.organizationId && source === 'zds'
      )
      if (request.moveRevision) {
        const visibleDestinations = moveDestinations.value
        if (
          !remote ||
          remote.access?.organization_id !== request.organizationId ||
          remote.metadata_revision !== request.moveRevision ||
          !canMoveCloudProject(remote, visibleDestinations)
        )
          return
        const destinations = visibleDestinations.filter(
          ({ value }) =>
            value !== remote.library_id &&
            organizationLibraries.some(({ id }) => id === value)
        )
        return destinations.length
          ? { project: remote, destinations }
          : undefined
      }
      if (project.source === 'remote' && remote?.access?.scope !== 'personal')
        return

      const actions = homeProjectsInputs.homeProjectActionsService.current.value
      if (!actions) return
      const targets = actions
        .getDuplicateToLibraryTargets(project)
        .filter(({ library }) =>
          organizationLibraries.some(
            ({ id }) => apiProjectLibraryId(id) === library.id
          )
        )
      const [first] = targets
      if (!first) return
      return {
        name: getHomeProjectDisplayName(project),
        description: first.sourceLibrary.title,
        destinations: targets.map(({ library }) => ({
          name: library.commandLabel ?? library.title,
          value: library.id,
          description: 'Create a copy',
        })),
        copyToLibrary: async (libraryId) => {
          const target = targets.find(({ library }) => library.id === libraryId)
          if (!target)
            return Promise.reject(new Error('Select an organization library.'))
          const currentRouter = router.peek()
          const startingPath = currentRouter?.location.peek().pathname
          const result = await actions.duplicateToLibrary(project, libraryId, {
            successMessage: `Copied to "${target.library.title}". You can delete the original from "${target.sourceLibrary.title}" when you're ready.`,
          })
          if (
            result?.localProjectPath &&
            auth.peek()?.user.peek()?.id === request.accountId &&
            organization.peek()?.id === request.organizationId &&
            currentRouter?.location.peek().pathname === startingPath
          ) {
            const id = cloud().idFor(result.localProjectPath)
            await currentRouter?.navigate(
              `${PATHS.PROJECT}/${encodeURIComponent(id)}`
            )
          }
        },
      }
    }
    const openChangeLibrary = (id: string) => {
      const commands = commandsInputs.commandSystemService.current.value
      if (commands)
        selectCommand(commands, {
          groupId: 'projects',
          name: MOVE_PROJECT_COMMAND,
          argDefaultValues: { project: id },
        })
    }
    const entries = computed<readonly HomeProjectEntryContribution[]>(() => {
      if (!auth.value?.isLoggedIn.value) return []
      const thumbnails = cloud().thumbnails.value
      const destinations = moveDestinations.value
      return cloud().projects.value.map((project) => ({
        id: `cloud:${project.id}`,
        source: 'remote',
        status: 'cloud-only',
        name: project.id,
        title: project.title ?? 'Untitled',
        remoteProjectId: project.id,
        projectPath: fsZds.join(cloud().root, project.id),
        watchThumbnail: () => cloud().watchThumbnail(project.id),
        changeLibrary: canMoveCloudProject(project, destinations)
          ? () => openChangeLibrary(project.id)
          : undefined,
        thumbnail: thumbnails.has(project.id)
          ? {
              type: 'remote',
              url: thumbnails.get(project.id)!,
            }
          : undefined,
        libraryIds: [
          project.library_id
            ? apiProjectLibraryId(project.library_id)
            : project.access?.scope === 'organization'
              ? UNASSIGNED_ORG_LIBRARY_ID
              : PERSONAL_CLOUD_PROJECT_LIBRARY_ID,
        ],
        readWriteAccess: project.access?.can_edit ?? true,
        deleteRemoteOnDelete: true,
        modified:
          typeof project.updated_at === 'string'
            ? Date.parse(project.updated_at)
            : undefined,
      }))
    })
    const projectInfo = async (id: string) => {
      const path = await cloud().openProject(id)
      const project = await getProjectInfo(operations(), path, await wasm(), {
        createMissingEntrypoint: false,
        readOnly: cloud().isReadOnlyProject(id),
      })
      return {
        ...project,
        cloudProjectId: id,
        libraryPath: cloud().root,
        libraryType: CLOUD_PROJECT_LIBRARY_TYPE,
      }
    }
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (
        [...cloud().saves.peek().values()].some(
          (save) => save.state !== 'saved'
        )
      ) {
        event.preventDefault()
        event.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', beforeUnload)
    const _projectLibrarySettingDefaultPoliciesContribution: InputOf<
      typeof projectLibrarySettingDefaultPoliciesFacet
    > = {
      id: 'cloud-projects.defaults',
      priority: 100,
      getDefaultLibraries: ({ isDesktop }) =>
        isDesktop ? undefined : [getDefaultCloudProjectLibrarySetting()],
    } satisfies InputOf<typeof projectLibrarySettingDefaultPoliciesFacet>
    const canCreateCloudLibraries = () => auth.value?.isLoggedIn.value === true
    const canAddProjectsToLibrary = (library: ProjectLibrary) =>
      !library.hiddenByDefault && library.id !== UNASSIGNED_ORG_LIBRARY_ID
    const _projectLibraryTypesContribution: InputOf<
      typeof projectLibraryTypesFacet
    > = {
      type: CLOUD_PROJECT_LIBRARY_TYPE,
      title: 'Cloud',
      icon: 'cloud',
      order: 10,
      describeLibrary: describeCloudLibrary,
      homeDetails: CloudLibraryTrainingDisclosure,
      readRealizations: async () => [],
      operations: {
        refresh: {
          run: async () => {
            if (isOffline())
              return new Error(
                'Connect to the internet to refresh cloud projects.'
              )
            if (!auth.peek()?.isLoggedIn.peek())
              return new Error('Sign in to refresh cloud projects.')
            const storage = cloud()
            if (storage.projectsLoading.peek()) return
            const accountId = auth.peek()?.user.peek()?.id
            refreshCatalog.value += 1
            try {
              await storage.listProjects()
              finishProjectListing(accountId, true)
            } catch (cause) {
              finishProjectListing(accountId, false)
              return new Error('Could not refresh projects. Try again.', {
                cause,
              })
            }
          },
        },
        createProject: {
          isAvailable: ({ library }) => canAddProjectsToLibrary(library),
          run: async ({
            library,
            requestedProjectTitle,
            initialKclFile,
            initialProject,
          }) => {
            const instance = await wasm()
            const settings = await readAppSettingsFile(operations(), instance)
            const code =
              initialKclFile?.code ??
              newKclFile(
                undefined,
                settings.settings?.modeling?.base_unit ??
                  DEFAULT_DEFAULT_LENGTH_UNIT,
                instance
              )
            if (isErr(code)) return Promise.reject(code)
            const archive = initialProject
              ? initialProject.files.map((file) => ({
                  relativePath: file.requestedFileName,
                  data: file.requestedData,
                }))
              : [
                  {
                    relativePath:
                      initialKclFile?.fileName ?? PROJECT_ENTRYPOINT,
                    data: new TextEncoder().encode(code),
                  },
                ]
            const created = await cloud().createProject(
              requestedProjectTitle,
              archive,
              { libraryId: getApiProjectLibraryId(library) }
            )
            return projectInfo(created.id)
          },
        },
        openProject: {
          run: async ({ project }) => {
            if (!project.remoteProjectId) return undefined
            const info = await projectInfo(project.remoteProjectId)
            return {
              localProjectPath: info.path,
              defaultFile: info.default_file,
            }
          },
        },
        renameProject: {
          run: async ({ project, requestedName }) => {
            if (project.remoteProjectId)
              await cloud().renameProject(
                project.remoteProjectId,
                requestedName
              )
          },
        },
        deleteProject: {
          run: async ({ project }) => {
            if (project.remoteProjectId)
              await cloud().deleteProject(project.remoteProjectId)
          },
        },
        duplicateProject: {
          run: async ({ project }) => {
            if (!project.remoteProjectId) return undefined
            const title = `${getHomeProjectDisplayName(project)}-copy`
            const created = await cloud().duplicateProject(
              project.remoteProjectId,
              title
            )
            return {
              name: created.id,
              title,
              message: `Successfully duplicated "${getHomeProjectDisplayName(project)}"`,
            }
          },
        },
        cloneProjectFrom: {
          canCloneProject: ({ project }) => Boolean(project.remoteProjectId),
          run: async ({ project }) => {
            if (!project.remoteProjectId) return undefined
            const info = await projectInfo(project.remoteProjectId)
            return {
              localProjectPath: info.path,
              localProjectName: getHomeProjectDisplayName(project),
              defaultFile: info.default_file,
            }
          },
        },
        cloneProjectTo: {
          isAvailable: ({ library }) => canAddProjectsToLibrary(library),
          run: async ({ library, source, project, requestedProjectTitle }) => {
            const archive =
              source.files ??
              (await collectProjectFilesForUpload({
                fileOperations: operations(),
                projectRoot: source.localProjectPath,
                includeIgnored: true,
              }))
            const created = await cloud().createProject(
              requestedProjectTitle ?? getHomeProjectDisplayName(project),
              archive,
              { libraryId: getApiProjectLibraryId(library) }
            )
            const info = await projectInfo(created.id)
            invalidateProjectLibraryRealizations()
            return {
              localProjectPath: info.path,
              defaultFile: info.default_file,
            }
          },
        },
      },
    } satisfies InputOf<typeof projectLibraryTypesFacet>
    const newLibraryCommand = () =>
      createCloudLibraryCommand({
        enabled: () => canCreateCloudLibraries() && !isOffline(),
        organization: () => organization.value,
        createLibrary: async (name, scope) => {
          const requestAuth = auth.peek()
          const requestAccount = requestAuth?.user.peek()?.id
          const config = {
            enabled: true,
            token: requestAuth?.token.peek(),
            baseUrl: runtime.peek()?.current.peek().apiBaseUrl,
          }
          const created = await createRemoteProjectLibrary(config, name, scope)
          if (
            disposed ||
            auth.peek()?.user.peek()?.id !== requestAccount ||
            runtime.peek()?.current.peek().apiBaseUrl !== config.baseUrl
          )
            return
          if (auth.peek()?.token.peek() === config.token)
            remoteLibraries.value = [
              ...remoteLibraries.peek().filter(({ id }) => id !== created.id),
              created,
            ]
          refreshCatalog.value += 1
        },
      })
    const deletionEnabled = () =>
      Boolean(
        auth.value?.isLoggedIn.value &&
          !isOffline() &&
          settledAccount.value &&
          settledAccount.value.projectsLoaded &&
          settledAccount.value.id === auth.value.user.value?.id &&
          !cloud().projectsLoading.value
      )
    const deleteLibraryCommand = () =>
      createCloudLibraryDeleteCommand({
        enabled: deletionEnabled,
        libraries: () => remoteLibraries.value,
        projects: () => cloud().projects.value,
        deleteLibrary: async (id, revision) => {
          await deleteRemoteProjectLibrary(
            {
              enabled: true,
              token: auth.peek()?.token.peek(),
              baseUrl: runtime.peek()?.current.peek().apiBaseUrl,
            },
            id,
            revision
          )
          refreshCatalog.value += 1
          const currentRouter = router.peek()
          if (
            currentRouter?.location.peek().pathname ===
            `${PATHS.LIBRARY}/${encodeURIComponent(apiProjectLibraryId(id))}`
          )
            void currentRouter.navigate(PATHS.HOME)
        },
      })
    const CloudLibraryHomeContextMenu = ({
      library,
      menuTargetElement,
    }: ProjectLibraryHomeContextMenuProps) => {
      useSignals()
      const remote = remoteLibraries.value.find(
        (remote) => remote.id === getApiProjectLibraryId(library)
      )
      if (
        !deletionEnabled() ||
        !remote ||
        !canDeleteCloudLibrary(remote, cloud().projects.value)
      )
        return null
      const onDelete = () => {
        const commands = commandsInputs.commandSystemService.current.value
        if (commands)
          selectCommand(commands, {
            groupId: 'projects',
            name: DELETE_CLOUD_LIBRARY_COMMAND,
            argDefaultValues: { library: remote.id },
          })
      }
      return createElement(ContextMenu, {
        menuTargetElement,
        items: [
          createElement(ContextMenuItem, {
            key: 'delete-library',
            icon: 'trash',
            'data-testid': 'project-library-context-delete',
            onClick: onDelete,
            children: 'Delete library',
          }),
        ],
      })
    }
    return {
      start: () => {
        const onVisibilityChange = () => {
          if (!document.hidden) refreshCatalog.value += 1
        }
        document.addEventListener('visibilitychange', onVisibilityChange)
        let scope: string | undefined
        const stopCatalog = effect(() => {
          const token = auth.value?.token.value
          const account = auth.value?.user.value?.id
          const baseUrl = runtime.value?.current.value.apiBaseUrl
          const loggedIn = auth.value?.isLoggedIn.value
          void refreshCatalog.value
          const nextScope = JSON.stringify([token, account, baseUrl, loggedIn])
          if (scope !== nextScope) {
            scope = nextScope
            remoteLibraries.value = []
          }
          if (!loggedIn || !token) return
          const controller = new AbortController()
          const config = { enabled: true, token, baseUrl }
          void listRemoteProjectLibraries(config, controller.signal)
            .then((result) => {
              if (!controller.signal.aborted && !disposed)
                remoteLibraries.value = result
            })
            .catch((error: unknown) => {
              if (!controller.signal.aborted && !disposed)
                reportRejection(error)
            })
          return () => controller.abort()
        })
        const stopProjects = effect(() => {
          const loggedIn = auth.value?.isLoggedIn.value
          const token = auth.value?.token.value
          const path = pathname.value
          void token
          if (
            !loggedIn ||
            !(path === PATHS.HOME || path?.startsWith(`${PATHS.LIBRARY}/`))
          )
            return
          const accountId = auth.value?.user.value?.id
          const storage = cloud()
          if (storage.projectsLoading.peek()) return
          void storage
            .listProjects()
            .then(() => finishProjectListing(accountId, true))
            .catch((error: unknown) => {
              reportRejection(error)
              finishProjectListing(accountId, false)
            })
        })
        return () => {
          stopCatalog()
          stopProjects()
          document.removeEventListener('visibilitychange', onVisibilityChange)
        }
      },
      items: [
        contribute(commandsFacet, newLibraryCommand, {
          key: 'cloud-projects.create-library',
        }),
        contribute(commandsFacet, deleteLibraryCommand, {
          key: 'cloud-projects.delete-library',
        }),
        contribute(
          commandsFacet,
          () =>
            createCloudProjectLibraryChangeCommand({
              projects: auth.value?.isLoggedIn.value
                ? cloud().projects.value
                : [],
              destinations: moveDestinations.value,
              changeLibrary: moveProject,
              getShareMove,
            }),
          { key: 'cloud-projects.change-project-library' }
        ),
        provide(shareProjectMoveService, {
          getMoveAction: (projectPath) => {
            const accountId = auth.value?.user.value?.id
            const organizationId = organization.value?.id
            const commands = commandsInputs.commandSystemService.current.value
            if (!accountId || !organizationId || !commands) return
            const remote = remoteForShare(findShareProject(projectPath))
            const sharing: ShareProjectMoveRequest = {
              projectPath,
              accountId,
              organizationId,
            }
            if (remote?.access?.organization_id === organizationId)
              sharing.moveRevision = remote.metadata_revision
            const move = getShareMove(sharing)
            if (!move) return
            return {
              copy: 'copyToLibrary' in move,
              open: () =>
                selectCommand(commands, {
                  groupId: 'projects',
                  name: MOVE_PROJECT_COMMAND,
                  argDefaultValues: { sharing },
                }),
            }
          },
        }),
        contribute(
          homeProjectSettledLibraryIdsFacet,
          () => {
            const account = settledAccount.value
            return auth.value?.isLoggedIn.value &&
              account &&
              account.id === auth.value.user.value?.id
              ? libraryIds.value
              : []
          },
          {
            key: 'cloud-projects.settled',
          }
        ),
        contribute(
          homeProjectLoadingLibraryIdsFacet,
          () =>
            auth.value?.isLoggedIn.value && cloud().projectsLoading.value
              ? libraryIds.value
              : [],
          {
            key: 'cloud-projects.loading',
          }
        ),
        contribute(homeProjectEntriesFacet, () => entries.value, {
          key: 'cloud-projects.entries',
        }),
        contribute(
          projectLibrarySettingDefaultPoliciesFacet,
          () => _projectLibrarySettingDefaultPoliciesContribution
        ),
        contribute(projectLibraryTypesFacet, () => ({
          ..._projectLibraryTypesContribution,
          libraries: libraries.value,
          homeContextMenu: CloudLibraryHomeContextMenu,
          homeSection: {
            title: 'Cloud Libraries',
            CreateButton: canCreateCloudLibraries()
              ? CloudLibraryCreateButton
              : undefined,
          },
        })),
      ],
      dispose: () => {
        disposed = true
        window.removeEventListener('beforeunload', beforeUnload)
      },
    }
  },
}) satisfies Factory
