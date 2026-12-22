import * as Schema from 'effect/Schema'
import {
  parseResourceName,
  type ResourceDirectory,
} from '@src/lib/resources/directory'
import { firstPromptKey, SavedDraft } from '@src/lib/zookeeper/composerDrafts'

export const draftsNamespace = 'zookeeper.drafts'

// Conversation keys include project paths. Keep them inside the document
// so no part of a project path becomes a personal file name.
const file = parseResourceName('drafts.json')
const decode = Schema.decodeUnknownSync(
  Schema.parseJson(
    Schema.Struct({
      version: Schema.Literal(1),
      drafts: Schema.Array(SavedDraft),
    })
  )
)
const decodePrompts = Schema.decodeUnknownSync(
  Schema.parseJson(
    Schema.Array(
      Schema.Struct({
        projectPath: Schema.optional(Schema.String),
        text: Schema.String,
        updatedAt: Schema.Number,
      })
    )
  )
)

function legacyDrafts(accountId: string) {
  const prefix = 'zds.zookeeper.user.' + accountId + '.'
  const imported = new Map<string, string>()
  const drafts: SavedDraft[] = []
  try {
    for (const key of Object.keys(localStorage)) {
      if (key !== prefix + 'firstPrompts' && !key.startsWith(prefix + 'draft.'))
        continue
      const value = localStorage.getItem(key)
      if (!value) continue
      if (key === prefix + 'firstPrompts') {
        try {
          for (const prompt of decodePrompts(value)) {
            drafts.push({
              key: firstPromptKey(prompt.projectPath),
              text: prompt.text,
              updatedAt: prompt.updatedAt,
            })
          }
        } catch {
          continue
        }
      } else {
        drafts.push({
          key: key.slice((prefix + 'draft.').length),
          text: value,
          updatedAt: Date.now(),
        })
      }
      imported.set(key, value)
    }
  } catch {
    // Browser storage can be disabled independently of personal files.
  }
  return {
    drafts,
    clear() {
      for (const [key, value] of imported) {
        if (localStorage.getItem(key) === value) localStorage.removeItem(key)
      }
    },
  }
}

// A reopened account must read after the previous session's last save.
// Each operation captures its original directory, including during sign-out.
const pending = new Map<string, Promise<void>>()
export function draftPersistence({
  directory,
  accountId,
  environment,
}: {
  directory: Pick<ResourceDirectory, 'read' | 'write' | 'remove'>
  accountId: string
  environment: string
}) {
  const scope = JSON.stringify([environment, accountId])
  const changes = new Map<string, SavedDraft>()
  let scheduled = false
  let legacy: ReturnType<typeof legacyDrafts> | undefined
  function enqueue(restore?: (entries: SavedDraft[]) => void) {
    scheduled = true
    const operation = (pending.get(scope) ?? Promise.resolve())
      .then(async () => {
        if (file instanceof Error) return
        const json = await directory.read(file)
        const entries = new Map(
          (json === undefined ? [] : decode(json).drafts).map((entry) => [
            entry.key,
            entry,
          ])
        )
        if (restore) legacy = legacyDrafts(accountId)
        for (const entry of legacy?.drafts ?? []) {
          if (!entries.has(entry.key)) entries.set(entry.key, entry)
        }
        restore?.([...entries.values()])
        scheduled = false
        if (!changes.size && !legacy?.drafts.length) return
        const batch = [...changes.values()]
        for (const entry of batch) {
          if (entry.text) entries.set(entry.key, entry)
          else entries.delete(entry.key)
        }
        if (entries.size)
          await directory.write(
            file,
            JSON.stringify({ version: 1, drafts: [...entries.values()] })
          )
        else await directory.remove(file)
        for (const entry of batch) {
          if (changes.get(entry.key) === entry) changes.delete(entry.key)
        }
        legacy?.clear()
        legacy = undefined
      })
      .catch(() => {
        if (pending.get(scope) === operation) scheduled = false
        // Keep edits in memory. Retry on the next change without overwriting
        // an unreadable file or dropping the old browser copy.
      })
      .finally(() => {
        if (pending.get(scope) === operation) pending.delete(scope)
      })
    pending.set(scope, operation)
  }
  return {
    load(restore: (entries: SavedDraft[]) => void) {
      enqueue(restore)
    },
    save(this: void, entry: SavedDraft) {
      changes.set(entry.key, entry)
      if (!scheduled) enqueue()
    },
  }
}
