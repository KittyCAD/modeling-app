import { isArray } from '@src/lib/utils'
import {
  parse as parseToml,
  stringify as stringifyToml,
  type TomlTable,
  type TomlValue,
} from 'smol-toml'
import { REGEXP_UUIDV4 } from '@src/lib/constants'
import { isErr } from '@src/lib/trap'
import type { SavedConversationState } from '@src/lib/zookeeper/conversationStatus'

function parseProjectToml(contents: string): TomlTable | undefined {
  try {
    return parseToml(contents)
  } catch {
    return undefined
  }
}

function getNonEmptyString(value: TomlValue | undefined) {
  return typeof value === 'string' && value.trim() ? value : undefined
}

function isTomlTable(value: TomlValue | undefined): value is TomlTable {
  return (
    typeof value === 'object' &&
    value !== null &&
    !isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  )
}

function isEmptyTomlTable(value: TomlTable) {
  return Object.keys(value).length === 0
}

const ROOT_SCALAR_KEY_ORDER = ['title', 'default_file']
const ROOT_TABLE_KEY_ORDER = ['settings', 'cloud']
const SETTINGS_TABLE_KEY_ORDER = ['app', 'meta', 'modeling']
const CLOUD_ENVIRONMENT_SCALAR_KEY_ORDER = ['project_id']

function normalizeProjectTomlPath(path: string) {
  return path
    .replaceAll('\\', '/')
    .replace(/^\/+/g, '')
    .replace(/^(?:\.\/)+/g, '')
}

function orderedKeys(keys: string[], preferredKeys: string[]) {
  return [
    ...preferredKeys.filter((key) => keys.includes(key)),
    ...keys
      .filter((key) => !preferredKeys.includes(key))
      .toSorted((a, b) => a.localeCompare(b)),
  ]
}

function scalarKeyOrderForPath(path: string[]) {
  if (path.length === 0) {
    return ROOT_SCALAR_KEY_ORDER
  }
  if (path[0] === 'cloud' && path.length === 2) {
    return CLOUD_ENVIRONMENT_SCALAR_KEY_ORDER
  }
  return []
}

function tableKeyOrderForPath(path: string[]) {
  if (path.length === 0) {
    return ROOT_TABLE_KEY_ORDER
  }
  if (path.length === 1 && path[0] === 'settings') {
    return SETTINGS_TABLE_KEY_ORDER
  }
  return []
}

function normalizeTomlValue(value: TomlValue, path: string[]): TomlValue {
  if (isTomlTable(value)) {
    return normalizeTomlTable(value, path)
  }
  if (isArray(value)) {
    return value.map((item) => normalizeTomlValue(item, path))
  }
  return value
}

function normalizeTomlTable(table: TomlTable, path: string[] = []) {
  const nextTable: TomlTable = {}
  const scalarKeys: string[] = []
  const tableKeys: string[] = []

  for (const [key, value] of Object.entries(table)) {
    if (isTomlTable(value)) {
      tableKeys.push(key)
    } else {
      scalarKeys.push(key)
    }
  }

  for (const key of orderedKeys(scalarKeys, scalarKeyOrderForPath(path))) {
    nextTable[key] = normalizeTomlValue(table[key], [...path, key])
  }
  for (const key of orderedKeys(tableKeys, tableKeyOrderForPath(path))) {
    nextTable[key] = normalizeTomlValue(table[key], [...path, key])
  }

  return nextTable
}

function stringifyProjectToml(table: TomlTable) {
  return stringifyToml(normalizeTomlTable(table))
}

export function normalizeProjectTomlContents(contents: string) {
  const table = parseProjectToml(contents)
  if (!table) {
    return contents
  }
  return stringifyProjectToml(table)
}

export function getProjectDefaultFileFromProjectTomlContents(contents: string) {
  const table = parseProjectToml(contents)
  if (!table) {
    return undefined
  }

  const defaultFile = getNonEmptyString(table.default_file)
  return defaultFile ? normalizeProjectTomlPath(defaultFile) : undefined
}

/** Parse descriptive metadata without creating configuration or applying app settings. */
export function readProjectMetadataFromToml(
  contents: string
): { title?: string; defaultFile?: string } | Error {
  const table = parseProjectToml(contents)
  if (!table) return new Error('Unable to parse project.toml')
  if (table.title !== undefined && typeof table.title !== 'string') {
    return new Error('Project title in project.toml must be a string')
  }
  const defaultFile = getNonEmptyString(table.default_file)
  return {
    title: getNonEmptyString(table.title),
    ...(defaultFile
      ? { defaultFile: normalizeProjectTomlPath(defaultFile) }
      : {}),
  }
}

export function getProjectTitleFromProjectTomlContents(contents: string) {
  const table = parseProjectToml(contents)
  if (!table) {
    return undefined
  }

  return getNonEmptyString(table.title)
}

export function getProjectIdFromProjectTomlContents(contents: string) {
  const table = parseProjectToml(contents)
  if (
    !table ||
    !isTomlTable(table.settings) ||
    !isTomlTable(table.settings.meta)
  ) {
    return undefined
  }

  return getNonEmptyString(table.settings.meta.id)
}

