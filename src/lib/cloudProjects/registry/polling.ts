import { computed, effect } from '@preact/signals-core'
import { normalizeApiSubdomainOverride } from '@src/env'
import { observations as authObservations } from '@src/lib/auth/registry/contract'
import { watchCloudProject } from '@src/lib/cloudProjects/polling'
import { observations as cloudProjectsObservations } from '@src/lib/cloudProjects/registry/contract'
import { connectProjectEvents } from '@src/lib/cloudProjects/userEvents'
import { observations as fileOperationsObservations } from '@src/registry/contracts/fileOperations'
import { observations as projectSessionObservations } from '@src/registry/contracts/projectSession'
import { observations as routerObservations } from '@src/registry/contracts/router'
import { runtimeService } from '@src/registry/contracts/runtime'
import { observeService } from '@src/registry/inputs'
import { factory as defineFactory, type Factory } from 'plankton'
export const cloudProjectPollingExtension: Factory = defineFactory({
  dependencies: {
    auth: authObservations,
    cloudProjects: cloudProjectsObservations,
    projectSession: projectSessionObservations,
    fileOperations: fileOperationsObservations,
    router: routerObservations,
    runtime: observeService(runtimeService),
  },
  key: 'cloud-project-polling',
  create: ({
    auth,
    cloudProjects: cloudProjectsInputs,
    projectSession: projectSessionInputs,
    fileOperations: fileOperationsInputs,
    router: routerInputs,
    runtime,
  }) => {
    const clouds = cloudProjectsInputs.cloudStorageService.current
    const sessions = projectSessionInputs.projectSession.current
    const files = fileOperationsInputs.fileOperationsService.current
    const routers = routerInputs.routerService.current
    const currentProject = computed(() => sessions.value?.project.value)
    const currentId = computed(
      () => currentProject.value?.projectIORefSignal.value.cloudProjectId
    )
    return {
      start() {
        let watcher: ReturnType<typeof watchCloudProject> | undefined
        let streamReady = false
        const stopPolling = effect(() => {
          const cloud = clouds.value
          const session = sessions.value
          const project = currentProject.value
          const id = currentId.value
          const fileOperations = files.value
          const router = routers.value
          if (
            !cloud ||
            !session ||
            !project ||
            !id ||
            !fileOperations ||
            !router
          )
            return
          const current = watchCloudProject({
            cloud,
            session,
            project,
            id,
            fileOperations,
            router,
          })
          watcher = current
          current.setStreamReady(streamReady)
          return () => {
            current.dispose()
            watcher = undefined
          }
        })
        // The stream follows the authenticated environment across project switches.
        const stopEvents = effect(() => {
          const session = auth.authService.current.value
          const { apiBaseUrl, baseDomain } =
            runtime.current.value?.current.value ?? {}
          if (!session?.isLoggedIn.value || !apiBaseUrl || !baseDomain) return

          const url = URL.parse(apiBaseUrl)
          const suffix = `.${baseDomain.toLowerCase()}`
          if (url?.protocol !== 'https:' || !url.hostname.endsWith(suffix))
            return
          const subdomain = normalizeApiSubdomainOverride(
            url.hostname,
            baseDomain
          )
          if (subdomain instanceof Error || subdomain === 'api') return

          return connectProjectEvents({
            baseUrl: apiBaseUrl,
            token: session.token.value,
            onReady(ready) {
              streamReady = ready
              watcher?.setStreamReady(ready)
            },
            onInvalidate: (id) => watcher?.invalidate(id),
          })
        })
        return () => {
          stopPolling()
          stopEvents()
        }
      },
    }
  },
})
