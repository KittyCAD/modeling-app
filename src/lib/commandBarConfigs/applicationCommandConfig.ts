import { deferOperation } from '@src/lib/commands/operation'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { createAddFileToProjectCommand } from '@src/lib/projectSession/addFileToProject'
import { projectRoute } from '@src/lib/navigation/paths'
import { selectCommand } from '@src/lib/commandUtils'
import { getHomeProjectDisplayName } from '@src/lib/homeProjects'
import { createProjectLibraryArgument } from '@src/lib/homeProjects/commands'
import env, {
  getBrowserApiOverrideDomain,
  getApiSubdomainOverride,
} from '@src/env'
import type { App } from '@src/lib/app'
import type { Command } from '@src/lib/commandTypes'
import {
  EXPORT_PROJECT_ARCHIVE_COMMAND,
  EXPORT_PROJECT_ARCHIVE_ICON,
  EXPORT_PROJECT_ARCHIVE_LABEL,
} from '@src/lib/constants'
import {
  isPathNotFoundError,
  applyApiSubdomainOverride,
  writeEnvironmentConfigurationKittycadWebSocketUrl,
  writeEnvironmentConfigurationZookeeperWebSocketUrl,
  writeEnvironmentFile,
} from '@src/lib/desktop'
import { exportProjectZip } from '@src/lib/exportProjectZip'
import { FileAlreadyExists } from '@src/lib/fileSystem/fileOperations'
import fsZds from '@src/lib/fs-zds'
import { isDesktop } from '@src/lib/isDesktop'
import {
  downloadKclSample,
  everyKclSample,
  findKclSample,
} from '@src/lib/kclSamples'
import { isUserLoadableLayoutKey, userLoadableLayouts } from '@src/lib/layout'
import { getStringAfterLastSeparator, joinOSPaths } from '@src/lib/paths'
import { getProjectDirectoryOptions } from '@src/lib/projectDisplayName'
import { CLOUD_PROJECT_LIBRARY_TYPE } from '@src/lib/projectLibraries'
import { getUniqueProjectNameFromNames } from '@src/lib/projectName'
import { reportRejection, trap } from '@src/lib/trap'
import { isArray, returnSelfOrGetHostNameFromURL } from '@src/lib/utils'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { CommandBarActorType } from '@src/machines/commandBarMachine'
import type { SettingsActorType } from '@src/machines/settingsMachine'
import {
  FILE_AND_CODE_EDITOR_COMMAND_SCOPES,
  GLOBAL_COMMAND_SCOPES,
  HOME_COMMAND_SCOPE,
} from '@src/registry/contracts/commands'
import { homeProjectEntriesFacet } from '@src/registry/contracts/homeProjects'
import { routerService } from '@src/lib/navigation/registry/contract'
import toast from 'react-hot-toast'

// A missing library folder counts as empty; creating the project creates it.
async function readLibraryEntryNames(app: App, libraryPath: string) {
  try {
    return await app.fileOperations.readDirectory(libraryPath)
  } catch (error) {
    if (isPathNotFoundError(error)) {
      return []
    }
    return Promise.reject(error)
  }
}

// The cached project list can miss projects created elsewhere, so the name is
// picked from the library's folder on disk. If another window takes the name
// before the folder is created, that name counts as taken and the next is tried.
async function createNewProjectDirectory(
  app: App,
  libraryPath: string,
  requestedName: string
) {
  const takenNames = [...(await readLibraryEntryNames(app, libraryPath))]
  while (true) {
    const name = getUniqueProjectNameFromNames(requestedName, takenNames)
    const path = fsZds.join(libraryPath, name)
    try {
      await app.fileOperations.createDirectory(path)
      return path
    } catch (error) {
      if (!(error instanceof FileAlreadyExists)) {
        return Promise.reject(error)
      }
      takenNames.push(name)
    }
  }
}

