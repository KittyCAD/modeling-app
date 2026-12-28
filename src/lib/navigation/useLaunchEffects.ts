import { commandLaunch } from '@src/lib/commandBar/registry/launch'
import { projectLaunch } from '@src/lib/cloudProjects/registry/launch'
import { fileLaunch } from '@src/lib/projectSession/registry/launch'
import type { ProjectAddress } from '@src/lib/projectSession/address'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { useLaunchRequest } from '@src/lib/navigation/routeInputs'
import { selectCommand } from '@src/lib/commandUtils'
import { routerService } from '@src/lib/navigation/registry/contract'
import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'

import type { App } from '@src/lib/app'
import { useApp } from '@src/lib/boot'
import type { ProjectsCommandSchema } from '@src/lib/homeProjects/commands'
import { PROJECT_ENTRYPOINT } from '@src/lib/constants'
import fsZds from '@src/lib/fs-zds'
import { isDesktop } from '@src/lib/isDesktop'
import { downloadKclSample } from '@src/lib/kclSamples'
import { PERSONAL_CLOUD_PROJECT_LIBRARY_ID } from '@src/lib/projectLibraries'
import { getProjectDirectoryNameFromTitle } from '@src/lib/projectName'
import { err } from '@src/lib/trap'
import { useEffect, useRef } from 'react'
import toast from 'react-hot-toast'
import { waitFor } from 'xstate'

// For initializing the command arguments, we actually want `method` to be undefined
// so that we don't skip it in the command palette.
export type CreateFileSchemaMethodOptional = Omit<
  ProjectsCommandSchema['Import file from URL'],
  'method'
> & {
  method?: 'newProject' | 'existingProject'
}

const DEFAULT_WEB_PROJECT_NAME = 'demo-project'

async function createFreshWebLayoutProject(app: App) {
  await app.projectLibraries.refreshProjects()
  await waitFor(app.settings.actor, (state) => state.matches('idle'))

  const targets = app.getCreateProjectLibraryTargets()
  const projectLibraryTarget =
    targets.find(
      (target) => target.library.id === PERSONAL_CLOUD_PROJECT_LIBRARY_ID
    ) ?? targets[0]
  if (!projectLibraryTarget) {
    return Promise.reject(
      new Error('No writable project library is available.')
    )
  }

  const project = await projectLibraryTarget.createProject.run({
    library: projectLibraryTarget.library,
    requestedProjectName: DEFAULT_WEB_PROJECT_NAME,
    requestedProjectTitle: DEFAULT_WEB_PROJECT_NAME,
  })
  if (!project?.default_file) {
    return Promise.reject(new Error('Unable to create a blank project.'))
  }

  return project.address
}

// A launch can navigate again. Dispatch only after the consumed URL commits,
// and never replay a late registration against a different visit.
function selectLaunchCommand(
  app: App,
  data: Parameters<typeof selectCommand>[1]
) {
  const router = app.registry.required(routerService)
  const visit = router.selection.peek()
  selectCommand(app.commands, {
    ...data,
    isCurrent: () =>
      app.registry.optional(routerService)?.selection.peek() === visit,
  })
}

