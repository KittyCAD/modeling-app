type ProjectMutations = {
  pending: Set<Promise<undefined>>
  revision: number
  readers: number
}

const mutationsByProject = new Map<string, ProjectMutations>()

function projectMutations(path: string) {
  const existing = mutationsByProject.get(path)
  if (existing) return existing
  const project = {
    pending: new Set<Promise<undefined>>(),
    revision: 0,
    readers: 0,
  }
  mutationsByProject.set(path, project)
  return project
}

function clearIdleProject(path: string, project: ProjectMutations) {
  if (project.pending.size === 0 && project.readers === 0) {
    mutationsByProject.delete(path)
  }
}

export function beginProjectMutation(path: string): () => void {
  const project = projectMutations(path)
  const { promise, resolve } = Promise.withResolvers<undefined>()
  project.revision += 1
  project.pending.add(promise)
  return () => {
    if (!project.pending.delete(promise)) return
    clearIdleProject(path, project)
    resolve(undefined)
  }
}

export function pendingProjectMutations(path: string) {
  const pending = mutationsByProject.get(path)?.pending
  return pending?.size ? Promise.all(pending).then(() => undefined) : undefined
}

export function watchProjectMutations(path: string) {
  const project = projectMutations(path)
  const revision = project.revision
  project.readers += 1
  return {
    isCurrent: () =>
      project.revision === revision && project.pending.size === 0,
    release: () => {
      project.readers -= 1
      clearIdleProject(path, project)
    },
  }
}