async function onSubmitKCLSampleCreation({
  sample,
  projectName,
  libraryPath,
  app,
  isProjectNew,
}: {
  sample: string
  projectName: string
  libraryPath: string
  app: App
  isProjectNew: boolean
}) {
  const openedProject = app.project
  const existing = app.projectOperations.projects.value.find(
    (project) => project.name === projectName
  )
  const existingProjectRoot =
    openedProject?.name === projectName
      ? openedProject.path
      : (existing?.path ?? fsZds.join(libraryPath, projectName))
  const { requestedProjectName: sampleName, initialProject } =
    await downloadKclSample(sample, { assetUrlPrefix: isDesktop() ? '.' : '' })
  const projectRoot = isProjectNew
    ? await createNewProjectDirectory(app, libraryPath, projectName)
    : existingProjectRoot
  // Every sample gets its own folder in an existing project, including samples
  // containing only main.kcl. Allocate against storage so repeated imports and
  // collisions with either files or folders cannot overwrite existing contents.
  const sampleRoot = isProjectNew
    ? projectRoot
    : await app.fileOperations.createUniqueDirectory(projectRoot, sampleName)
  await app.projectOperations.writeFiles(
    projectRoot,
    initialProject.files.map((file) => ({
      path: fsZds.relative(
        projectRoot,
        fsZds.join(sampleRoot, file.requestedFileName)
      ),
      contents: file.requestedData,
    }))
  )
  await app.projectLibraries.refreshProjects()
  if (app.project !== openedProject) return
  await app.projectSession.openFile(
    fsZds.join(sampleRoot, initialProject.entrypointFilePath),
    { projectPath: projectRoot }
  )
}

