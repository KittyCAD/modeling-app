import * as Schema from 'effect/Schema'
import {
  personalDirectory,
  isResourceName,
  parseResourceName,
  type ResourceDirectory,
} from '@src/lib/resources/directory'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import type { ZookeeperConversationStore } from '@src/lib/zookeeper/zookeeperConversationStore'

export const conversationsNamespace = 'zookeeper.conversations'
export function conversationsDirectory(
  files: FileOperationsRegistryService,
  environment: string,
  account: string
) {
  if (
    !isResourceName(conversationsNamespace) ||
    !isResourceName(environment) ||
    !isResourceName(account)
  )
    return
  return personalDirectory(files, conversationsNamespace, environment, account)
}

const Turn = Schema.Struct({ prompt: Schema.String, answer: Schema.String })
const History = Schema.Struct({
  version: Schema.Literal(1),
  conversations: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      turns: Schema.Array(Turn),
    })
  ),
})
const parse = Schema.decodeUnknownSync(Schema.parseJson(History))
export type Turn = typeof Turn.Type

// A background turn and the foreground conversation can finish together.
// Serialize read-modify-write across controllers for the same personal file.
const writes = new Map<string, Promise<void>>()
export function personalHistory(
  directory: Pick<ResourceDirectory, 'read' | 'write'>,
  legacyIds: (projectId: string) => Promise<readonly string[]>
): ZookeeperConversationStore {
  async function read(projectId: string) {
    const file = parseResourceName(projectId + '.json')
    if (file instanceof Error) return Promise.reject(file)
    const json = await directory.read(file)
    return json === undefined ? [] : parse(json).conversations
  }
  function save(projectId: string, id: string, turns?: readonly Turn[]) {
    const previous = writes.get(projectId) ?? Promise.resolve()
    const operation = previous
      .catch(() => undefined)
      .then(async () => {
        const conversations = Array.from(await read(projectId))
        const index = conversations.findIndex((item) => item.id === id)
        if (index < 0) conversations.push({ id, turns: turns ?? [] })
        else if (turns && turns.length >= conversations[index].turns.length)
          conversations[index] = { id, turns }
        else return
        const file = parseResourceName(projectId + '.json')
        if (file instanceof Error) return Promise.reject(file)
        await directory.write(
          file,
          JSON.stringify({ version: 1, conversations })
        )
      })
      .finally(() => {
        if (writes.get(projectId) === operation) writes.delete(projectId)
      })
    writes.set(projectId, operation)
    return operation
  }
  return {
    async readHistory(projectId) {
      await writes.get(projectId)
      const items = await read(projectId)
      const old = await legacyIds(projectId).catch(() => [])
      return [...new Set([...old, ...items.map((item) => item.id)])]
    },
    saveProjectConversationId: ({ projectId, conversationId }) =>
      save(projectId, conversationId),
    saveTranscript: save,
  }
}
