import { signal } from '@preact/signals-core'
import * as Schema from 'effect/Schema'
import { REGEXP_UUIDV4 } from '@src/lib/constants'
import {
  parseResourceName,
  type ResourceDirectory,
} from '@src/lib/resources/directory'
import { isArray } from '@src/lib/utils'

const file = parseResourceName('project-chats-v1.json')
const RecordSchema = Schema.Struct({
  projectId: Schema.String,
  revision: Schema.String,
  ids: Schema.Array(Schema.String.pipe(Schema.pattern(REGEXP_UUIDV4))),
})
const isEntry = Schema.is(RecordSchema)

export type ChatDirectory = Pick<ResourceDirectory, 'read' | 'write'>

/** One account and environment. An empty list is a successful lookup too. */
export function createProjectChatCache(directory: ChatDirectory) {
  const records = new Map<string, typeof RecordSchema.Type>()
  const ready = signal(false)
  let dirty = 0
  let writes = Promise.resolve()

  async function load() {
    try {
      if (file instanceof Error) return
      const text = await directory.read(file)
      if (!text) return
      const saved: unknown = JSON.parse(text)
      if (isArray(saved)) {
        for (const entry of saved) {
          if (isEntry(entry)) records.set(entry.projectId, entry)
        }
      }
    } catch {
      // Missing, malformed or unavailable storage falls back to manifest reads.
    } finally {
      ready.value = true
    }
  }

  function flush() {
    if (!dirty || file instanceof Error) return
    dirty = 0
    const text = JSON.stringify([...records.values()])
    writes = writes
      .then(() => directory.write(file, text))
      .catch(() => {
        // Cache writes are best effort. The in-memory results remain usable.
      })
  }

  void load()
  return {
    ready,
    flush,
    lookup(projectId: string, revision: string) {
      const record = records.get(projectId)
      return record?.revision === revision ? record.ids : undefined
    },
    remember(projectId: string, revision: string, ids: readonly string[]) {
      records.set(projectId, { projectId, revision, ids })
      // Checkpoint large libraries without rewriting the file for each project.
      if (++dirty >= 100) flush()
    },
  }
}
