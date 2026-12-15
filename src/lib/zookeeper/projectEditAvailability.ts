import type { ProjectWriteAvailability } from '@src/lib/projectSession/storage'
import { isZooKeeperEditingLocked } from '@src/lib/zookeeper/zookeeperPromptState'

export function getUserEditAvailability(
  storage: ProjectWriteAvailability,
  projectPath: string | undefined
): ProjectWriteAvailability {
  if (storage.writable && isZooKeeperEditingLocked(projectPath)) {
    return { writable: false, reason: 'View-only while Zookeeper is working' }
  }
  return storage
}
