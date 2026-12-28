import { reportRejection } from '@src/lib/trap'

type HomeProjectsHost = {
  projectLibraries: { refreshProjects: () => Promise<unknown> }
  closeProject: () => void
  settings: {
    store: { clearProject: () => void }
  }
}

export function loadHomeProjects(
  app: HomeProjectsHost,
  close = () => app.closeProject()
) {
  close()
  app.projectLibraries.refreshProjects().catch(reportRejection)
  app.settings.store.clearProject()
}
