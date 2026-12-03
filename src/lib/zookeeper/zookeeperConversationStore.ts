import { readTextFile } from '@src/lib/fileSystem/readTextFile'
import { PROJECT_SETTINGS_FILE_NAME, REGEXP_UUIDV4 } from '@src/lib/constants'
import fsZds from '@src/lib/fs-zds'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import {
  getProjectIdFromProjectTomlContents,
  getZookeeperConversationDetailsFromProjectTomlContents,
  setZookeeperConversationInProjectTomlContents,
  setZookeeperConversationSummaryInProjectTomlContents,
} from '@src/lib/projectTomlMetadata'
import { isErr, reportRejection } from '@src/lib/trap'
import type { SavedConversationState } from '@src/lib/zookeeper/conversationStatus'

const ZOOKEEPER_CONVERSATIONS_FILE_NAME = 'ml-conversations.json'

export type ZookeeperConversations = Map<string, string>

export interface ProjectConversationOverview {
  ids: readonly string[]
  summaries: ReadonlyMap<string, string>
  states: ReadonlyMap<string, SavedConversationState>
}

export interface ProjectConversationHistory {
  ids: string[]
  summaries: ReadonlyMap<string, string>
  latestId: string | undefined
}

export interface ZookeeperConversationStore {
  readHistory: (projectId: string) => Promise<ProjectConversationHistory>
  saveProjectConversationId: (args: {
    projectId: string
    conversationId: string
  }) => Promise<void>
  saveProjectConversationSummary: (args: {
    projectId: string
    conversationId: string
    summary: string
    state: SavedConversationState
  }) => Promise<void>
}

export const jsonToZookeeperConversations = (
  json: string
): ZookeeperConversations => {
  const conversations = new Map<string, string>()
  const untypedObject = JSON.parse(json)
  for (let entry of Object.entries(untypedObject)) {
    if (typeof entry[0] === 'string' && !REGEXP_UUIDV4.test(entry[0])) {
      console.warn(
        'Expected a project id string as a key (potentially bad format)'
      )
      continue
    }
    if (typeof entry[1] === 'string' && !REGEXP_UUIDV4.test(entry[1])) {
      console.warn('Expected a conversation id string (potentially bad format)')
      continue
    }

    if (typeof entry[0] === 'string' && typeof entry[1] === 'string') {
      conversations.set(entry[0], entry[1])
    }
  }
  return conversations
}

const getZookeeperConversationsFilePath = async () => {
  const { getAppSettingsFilePath } = await import('@src/lib/desktop')
  return fsZds.join(
    fsZds.dirname(await getAppSettingsFilePath()),
    ZOOKEEPER_CONVERSATIONS_FILE_NAME
  )
}

const readZookeeperConversations = async (
  fileOperations: Pick<FileOperationsRegistryService, 'readFile'>
): Promise<ZookeeperConversations> => {
  try {
    const json = await readTextFile(
      fileOperations,
      await getZookeeperConversationsFilePath()
    )
    return jsonToZookeeperConversations(json ?? '')
  } catch {
    return new Map()
  }
}

async function readConversationData(
  fileOperations: Pick<FileOperationsRegistryService, 'readFile'>,
  contents: string,
  environment: string,
  projectId?: string
) {
  const details = getZookeeperConversationDetailsFromProjectTomlContents(
    contents,
    environment
  )
  if (isErr(details)) return Promise.reject(details)
  let legacy: string | undefined
  if (environment && details.canMigrateLegacyConversation) {
    const id = projectId ?? getProjectIdFromProjectTomlContents(contents)
    if (id) legacy = (await readZookeeperConversations(fileOperations)).get(id)
  }
  return {
    ids: legacy ? [legacy] : details.conversationIds,
    summaries: details.summaries,
    states: details.states,
    legacy,
  }
}

export async function readProjectConversationOverview(
  fileOperations: Pick<FileOperationsRegistryService, 'readFile'>,
  projectPath: string,
  environment: string,
  readProjectSettings?: () => Promise<string>
): Promise<ProjectConversationOverview> {
  const contents = await (readProjectSettings
    ? readProjectSettings()
    : readTextFile(
        fileOperations,
        fsZds.join(projectPath, PROJECT_SETTINGS_FILE_NAME)
      ))
  const { ids, summaries, states } = await readConversationData(
    fileOperations,
    contents,
    environment
  )
  if (isErr(summaries)) return Promise.reject(summaries)
  if (isErr(states)) return Promise.reject(states)
  return { ids, summaries, states }
}

let pendingOperation = Promise.resolve<unknown>(undefined)

const serialize = <T>(operation: () => Promise<T>): Promise<T> => {
  const result = pendingOperation.then(operation, operation)
  pendingOperation = result.catch(() => undefined)
  return result
}

// TODO: Coordinate project.toml updates with settings and cloud writes.
// https://github.com/KittyCAD/modeling-app/pull/14058#discussion_r4069113804
export const makeProjectZookeeperConversationStore = (
  fileOperations: FileOperationsRegistryService,
  projectPath: string,
  environmentName: string | undefined,
  projectTomlPath = fsZds.join(projectPath, PROJECT_SETTINGS_FILE_NAME)
): ZookeeperConversationStore => {
  const environment = environmentName ?? ''

  const readProjectToml = async (projectId: string) => {
    if (!environment) {
      return Promise.reject(new Error('Missing Zookeeper environment'))
    }
    const contents = await readTextFile(fileOperations, projectTomlPath)
    if (getProjectIdFromProjectTomlContents(contents) !== projectId) {
      return Promise.reject(
        new Error('Project identity changed or project.toml is invalid')
      )
    }
    return contents
  }

  const saveConversation = async (contents: string, conversationId: string) => {
    const next = setZookeeperConversationInProjectTomlContents(
      contents,
      environment,
      conversationId
    )
    if (isErr(next)) {
      return Promise.reject(next)
    }
    if (next !== contents) {
      await fileOperations.writeFile(projectTomlPath, next)
    }
  }

  return {
    readHistory(projectId) {
      return serialize(async () => {
        const contents = await readProjectToml(projectId)
        const { ids, summaries, states, legacy } = await readConversationData(
          fileOperations,
          contents,
          environment,
          projectId
        )
        if (legacy)
          await saveConversation(contents, legacy).catch(reportRejection)
        if (isErr(summaries)) reportRejection(summaries)
        if (isErr(states)) reportRejection(states)
        return {
          ids,
          summaries: isErr(summaries) ? new Map() : summaries,
          latestId: isErr(states)
            ? undefined
            : ids
                .toReversed()
                .toSorted(
                  (a, b) =>
                    (states.get(b)?.updatedAt ?? 0) -
                    (states.get(a)?.updatedAt ?? 0)
                )[0],
        }
      })
    },
    saveProjectConversationId({ projectId, conversationId }) {
      return serialize(async () => {
        await saveConversation(await readProjectToml(projectId), conversationId)
      })
    },
    saveProjectConversationSummary({
      projectId,
      conversationId,
      summary,
      state,
    }) {
      return serialize(async () => {
        const contents = await readProjectToml(projectId)
        const next = setZookeeperConversationSummaryInProjectTomlContents(
          contents,
          environment,
          conversationId,
          summary,
          state
        )
        if (isErr(next)) return Promise.reject(next)
        if (next !== contents)
          await fileOperations.writeFile(projectTomlPath, next)
      })
    },
  }
}
