import { signal } from '@preact/signals-core'

/**
 * Shared prompt state for app-wide behavior that must remain active while
 * Zookeeper is waiting for a response.
 */
export const zookeeperPromptRunningSignal = signal(false)

const workingProjects = signal<ReadonlyMap<string, number>>(new Map())

export function isZooKeeperEditingLocked(path: string | null | undefined) {
  return path != null && workingProjects.value.has(path)
}

export function updateZooKeeperProjectActivity(path: string, running: boolean) {
  const projects = new Map(workingProjects.peek())
  const count = (projects.get(path) ?? 0) + (running ? 1 : -1)
  if (count > 0) projects.set(path, count)
  else projects.delete(path)
  workingProjects.value = projects
}
