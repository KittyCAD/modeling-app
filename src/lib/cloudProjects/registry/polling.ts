import { computed, effect } from '@preact/signals-core'
import { watchCloudProject } from '@src/lib/cloudProjects/polling'
import { watchProjectEvents } from '@src/lib/cloudProjects/projectEvents'
import { observations as cloudProjectsObservations } from '@src/lib/cloudProjects/registry/contract'
import { userEventsService } from '@src/lib/userEvents/registry/contract'
import { observations as fileOperationsObservations } from '@src/registry/contracts/fileOperations'
import { observations as projectSessionObservations } from '@src/registry/contracts/projectSession'
import { observations as routerObservations } from '@src/registry/contracts/router'
import { observeService } from '@src/registry/inputs'
import { factory as defineFactory, type Factory } from 'plankton'
export const cloudProjectPollingExtension: Factory = defineFactory({
  dependencies: {
    userEvents: observeService(userEventsService),
    cloudProjects: cloudProjectsObservations,
    projectSession: projectSessionObservations,
    fileOperations: fileOperationsObservations,
    router: routerObservations,
  },
  key: 'cloud-project-polling',
  create: ({
    userEvents,
    cloudProjects: cloudProjectsInputs,
    projectSession: projectSessionInputs,
    fileOperations: fileOperationsInputs,
    router: routerInputs,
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
      start: () =>
        effect(() => {
          const cloud = clouds.value
          const session = sessions.value
          const project = currentProject.value
          const id = currentId.value
          const fileOperations = files.value
          const router = routers.value
          const events = userEvents.current.value
          if (
            !cloud ||
            !session ||
            !project ||
            !id ||
            !fileOperations ||
            !router
          )
            return
          const watcher = watchCloudProject({
            cloud,
            session,
            project,
            id,
            fileOperations,
            router,
          })
          const stopEvents = watchProjectEvents(events, id, watcher)
          return () => {
            stopEvents?.()
            watcher.dispose()
          }
        }),
    }
  },
})
