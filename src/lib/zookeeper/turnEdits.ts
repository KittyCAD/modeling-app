import { isRecord, isArray } from '@src/lib/utils'
import { editableSource } from '@src/lib/zookeeper/projectPaths'
import type { ProjectEditGroup } from '@src/lib/projectSession/projectEdits'

export type Edit = { path: string; contents: string | null }
/** Only a successful live edit can change project files. Outputs also include
 * unchanged files, so take the write set from the explicit patch. */
export function changes(result: unknown): Edit[] {
  if (
    !isRecord(result) ||
    result.type !== 'edit_kcl_code' ||
    result.error != null ||
    typeof result.status_code !== 'number' ||
    result.status_code < 200 ||
    result.status_code >= 300
  )
    return []
  const patch = result.zookeeper_edit_patch
  if (!isRecord(patch) || !isArray(patch.changed_files)) return []
  const files: Edit[] = []
  for (const file of patch.changed_files) {
    if (!isRecord(file) || typeof file.path !== 'string') continue
    const path = file.path.replace(/^\.\//, '')
    if (!editableSource(path)) continue
    if (file.status === 'deleted') {
      if (path.toLowerCase() !== 'main.kcl')
        files.push({ path, contents: null })
    } else if (
      (file.status === 'created' || file.status === 'modified') &&
      isRecord(result.outputs)
    ) {
      const contents = result.outputs[file.path] ?? result.outputs[path]
      if (typeof contents === 'string') files.push({ path, contents })
    }
  }
  return files
}

/** The same reply can produce several patches. Finish the group only after
 * its accepted writes settle, including when the connection goes away. */
export function turnEdits(
  group: ProjectEditGroup,
  apply: (group: ProjectEditGroup, edits: Edit[]) => Promise<void>,
  signal: AbortSignal,
  fail: (error: unknown) => void
) {
  let writes = Promise.resolve()
  let failed = false
  return {
    receive(result: unknown) {
      const edits = changes(result)
      if (edits.length)
        writes = writes
          .then(async () => {
            if (!failed && !signal.aborted) await apply(group, edits)
          })
          .catch((error) => {
            if (!failed && !signal.aborted) {
              failed = true
              fail(error)
            }
          })
    },
    finish: () => writes.then(() => group.finish()),
  }
}