export function createApplicationCommands({
  app,
  wasmInstance,
}: {
  app: App
  wasmInstance: ModuleType
}) {
  const createProjectLibraryTargets = () => app.getCreateProjectLibraryTargets()
  const createProjectLibraryOptions = () =>
    createProjectLibraryTargets().map((target) => ({
      name: target.library.title,
      value: target.library.id,
      isCurrent: false,
    }))
  const defaultCreateProjectLibraryId = () =>
    createProjectLibraryOptions()[0]?.value ?? ''

  // The new shell registers session-bound imports and archives. Do not offer
  // these legacy current-project commands alongside them in its palette.
  const usesProjectSession = () =>
    !!app.registry.optional(projectSessionService)?.currentSession.value
  const addKCLFileToProject = createAddFileToProjectCommand({
    isAvailable: () => !usesProjectSession(),
    operation: deferOperation(async (data) => {
      if (data) {
        const error = "The command couldn't be submitted, check the arguments."
        const isProjectNew = !!data.newProjectName
        const requestedProjectName = data.newProjectName || data.projectName
        // Read before any await: switching projects meanwhile can change it.
        const libraryPath = app.projectLibraries.projectDirectoryPath

        if (data.source === 'kcl-samples') {
          const kclSample = findKclSample(data.sample)
          if (!kclSample || kclSample.files.length === 0) {
            toast.error("Couldn't find KCL sample.")
          } else {
            void onSubmitKCLSampleCreation({
              sample: data.sample,
              projectName: requestedProjectName,
              libraryPath,
              app,
              isProjectNew,
            }).catch(reportError)
          }
        } else if (data.source === 'local') {
          const selectedFile = isArray(data.files) ? data.files[0] : data.files

          if (
            !selectedFile ||
            !(typeof selectedFile === 'string' || selectedFile instanceof File)
          ) {
            toast.error(error)
            return
          }

          const fileNameWithExtension =
            selectedFile instanceof File
              ? selectedFile.name
              : getStringAfterLastSeparator(selectedFile)
          try {
            const content =
              selectedFile instanceof File
                ? new Uint8Array(await selectedFile.arrayBuffer())
                : await app.fileOperations.readFile(selectedFile)
            const root = isProjectNew
              ? await createNewProjectDirectory(
                  app,
                  libraryPath,
                  requestedProjectName
                )
              : joinOSPaths(libraryPath, requestedProjectName)
            const paths = await app.projectOperations.writeFiles(root, [
              { path: fileNameWithExtension, contents: content },
            ])
            await app.projectLibraries.refreshProjects()
            if (fileNameWithExtension.endsWith('.kcl'))
              await app.projectSession.openFile(paths[0], { projectPath: root })
          } catch (cause) {
            trap(new Error(error, { cause }))
          }
        } else {
          toast.error(error)
        }
      }
    }),
    description:
      'Add KCL file, Zoo sample, or 3D model to new or existing project.',
    destinationArgs: {
      method: {
        inputType: 'options',
        required: true,
        skip: true,
        defaultValue: 'existingProject',
        options: window.electron
          ? [
              { name: 'New project', value: 'newProject', isCurrent: true },
              { name: 'Existing project', value: 'existingProject' },
            ]
          : [{ name: 'Existing project', value: 'existingProject' }],
        valueSummary(value) {
          return value === 'newProject' ? 'New project' : 'Existing project'
        },
      },
      projectName: {
        inputType: 'options',
        required: (commandsContext) =>
          commandsContext.argumentsToSubmit.method === 'existingProject',
        skip: true,
        defaultValue: () => app.project?.name,
        options: () => {
          const folders = app.projectOperations.projects.value
          const current = app.project?.projectIORefSignal.value
          return getProjectDirectoryOptions(
            current
              ? [
                  current,
                  ...folders.filter((folder) => folder.name !== current.name),
                ]
              : folders
          )
        },
      },
      newProjectName: {
        inputType: 'string',
        required: (commandsContext) =>
          commandsContext.argumentsToSubmit.method === 'newProject',
        skip: true,
      },
    },
  })

  const createASample: Command = {
    scopes: [HOME_COMMAND_SCOPE],
    name: 'create-a-sample',
    displayName: 'Create a sample',
    description: 'Create a new project from a Zoo Sample',
    needsReview: false,
    icon: 'importFile',
    groupId: 'application',
    operation: deferOperation((data) => {
      if (data) {
        const kclSample = findKclSample(data.sample)
        if (!kclSample) {
          toast.error(
            'The command could not be submitted, unable to find Zoo sample.'
          )
          return
        }
        const targets = createProjectLibraryTargets()
        const target =
          targets.find(({ library }) => library.id === data.libraryId) ??
          targets[0]
        if (!target) {
          toast.error(
            'Add a writable project library before creating a sample.'
          )
          return
        }

        return downloadKclSample(data.sample, {
          assetUrlPrefix: isDesktop() ? '.' : '',
        })
          .then(async ({ requestedProjectName, sample, initialProject }) => {
            let title = sample.title
            if (target.library.type === CLOUD_PROJECT_LIBRARY_TYPE) {
              const names = app.registry
                .get(homeProjectEntriesFacet)
                .filter((item) => item.libraryIds?.includes(target.library.id))
                .map(getHomeProjectDisplayName)
              title = getUniqueProjectNameFromNames(title, names)
            }
            const project = await target.createProject.run({
              library: target.library,
              requestedProjectName,
              requestedProjectTitle: title,
              initialProject,
            })
            if (!project?.default_file) {
              return Promise.reject(
                new Error('Unable to create the sample project.')
              )
            }

            void app.registry
              .required(routerService)
              .navigate(projectRoute(project.address))
          })
          .catch((error: unknown) => {
            trap(
              error instanceof Error
                ? error
                : new Error('Unable to create the sample project.')
            )
          })
      }
    }),
    args: {
      source: {
        inputType: 'string',
        required: true,
        skip: true,
        defaultValue: 'local',
        hidden: true,
      },
      sample: {
        inputType: 'options',
        required: true,
        valueSummary(value) {
          const MAX_LENGTH = 12
          if (typeof value === 'string') {
            return value.length > MAX_LENGTH
              ? `${value.substring(0, MAX_LENGTH)}...`
              : value
          }
          return value
        },
        options: everyKclSample.map((sample) => {
          return {
            value: sample.pathFromProjectDirectoryToFirstFile,
            name: sample.title,
          }
        }),
      },
      libraryId: createProjectLibraryArgument(
        createProjectLibraryOptions,
        defaultCreateProjectLibraryId
      ),
    },
  }

  const switchEnvironmentsCommand: Command = {
    scopes: GLOBAL_COMMAND_SCOPES,
    name: 'switch-environments',
    displayName: 'Switch Environments',
    description: 'Connect the application runtime to a different environment',
    needsReview: false,
    icon: 'gear',
    groupId: 'application',
    operation: deferOperation((data) => {
      if (data) {
        const requestedEnvironmentFormatted = returnSelfOrGetHostNameFromURL(
          data.environment
        )
        writeEnvironmentFile(app.fileOperations, requestedEnvironmentFormatted)
          .then(() => {
            // Reload the application and it will trigger the correct sign in workflow for the new environment
            window.location.reload()
          })
          .catch(reportRejection)
      }
    }),
    args: {
      environment: {
        inputType: 'string',
        required: true,
        displayName: 'Domain',
      },
    },
  }

  const overrideEngineCommand: Command = {
    scopes: GLOBAL_COMMAND_SCOPES,
    name: 'override-engine',
    displayName: 'Override Engine',
    description: 'Connect the scene to a custom Engine WebSocket URL',

    icon: 'gear',
    groupId: 'application',
    needsReview: true,
    reviewValidation: async (context) => {
      const url = context.argumentsToSubmit.url as string | undefined
      if (url) {
        try {
          new URL(url)
        } catch {
          return new Error('Invalid Engine WebSocket URL')
        }
      }
    },
    operation: deferOperation((data) => {
      const environmentName = env().VITE_ZOO_BASE_DOMAIN
      if (environmentName) {
        writeEnvironmentConfigurationKittycadWebSocketUrl(
          app.fileOperations,
          environmentName,
          data?.url ?? ''
        )
          .then(() => {
            window.location.reload()
          })
          .catch(reportRejection)
      }
    }),
    args: {
      url: {
        inputType: 'string',
        required: false,
        displayName: 'URL',
        description: `
          Locally-running Engines: **ws://localhost:8080/ws/modeling/commands**
          Pull Requests: **wss://api.dev.zoo.dev/ws/modeling/commands?pr=NUMBER**
          Other variants: **wss://api.dev.zoo.dev/ws/modeling/commands?pool=LABEL**
        `.trim(),
        defaultValue: () => env().VITE_KITTYCAD_WEBSOCKET_URL ?? '',
      },
    },
  }

  const overrideApiCommand: Command = {
    scopes: GLOBAL_COMMAND_SCOPES,
    name: 'override-api',
    displayName: 'Override API',
    description: 'Route API requests to a custom API subdomain',
    icon: 'gear',
    groupId: 'application',
    needsReview: false,
    operation: deferOperation((data) =>
      applyApiSubdomainOverride(app.fileOperations, data?.subdomain ?? '')
    ),
    args: {
      subdomain: {
        inputType: 'text',
        allowEmpty: true,
        hideInputLabel: true,
        required: true,
        displayName: 'API hostname or subdomain',
        description:
          'Use a hostname or a subdomain like api-pr-1234. Leave blank for the default API.',
        defaultValue: getApiSubdomainOverride,
      },
    },
  }

  const overrideZookeeperCommand: Command = {
    scopes: GLOBAL_COMMAND_SCOPES,
    name: 'override-zookeeper',
    displayName: 'Override Zookeeper',
    description: 'Connect to a custom Zookeeper WebSocket URL',
    icon: 'gear',
    groupId: 'application',
    needsReview: true,
    reviewValidation: async (context) => {
      const url = context.argumentsToSubmit.url as string | undefined
      if (url) {
        try {
          new URL(url)
        } catch {
          return new Error('Invalid Zookeeper WebSocket URL')
        }
      }
    },
    operation: deferOperation((data) => {
      const environmentName = env().VITE_ZOO_BASE_DOMAIN
      if (environmentName) {
        writeEnvironmentConfigurationZookeeperWebSocketUrl(
          app.fileOperations,
          environmentName,
          data?.url ?? ''
        )
          .then(() => {
            window.location.reload()
          })
          .catch(reportRejection)
      }
    }),
    args: {
      url: {
        inputType: 'string',
        required: false,
        displayName: 'URL',
        description: `
          Locally-running Zookeeper: **ws://localhost:8080/ws/ml/copilot**
          Pull Requests: **wss://api.dev.zoo.dev/ws/ml/copilot?pr=NUMBER**
        `.trim(),
        defaultValue: () => env().VITE_ZOOKEEPER_WEBSOCKET_URL ?? '',
      },
    },
  }

  const resetLayoutCommand: Command = {
    scopes: FILE_AND_CODE_EDITOR_COMMAND_SCOPES,
    name: 'reset-layout',
    displayName: 'Reset layout',
    description: 'Reset layout to the default configuration',
    needsReview: false,
    icon: 'layout',
    groupId: 'application',
    operation: deferOperation(app.layout.reset),
  }

  const setLayoutCommand: Command = {
    scopes: FILE_AND_CODE_EDITOR_COMMAND_SCOPES,
    name: 'set-layout',
    hideFromSearch: true,
    displayName: 'Set layout',
    description: 'Set layout to be a certain predefined configuration',
    needsReview: false,
    icon: 'layout',
    groupId: 'application',
    operation: deferOperation((data) => {
      if (isUserLoadableLayoutKey(data?.layoutId)) {
        app.layout.set(userLoadableLayouts[data.layoutId])
        // This command is silent, we don't toast success, because
        // it is often used in conjunction with other commands and actions
        // that occur on app load, and we don't want to spam the user.
      } else {
        toast.error(`No layout found with ID "${data?.layoutId}".`)
      }
    }),
    args: {
      layoutId: {
        inputType: 'options',
        defaultValue: 'default',
        skip: true,
        required: true,
        /** These options must correspond to configs within `@src/lib/layout/configs/` */
        options: [
          {
            name: 'Default',
            value: 'default',
          },
          {
            name: 'Zookeeper focus',
            value: 'zookeeper',
          },
          {
            name: 'Zookeeper focus (legacy URL)',
            value: 'ttc',
          },
        ] satisfies { name: string; value: keyof typeof userLoadableLayouts }[],
      },
    },
  }

  const checkForUpdatesCommand: Command = {
    scopes: GLOBAL_COMMAND_SCOPES,
    name: 'check-for-updates',
    displayName: 'Check for updates',
    description: 'Check for a newer desktop app version.',
    needsReview: false,
    icon: 'download',
    groupId: 'application',
    operation: deferOperation(() => {
      if (!window.electron) {
        return new Error(
          'Checking for updates is only available in the desktop app.'
        )
      }

      return window.electron.appCheckForUpdates()
    }),
  }

  const exportProjectZipCommand: Command = {
    ...EXPORT_PROJECT_ARCHIVE_COMMAND,
    get disabled() {
      return usesProjectSession()
    },
    get hideFromSearch() {
      return usesProjectSession()
    },
    scopes: FILE_AND_CODE_EDITOR_COMMAND_SCOPES,
    displayName: EXPORT_PROJECT_ARCHIVE_LABEL,
    description: 'Save the entire project as a ZIP archive.',
    needsReview: false,
    icon: EXPORT_PROJECT_ARCHIVE_ICON,
    operation: deferOperation(() => {
      const project = app.project
      return exportProjectZip({
        fileOperations: app.fileOperations,
        project: project?.projectIORefSignal.value,
        currentFilePath: project?.executingPath,
        currentFileContents: project?.executingEditor.value?.code,
        wasmInstance,
      })
    }),
  }

  return [
    addKCLFileToProject,
    exportProjectZipCommand,
    ...(isDesktop() ? [checkForUpdatesCommand] : []),
    resetLayoutCommand,
    setLayoutCommand,
    createASample,
    switchEnvironmentsCommand,
    ...(isDesktop() || getBrowserApiOverrideDomain()
      ? [overrideApiCommand]
      : []),
    overrideEngineCommand,
    overrideZookeeperCommand,
  ]
}

export function sendAddFileToProjectCommandForCurrentProject(
  settingsActor: SettingsActorType,
  commandBarActor: CommandBarActorType
) {
  const currentProject = settingsActor.getSnapshot().context.currentProject
  selectCommand(commandBarActor, {
    name: 'add-kcl-file-to-project',
    groupId: 'application',
    argDefaultValues: {
      method: 'existingProject',
      projectName: currentProject?.name,
    },
  })
}