export function setProjectIdInProjectTomlContents(
  contents: string,
  projectId: string
) {
  const table = parseProjectToml(contents)
  if (!table) {
    return new Error('Unable to parse project.toml while updating project ID')
  }

  if (!isTomlTable(table.settings)) {
    table.settings = {}
  }
  const settings = table.settings
  if (!isTomlTable(settings.meta)) {
    settings.meta = {}
  }
  settings.meta.id = projectId
  delete table.zookeeper

  return stringifyProjectToml(table)
}

interface ConversationMetadata {
  conversationIds: string[]
  canMigrateLegacyConversation: boolean
  environment?: TomlTable
}

function readConversationMetadata(
  table: TomlTable | undefined,
  environmentName: string
): ConversationMetadata | Error {
  if (!table)
    return new Error(
      'Unable to parse project.toml while reading Zookeeper conversation'
    )
  if (table.zookeeper === undefined) {
    return { conversationIds: [], canMigrateLegacyConversation: true }
  }
  const zookeeper = table.zookeeper
  if (!isTomlTable(zookeeper)) {
    return new Error('Invalid Zookeeper metadata in project.toml')
  }
  const environment = zookeeper[environmentName]
  // Once migrated, never reuse the unscoped legacy mapping in another environment.
  if (environment === undefined) {
    return { conversationIds: [], canMigrateLegacyConversation: false }
  }
  if (!isTomlTable(environment)) {
    return new Error('Invalid Zookeeper environment metadata in project.toml')
  }
  const conversationIds = environment.conversation_ids ?? []
  if (
    !isArray(conversationIds) ||
    !conversationIds.every(
      (id): id is string => typeof id === 'string' && REGEXP_UUIDV4.test(id)
    )
  ) {
    return new Error('Invalid Zookeeper conversation IDs in project.toml')
  }
  return {
    conversationIds,
    environment,
    // Keep an empty list so another device cannot restore the cleared legacy mapping.
    canMigrateLegacyConversation:
      environment.conversation_ids === undefined &&
      Object.keys(zookeeper).length === 1,
  }
}

export function setZookeeperConversationInProjectTomlContents(
  contents: string,
  environmentName: string,
  conversationId: string
): string | Error {
  const table = parseProjectToml(contents)
  if (!table)
    return new Error(
      'Unable to parse project.toml while reading Zookeeper conversation'
    )
  const current = readConversationMetadata(table, environmentName)
  if (isErr(current)) return current
  if (!REGEXP_UUIDV4.test(conversationId)) {
    return new Error('Invalid Zookeeper conversation ID')
  }
  if (!isTomlTable(table.zookeeper)) {
    table.zookeeper = {}
  }
  const zookeeper = table.zookeeper
  if (!isTomlTable(zookeeper[environmentName])) {
    zookeeper[environmentName] = {}
  }
  const environment = zookeeper[environmentName]
  const { conversationIds } = current
  if (conversationIds.includes(conversationId)) return contents
  environment.conversation_ids = [...conversationIds, conversationId]
  return stringifyProjectToml(table)
}

function readConversationSummaries(metadata: ConversationMetadata) {
  const summaries = metadata.environment?.conversation_summaries
  if (summaries === undefined) return new Map()
  if (!isTomlTable(summaries)) {
    return new Error('Invalid Zookeeper conversation summaries in project.toml')
  }
  const savedIds = new Set(metadata.conversationIds)
  const result = new Map<string, string>()
  for (const [id, summary] of Object.entries(summaries)) {
    if (savedIds.has(id) && typeof summary === 'string' && summary.trim()) {
      result.set(id, summary)
    }
  }
  return result
}

export function setZookeeperConversationSummaryInProjectTomlContents(
  contents: string,
  environmentName: string,
  conversationId: string,
  summary: string,
  state: SavedConversationState
): string | Error {
  const table = parseProjectToml(contents)
  if (!table)
    return new Error(
      'Unable to parse project.toml while reading Zookeeper conversation'
    )
  const metadata = readConversationMetadata(table, environmentName)
  if (isErr(metadata)) return metadata
  if (!metadata.conversationIds.includes(conversationId)) {
    return new Error('Cannot summarize an unsaved Zookeeper conversation')
  }
  const shortSummary = summary.trim().slice(0, 140)
  if (!shortSummary) return new Error('Zookeeper summary is empty')
  const environment = metadata.environment
  if (!environment) return new Error('Unable to update Zookeeper summaries')
  const summaries = environment.conversation_summaries
  if (summaries !== undefined && !isTomlTable(summaries)) {
    return new Error('Invalid Zookeeper conversation summaries in project.toml')
  }
  const states = environment.conversation_states
  if (states !== undefined && !isTomlTable(states)) {
    return new Error('Invalid Zookeeper conversation states in project.toml')
  }
  environment.conversation_summaries = {
    ...(summaries ?? {}),
    [conversationId]: shortSummary,
  }
  environment.conversation_states = {
    ...(states ?? {}),
    [conversationId]: {
      status: state.status,
      updated_at: state.updatedAt,
      ...(state.status === 'question' && state.question
        ? { question: state.question }
        : {}),
    },
  }
  return stringifyProjectToml(table)
}

