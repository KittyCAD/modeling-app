import type { ProjectCatalogEntry } from '@src/lib/projectLibraries/registry/catalog'
import { readTextFile } from '@src/lib/fileSystem/readTextFile'
import { PROJECT_SETTINGS_FILE_NAME, REGEXP_UUIDV4 } from '@src/lib/constants'
import fsZds from '@src/lib/fs-zds'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import {
  getProjectIdFromProjectTomlContents,
  getZookeeperConversationMetadataFromProjectTomlContents,
  setZookeeperConversationInProjectTomlContents,
} from '@src/lib/projectTomlMetadata'
import { isErr, reportRejection } from '@src/lib/trap'

const ZOOKEEPER_CONVERSATIONS_FILE_NAME = 'ml-conversations.json'

export type ZookeeperConversations = Map<string, string>

export interface ZookeeperConversationStore {
  readHistory: (projectId: string) => Promise<{
    ids: readonly string[]
    resumeId: string | undefined
  }>
  clearActiveConversation: (projectId: string) => Promise<void>
  saveProjectConversationId: (args: {
    projectId: string
    conversationId: string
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
  const details = getZookeeperConversationMetadataFromProjectTomlContents(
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
    startFresh: details.startFresh,
    ids: legacy ? [legacy] : details.conversationIds,
    legacy,
  }
}

export async function readProjectConversationIds(
  fileOperations: Pick<FileOperationsRegistryService, 'readFile'>,
  projectPath: string,
  environment: string,
  readProjectSettings?: ProjectCatalogEntry['readProjectSettings']
) {
  const { contents, revision } = readProjectSettings
    ? await readProjectSettings()
    : {
        contents: await readTextFile(
          fileOperations,
          fsZds.join(projectPath, PROJECT_SETTINGS_FILE_NAME)
        ),
        revision: undefined,
      }
  const { ids, legacy } = await readConversationData(
    fileOperations,
    contents,
    environment
  )
  // Legacy associations live outside the versioned project.
  return { ids, revision: legacy ? undefined : revision }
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

  const saveConversation = async (
    contents: string,
    conversationId: string | null
  ) => {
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
        const { ids, legacy, startFresh } = await readConversationData(
          fileOperations,
          contents,
          environment,
          projectId
        )
        if (legacy)
          await saveConversation(contents, legacy).catch(reportRejection)
        return { ids, resumeId: startFresh ? undefined : ids.at(-1) }
      })
    },
    clearActiveConversation(projectId) {
      return serialize(async () => {
        const contents = await readProjectToml(projectId)
        const { ids, legacy } = await readConversationData(
          fileOperations,
          contents,
          environment,
          projectId
        )
        if (!ids.length) {
          return
        }
        const migrated = legacy
          ? setZookeeperConversationInProjectTomlContents(
              contents,
              environment,
              legacy
            )
          : contents
        if (isErr(migrated)) {
          return Promise.reject(migrated)
        }
        await saveConversation(migrated, null)
      })
    },
    saveProjectConversationId({ projectId, conversationId }) {
      return serialize(async () => {
        await saveConversation(await readProjectToml(projectId), conversationId)
      })
    },
  }
}
