import { getProjectIdFromProjectTomlContents } from '@src/lib/projectTomlMetadata'
import { PROJECT_SETTINGS_FILE_NAME } from '@src/lib/constants'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import type { ProjectEditGroup } from '@src/lib/projectSession/projectEdits'
import { fetchOriginal } from '@src/lib/kclMigration/migration'
import { isArray, isRecord } from '@src/lib/utils'

// Older installations kept one pointer per project. Never infer a migration
// from chat text, and never revive a pointer after another prompt was sent.
const key = (root: string) => 'zookeeper.migrationRestoreCandidate.' + root
export function legacyOriginal(root: string, id: string, projectId: string) {
  try {
    const requestId = localStorage.getItem(key(root))
    if (!requestId) return
    const saved: unknown = JSON.parse(
      localStorage.getItem('zookeeper.migrationOriginals.' + id) ?? '[]'
    )
    if (
      isArray(saved) &&
      saved.some(
        (row) =>
          isRecord(row) &&
          !row.restored &&
          row.requestId === requestId &&
          row.projectId === projectId
      )
    )
      return { requestId, projectId, conversationId: id }
  } catch {
    return
  }
}
export function retireLegacyOriginal(root: string) {
  try {
    localStorage.removeItem(key(root))
  } catch {
    /* Storage may be disabled. */
  }
}

/** Resolve the same project again after downloading. Switching accounts or
 * starting another turn while the snapshot is in flight cancels the write. */
export async function restoreOriginal(
  opening: OpenProjectSession,
  projectId: string,
  requestId: string,
  token: string,
  current: () => boolean,
  begin: () => ProjectEditGroup
) {
  const root = opening.project.peek().contents.path
  async function matches() {
    const storage = opening.project.peek().storage
    const actual = storage
      ? 'cloud:' + storage.projectId
      : 'local:' +
        getProjectIdFromProjectTomlContents(
          await opening.files.read(PROJECT_SETTINGS_FILE_NAME)
        )
    return actual === projectId && current()
  }
  if (!(await matches()))
    return new Error('Reopen the original project to restore these files.')
  const edits = await fetchOriginal(requestId, root, token, opening.signal)
  if (edits instanceof Error) return edits
  if (!(await matches())) return new Error('Project changed during restore.')
  const group = begin()
  try {
    await group.applyEdits(root, edits)
  } finally {
    group.finish()
  }
}