// Wait for authentication and the desktop chooser before dispatching a launch instruction.
export function useLaunchEffects() {
  const app = useApp()
  const { auth } = app
  const loggedIn = auth.useAuthState().matches('loggedIn')
  const file = useLaunchRequest(fileLaunch)
  const projectRequest = useLaunchRequest(projectLaunch)
  const launch = useLaunchRequest(commandLaunch)
  const pendingLayout = useRef<
    { launch: typeof launch; creation: Promise<ProjectAddress> } | undefined
  >(undefined)
  useEffect(() => {
    if (!loggedIn || !file) return
    const { request } = file
    if (request.kind === 'invalid') {
      if (file.consume()) toast.error('Could not read the shared file.')
      return
    }
    let cancelled = false
    async function openImport(code: string) {
      // The desktop picker snapshots the project list when the argument opens.
      // Authentication can finish before settings supply the local directory.
      if (isDesktop()) {
        await waitFor(app.settings.actor, (state) => state.matches('idle'))
        if (cancelled) return
        await app.projectLibraries.refreshProjects()
      }
      if (cancelled || !file) return
      const argDefaultValues: CreateFileSchemaMethodOptional = {
        name: PROJECT_ENTRYPOINT,
        code,
        method: isDesktop() ? undefined : 'existingProject',
      }
      if (!isDesktop())
        argDefaultValues.projectName =
          app.settings.actor.getSnapshot().context.currentProject?.name ??
          DEFAULT_WEB_PROJECT_NAME
      file.consume(() =>
        selectLaunchCommand(app, {
          groupId: 'projects',
          name: 'Import file from URL',
          argDefaultValues,
        })
      )
    }
    void openImport(request.code).catch(() => {
      if (!cancelled && file.consume())
        toast.error('Could not load projects for the shared file.')
    })
    return () => {
      cancelled = true
    }
  }, [app, file, loggedIn])

  useEffect(() => {
    if (!loggedIn || !projectRequest) return
    const { projectId } = projectRequest.request
    let cancelled = false
    void (async () => {
      await app.projectLibraries.refreshProjects()
      if (cancelled) {
        return
      }

      await waitFor(app.settings.actor, (state) => state.matches('idle'))
      if (cancelled) {
        return
      }

      const projectLibraryTarget = app.getCreateProjectLibraryTargets()[0]
      if (!projectLibraryTarget) {
        return Promise.reject(
          new Error('No writable project library is available.')
        )
      }

      const projectName = await app.registry
        .required(cloudStorageService)
        .getProjectNameById(projectId)
      if (err(projectName)) {
        return Promise.reject(projectName)
      }
      if (cancelled) {
        return
      }

      const downloadedProject = await app.registry
        .required(cloudStorageService)
        .downloadProjectById(projectId)
      if (err(downloadedProject)) {
        return Promise.reject(downloadedProject)
      }
      if (cancelled) {
        return
      }

      const importedProject = await projectLibraryTarget.createProject.run({
        library: projectLibraryTarget.library,
        requestedProjectName: getProjectDirectoryNameFromTitle(
          projectName,
          'shared-project'
        ),
        requestedProjectTitle: projectName,
        initialProject: {
          files: downloadedProject.files,
          entrypointFilePath:
            downloadedProject.entrypointFilePath ?? PROJECT_ENTRYPOINT,
        },
      })
      if (!importedProject?.default_file) {
        return Promise.reject(new Error('Unable to create the shared project.'))
      }
      if (cancelled) return

      projectRequest.open(importedProject.address)
    })().catch((error) => {
      if (cancelled) {
        return
      }

      projectRequest.consume()
      toast.error(
        err(error) ? error.message : 'Failed to open the shared project.'
      )
    })

    return () => {
      cancelled = true
    }
  }, [app, projectRequest, loggedIn])

  useEffect(() => {
    if (!loggedIn || !launch) return
    const { name, groupId, argDefaultValues } = launch.request
    const commandData = {
      name,
      groupId,
      argDefaultValues: { ...argDefaultValues },
    }
    const shouldCreateWebLayoutProject =
      !isDesktop() &&
      commandData.groupId === 'application' &&
      commandData.name === 'set-layout' &&
      !app.registry.required(projectSessionService).currentSession.peek()

    if (shouldCreateWebLayoutProject) {
      let cancelled = false
      if (pendingLayout.current?.launch !== launch)
        pendingLayout.current = {
          launch,
          creation: createFreshWebLayoutProject(app),
        }
      void pendingLayout.current.creation
        .then((address) => {
          if (!cancelled) launch.open(address, true)
        })
        .catch((error) => {
          if (!cancelled) {
            toast.error(
              err(error) ? error.message : 'Failed to create a blank project.'
            )
          }
        })

      return () => {
        cancelled = true
      }
    }

    let shouldCreateDefaultWebProject = false
    const samplePath = commandData.argDefaultValues?.sample
    const requestedProjectName = commandData.argDefaultValues?.projectName
    const shouldCreateWebSampleProject =
      !isDesktop() &&
      commandData.name === 'add-kcl-file-to-project' &&
      commandData.groupId === 'application' &&
      commandData.argDefaultValues?.source === 'kcl-samples' &&
      typeof samplePath === 'string' &&
      (requestedProjectName === 'browser' ||
        requestedProjectName === DEFAULT_WEB_PROJECT_NAME)

    if (shouldCreateWebSampleProject) {
      let cancelled = false

      void (async () => {
        await app.projectLibraries.refreshProjects()
        if (cancelled) {
          return
        }

        await waitFor(app.settings.actor, (state) => state.matches('idle'))
        if (cancelled) {
          return
        }

        const projectLibraryTarget = app.getCreateProjectLibraryTargets()[0]
        if (!projectLibraryTarget) {
          return Promise.reject(
            new Error('No writable project library is available.')
          )
        }

        const downloadedSample = await downloadKclSample(samplePath)
        if (cancelled) {
          return
        }

        const importedProject = await projectLibraryTarget.createProject.run({
          library: projectLibraryTarget.library,
          requestedProjectName: downloadedSample.requestedProjectName,
          requestedProjectTitle: downloadedSample.sample.title,
          initialProject: downloadedSample.initialProject,
        })
        if (!importedProject?.default_file) {
          return Promise.reject(
            new Error('Unable to create the sample project.')
          )
        }
        if (cancelled) {
          return
        }

        launch.open(importedProject.address)
      })().catch((error) => {
        if (cancelled) {
          return
        }

        launch.consume()
        toast.error(
          err(error) ? error.message : 'Failed to open the KCL sample.'
        )
      })

      return () => {
        cancelled = true
      }
    }

    // Web-only: prefill command data to automatically add to the demo project
    if (!isDesktop() && commandData.name === 'add-kcl-file-to-project') {
      const currentProjectName =
        app.settings.actor.getSnapshot().context.currentProject?.name
      const requestedBrowserProject =
        commandData.argDefaultValues?.projectName === 'browser' ||
        commandData.argDefaultValues?.projectName === DEFAULT_WEB_PROJECT_NAME
      if (requestedBrowserProject) {
        shouldCreateDefaultWebProject = !currentProjectName
        commandData.argDefaultValues.projectName =
          currentProjectName ?? DEFAULT_WEB_PROJECT_NAME
      }
      if (commandData.argDefaultValues?.projectName) {
        commandData.argDefaultValues.method = 'existingProject'
      }
    }

    const sendCommand = () => {
      launch.consume(() => selectLaunchCommand(app, commandData))
    }

    // Web-only: wait for folders to load before sending the command
    if (
      !isDesktop() &&
      commandData.name === 'add-kcl-file-to-project' &&
      commandData.argDefaultValues?.projectName
    ) {
      const projectNameArg = String(commandData.argDefaultValues.projectName)
      const projectFolderName = fsZds.basename(projectNameArg)

      let cancelled = false
      void (async () => {
        await app.projectLibraries.refreshProjects()
        if (cancelled) return
        if (
          !app.projectOperations.projects
            .peek()
            .some((project) => project.name === projectFolderName) &&
          shouldCreateDefaultWebProject &&
          projectFolderName === DEFAULT_WEB_PROJECT_NAME
        ) {
          await app.projectOperations.createProject({
            directory: app.projectLibraries.projectDirectoryPath,
            name: DEFAULT_WEB_PROJECT_NAME,
          })
          await app.projectLibraries.refreshProjects()
        }
        if (!cancelled) sendCommand()
      })().catch((error) => {
        if (!cancelled)
          toast.error(
            error instanceof Error
              ? error.message
              : 'Could not prepare the project.'
          )
      })
      return () => {
        cancelled = true
      }
    }

    sendCommand()
  }, [app, launch, loggedIn])
}
