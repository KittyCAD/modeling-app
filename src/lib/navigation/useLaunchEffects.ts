import type { App } from '@src/lib/app'
import { useApp } from '@src/lib/boot'
import { commandLaunch } from '@src/lib/commandBar/registry/launch'
import { selectCommand } from '@src/lib/commandUtils'
import { PROJECT_ENTRYPOINT } from '@src/lib/constants'
import { isDesktop } from '@src/lib/isDesktop'
import { downloadKclSample } from '@src/lib/kclSamples'
import { useLaunchRequest } from '@src/lib/navigation/routeInputs'
import { PERSONAL_CLOUD_PROJECT_LIBRARY_ID } from '@src/lib/projectLibraries'
import { findCatalogProjectByPath } from '@src/lib/projectLibraries/catalog'
import type { ProjectsCommandSchema } from '@src/lib/projectLibraries/commands'
import { captureLaunchDestination } from '@src/lib/projectLibraries/commands/createProject'
import { projectCatalogEntriesFacet } from '@src/lib/projectLibraries/registry/catalog'
import type { ProjectAddress } from '@src/lib/projectSession/address'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { fileLaunch } from '@src/lib/projectSession/registry/launch'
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

function activeCatalogProject(app: App) {
  const path = app.project?.path
  return path
    ? findCatalogProjectByPath(
        app.registry.get(projectCatalogEntriesFacet),
        path
      )
    : undefined
}

async function createFreshWebLayoutProject(app: App) {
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

export function useLaunchEffects() {
  const app = useApp()
  const { auth, commands } = app
  const loggedIn = auth.useAuthState().matches('loggedIn')
  const file = useLaunchRequest(fileLaunch)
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
        await app.projectLibraries.whenLocalProjectsReady()
      }
      if (cancelled || !file?.consume()) return
      const current = !isDesktop() ? activeCatalogProject(app) : undefined
      const argDefaultValues: CreateFileSchemaMethodOptional = {
        name: PROJECT_ENTRYPOINT,
        code,
        method: isDesktop()
          ? undefined
          : current?.readWriteAccess
            ? 'existingProject'
            : 'newProject',
        projectName: current?.readWriteAccess ? current.id : undefined,
      }
      selectCommand(commands, {
        groupId: 'projects',
        name: 'Import file from URL',
        argDefaultValues,
      })
    }
    void openImport(request.code).catch(() => {
      if (!cancelled && file.consume())
        toast.error('Could not load projects for the shared file.')
    })
    return () => {
      cancelled = true
    }
  }, [app, commands, file, loggedIn])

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
        await waitFor(app.settings.actor, (state) => state.matches('idle'))
        if (cancelled) {
          return
        }

        const destination = captureLaunchDestination(
          app.getCreateProjectLibraryTargets
        )
        if (destination instanceof Error) return Promise.reject(destination)

        const downloadedSample = await downloadKclSample(samplePath)
        if (cancelled) {
          return
        }

        const projectLibraryTarget = destination()
        if (projectLibraryTarget instanceof Error)
          return Promise.reject(projectLibraryTarget)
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

    // Legacy browser links name a role, never a filesystem directory.
    if (
      !isDesktop() &&
      commandData.name === 'add-kcl-file-to-project' &&
      requestedProjectName
    ) {
      const args = commandData.argDefaultValues
      if (
        requestedProjectName === 'browser' ||
        requestedProjectName === DEFAULT_WEB_PROJECT_NAME
      ) {
        const current = activeCatalogProject(app)
        if (current?.readWriteAccess) {
          args.projectName = current.id
          args.method = 'existingProject'
        } else {
          delete args.projectName
          args.method = 'newProject'
          args.newProjectName = DEFAULT_WEB_PROJECT_NAME
        }
      } else {
        args.method = 'existingProject'
      }
    }
    if (launch.consume()) selectCommand(commands, commandData)
  }, [app, commands, launch, loggedIn])
}