function readConversationStates(metadata: ConversationMetadata) {
  const states = metadata.environment?.conversation_states
  const result = new Map<string, SavedConversationState>()
  if (states === undefined) return result
  if (!isTomlTable(states))
    return new Error('Invalid Zookeeper conversation states in project.toml')
  for (const id of metadata.conversationIds) {
    const state = states[id]
    if (!isTomlTable(state)) continue
    const status = state.status
    if (
      status !== 'idle' &&
      status !== 'working' &&
      status !== 'complete' &&
      status !== 'question' &&
      status !== 'interrupted' &&
      status !== 'error'
    )
      continue
    if (
      typeof state.updated_at !== 'number' ||
      !Number.isFinite(state.updated_at)
    )
      continue
    result.set(id, {
      status,
      updatedAt: state.updated_at,
      ...(status === 'question' && typeof state.question === 'string'
        ? { question: state.question }
        : {}),
    })
  }
  return result
}

export function getZookeeperConversationDetailsFromProjectTomlContents(
  contents: string,
  environmentName: string
) {
  const metadata = readConversationMetadata(
    parseProjectToml(contents),
    environmentName
  )
  if (isErr(metadata)) return metadata
  return {
    conversationIds: metadata.conversationIds,
    canMigrateLegacyConversation: metadata.canMigrateLegacyConversation,
    summaries: readConversationSummaries(metadata),
    states: readConversationStates(metadata),
  }
}

export function setProjectTitleInProjectTomlContents(
  contents: string,
  title: string
) {
  const table = parseProjectToml(contents) ?? {}
  table.title = title
  return stringifyProjectToml(table)
}

export function prepareProjectTomlForDuplication(
  contents: string,
  title: string,
  projectId: string
) {
  const table = parseProjectToml(contents)
  if (!table) {
    return new Error('Unable to parse project.toml while duplicating project')
  }

  table.title = title
  delete table.cloud

  if (!isTomlTable(table.settings)) {
    table.settings = {}
  }
  const settings = table.settings
  if (!isTomlTable(settings.meta)) {
    settings.meta = {}
  }
  settings.meta.id = projectId
  delete table.zookeeper

  return stringifyProjectToml(table)
}

export function setProjectDefaultFileInProjectTomlContents(
  contents: string,
  defaultFile: string
) {
  const table = parseProjectToml(contents) ?? {}
  table.default_file = normalizeProjectTomlPath(defaultFile)
  return stringifyProjectToml(table)
}

export function preserveProjectTomlMetadataInProjectSettingsContents(
  existingContents: string,
  nextProjectSettingsContents: string
) {
  const existingTable = parseProjectToml(existingContents)
  if (!existingTable) {
    return normalizeProjectTomlContents(nextProjectSettingsContents)
  }

  const nextTable = parseProjectToml(nextProjectSettingsContents) ?? {}
  for (const [key, value] of Object.entries(existingTable)) {
    if (key !== 'settings' && !(key in nextTable)) {
      nextTable[key] = value
    }
  }

  return stringifyProjectToml(nextTable)
}

export function setCloudProjectIdInProjectTomlContents(
  contents: string,
  environmentName: string,
  projectId: string
) {
  const table = parseProjectToml(contents)
  if (!table) {
    return new Error(
      'Unable to parse project.toml while updating cloud project ID'
    )
  }
  if (!isTomlTable(table.cloud)) {
    table.cloud = {}
  }

  const cloud = table.cloud
  let environment = cloud[environmentName]
  if (!isTomlTable(environment)) {
    environment = {}
    cloud[environmentName] = environment
  }

  environment.project_id = projectId
  return stringifyProjectToml(table)
}

export function getCloudProjectIdFromProjectTomlContents(
  contents: string,
  environmentName?: string
) {
  const table = parseProjectToml(contents)
  if (!table || !isTomlTable(table.cloud)) {
    return undefined
  }

  if (environmentName) {
    const environment = table.cloud[environmentName]
    if (!isTomlTable(environment)) {
      return undefined
    }
    return getNonEmptyString(environment.project_id)
  }

  for (const environment of Object.values(table.cloud)) {
    if (!isTomlTable(environment)) {
      continue
    }
    const projectId = getNonEmptyString(environment.project_id)
    if (projectId) {
      return projectId
    }
  }

  return undefined
}

export function removeCloudProjectIdFromProjectTomlContents(
  contents: string,
  environmentName: string
) {
  const table = parseProjectToml(contents)
  if (!table || !isTomlTable(table.cloud)) {
    return contents
  }

  const environment = table.cloud[environmentName]
  if (!isTomlTable(environment)) {
    return contents
  }

  delete environment.project_id
  if (isEmptyTomlTable(environment)) {
    delete table.cloud[environmentName]
  }
  if (isEmptyTomlTable(table.cloud)) {
    delete table.cloud
  }

  return stringifyProjectToml(table)
}
