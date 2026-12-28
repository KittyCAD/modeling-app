import { deferOperation } from '@src/lib/commands/operation'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { projectRoute } from '@src/lib/navigation/paths'
import { selectCommand } from '@src/lib/commandUtils'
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
  applyApiSubdomainOverride,
  writeEnvironmentConfigurationKittycadWebSocketUrl,
  writeEnvironmentConfigurationZookeeperWebSocketUrl,
  writeEnvironmentFile,
} from '@src/lib/desktop'
import { exportProjectZip } from '@src/lib/exportProjectZip'
import { projectCatalogEntriesFacet } from '@src/lib/projectLibraries/registry/catalog'
import { routerService } from '@src/lib/navigation/registry/contract'
import { createFileCommands } from '@src/lib/projectLibraries/commands/fileCommands'
import { isDesktop } from '@src/lib/isDesktop'
import { isUserLoadableLayoutKey, userLoadableLayouts } from '@src/lib/layout'
import { reportRejection } from '@src/lib/trap'
import { returnSelfOrGetHostNameFromURL } from '@src/lib/utils'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { CommandBarActorType } from '@src/machines/commandBarMachine'
import type { SettingsActorType } from '@src/machines/settingsMachine'
import {
  FILE_AND_CODE_EDITOR_COMMAND_SCOPES,
  GLOBAL_COMMAND_SCOPES,
} from '@src/registry/contracts/commands'
import toast from 'react-hot-toast'

export function createApplicationCommands({
  app,
  wasmInstance,
}: {
  app: App
  wasmInstance: ModuleType
}) {
  const usesProjectSession = () =>
    !!app.registry.optional(projectSessionService)?.currentSession.value
  const { addKCLFileToProject, createASample } = createFileCommands({
    usesProjectSession,
    getProject: () => app.project,
    getProjectCatalogEntries: () =>
      app.registry.get(projectCatalogEntriesFacet),
    getCurrentProjectLibraryId: () => app.currentProjectLibraryIdSignal.value,
    getCreateProjectLibraryTargets: app.getCreateProjectLibraryTargets,
    navigateToProject: (address) =>
      app.registry.required(routerService).navigate(projectRoute(address)),
    fileOperations: app.fileOperations,
    projectLibraries: app.projectLibraries,
    projectOperations: app.projectOperations,
    projectSession: app.projectSession,
  })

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
