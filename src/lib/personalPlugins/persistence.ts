import {
  type PluginId,
  isPluginId,
  isPluginDescription,
  isPluginName,
} from '@src/lib/personalPlugins/source'
import {
  extractInterfaces,
  type TypedContracts,
} from '@src/lib/personalPlugins/interfaces'
import { readContracts } from '@src/lib/personalPlugins/capabilities'
import {
  isReleaseVersion,
  MAX_PLUGIN_SOURCE_LENGTH,
} from '@src/lib/personalPlugins/source'
import { REGEXP_UUIDV4 } from '@src/lib/constants'
import { FileNotFound } from '@src/lib/fileSystem/fileOperations'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import { isErr, reportRejection } from '@src/lib/trap'
import { isArray, isRecord } from '@src/lib/utils'
import { parse as parseToml, stringify as stringifyToml } from 'smol-toml'
import type { SettingValue } from '@zoo/zds-plugin'
import {
  isSettingKey,
  isSettingValue,
} from '@src/lib/personalPlugins/settings/schema'

import {
  supported as supportedPluginPermissions,
  isPluginPermission,
  type PluginPermission,
} from '@src/lib/personalPlugins/permissions'
export { supportedPluginPermissions, isPluginPermission, type PluginPermission }
export const pluginPermissionLabels: Record<
  PluginPermission,
  { title: string; description: string }
> = {
  'plugin.call': {
    title: 'Send data to other installed plugins',
    description:
      'Commands can share data, including this plugin’s settings, with the listed plugins. Those plugins can retain and share it.',
  },
  'plugin.serve': {
    title: 'Answer requests from other plugins',
    description:
      'Any approved caller can send data to this plugin and receive its replies.',
  },
  'ui.notify': {
    title: 'Show notifications',
    description: 'Display a message in ZDS when a user runs a plugin command.',
  },
  'document.read': {
    title: 'Read the document you run the plugin on',
    description:
      'Read a snapshot of that open document, including unsaved text.',
  },
  'document.runAutomatically': {
    title: 'Run automatically in the plugin view',
    description:
      'Read and process matching documents whenever the plugin view is active, including as you edit.',
  },
  'document.write': {
    title: 'Edit the document you run the plugin on',
    description: 'Apply a proposed text edit when you choose an edit action.',
  },
}

declare const installationId: unique symbol
export type InstallationId = string & { readonly [installationId]: true }

export function isInstallationId(id: unknown): id is InstallationId {
  return typeof id === 'string' && REGEXP_UUIDV4.test(id)
}

export function newInstallationId(): InstallationId | Error {
  const id = crypto.randomUUID()
  if (!isInstallationId(id))
    return new Error('Invalid generated installation ID')
  return id
}

declare const digest: unique symbol
export type SnapshotReference = string & { readonly [digest]: true }

export function isSnapshotReference(
  value: unknown
): value is SnapshotReference {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
}

/** Installation identity is host-assigned; source identity and activation preference carry no grants. */
export interface PluginInstallation extends TypedContracts {
  id: InstallationId
  pluginId: PluginId
  grants: readonly PluginPermission[]
  name: string
  description?: string
  version?: string
  enabled: boolean
  source:
    | { kind: 'snapshot'; reference: SnapshotReference }
    | { kind: 'development'; path: string }
}

/** Grants belong to installation identities and are removed with their installation. */
export interface PluginPreferences {
  version: 1
  installations: readonly PluginInstallation[]
  settings: readonly {
    installationId: string
    values: Readonly<Record<string, SettingValue>>
  }[]
}

export interface PluginPreferencesSnapshot {
  preferences: PluginPreferences
  token: string | null
}

export interface PluginStorage {
  load: () => Promise<PluginPreferencesSnapshot | Error>
  readSnapshot: (reference: SnapshotReference) => Promise<string>
  save: (
    preferences: PluginPreferences,
    expectedToken: string | null,
    source?: ManagedPluginSnapshot
  ) => Promise<PluginPreferencesSnapshot | Error>
  subscribe?: (changed: () => void) => () => void
}

export interface ManagedPluginSnapshot {
  readonly reference: SnapshotReference
  readonly bytes: Uint8Array<ArrayBuffer>
}

// Preserve a leading byte order mark and reject invalid UTF-8. Substituting
// characters could change the code that runs after a restart.
const snapshotDecoder = new TextDecoder('utf-8', {
  fatal: true,
  ignoreBOM: true,
})

async function snapshotDigest(bytes: Uint8Array<ArrayBuffer>) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  const reference = Array.from(hash, (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('')
  if (!isSnapshotReference(reference))
    return new Error('Invalid generated snapshot reference')
  return reference
}

export async function createManagedPluginSnapshot(
  source: string
): Promise<ManagedPluginSnapshot | Error> {
  const bytes = new TextEncoder().encode(source)
  if (source.length > MAX_PLUGIN_SOURCE_LENGTH)
    return new Error('Plugin source exceeds 128 KB.')
  // TextEncoder replaces unpaired surrogates. Check the round trip before
  // saving a copy that might differ from the source the user reviewed.
  if (snapshotDecoder.decode(bytes) !== source)
    return new Error('Plugin source cannot be saved as UTF-8 without changes.')
  const reference = await snapshotDigest(bytes)
  return isErr(reference) ? reference : { reference, bytes }
}

function referencedSnapshots(preferences: PluginPreferences) {
  return new Set(
    preferences.installations.flatMap(({ source }) =>
      source.kind === 'snapshot' ? [source.reference] : []
    )
  )
}

export const emptyPluginPreferences = (): PluginPreferences => ({
  version: 1,
  installations: [],
  settings: [],
})

/** Parse the complete document before permitting any activation or mutation. Invalid stores are never reset implicitly. */
export function parsePluginPreferences(
  contents: string
): PluginPreferences | Error {
  try {
    if (contents.length > 5_000_000)
      return new Error('Plugin preferences exceed 5 MB.')
    const value: unknown = parseToml(contents)
    if (
      !isRecord(value) ||
      value.version !== 1 ||
      !isArray(value.installations) ||
      !isArray(value.grants)
    )
      return new Error('Unsupported plugin preferences schema.')
    if (value.installations.length > 32)
      return new Error('At most 32 plugins can be installed.')
    const installations = new Map<string, PluginInstallation>()
    for (const item of value.installations) {
      if (
        !isRecord(item) ||
        !isInstallationId(item.id) ||
        installations.has(item.id) ||
        !isPluginId(item.plugin_id) ||
        !isPluginName(item.name) ||
        (item.version !== undefined && !isReleaseVersion(item.version)) ||
        (item.description !== undefined &&
          !isPluginDescription(item.description)) ||
        typeof item.enabled !== 'boolean'
      )
        return new Error('Invalid or duplicate plugin installation.')
      if (!isRecord(item.source))
        return new Error('Invalid plugin source reference.')
      let source: PluginInstallation['source']
      if (
        item.source.kind === 'snapshot' &&
        typeof item.source.reference === 'string' &&
        isSnapshotReference(item.source.reference)
      )
        source = { kind: 'snapshot', reference: item.source.reference }
      else if (
        item.source.kind === 'development' &&
        typeof item.source.path === 'string' &&
        item.source.path.trim() &&
        item.source.path.length <= 4096
      )
        source = { kind: 'development', path: item.source.path }
      else return new Error('Invalid plugin source reference.')
      const contracts = readContracts(item.plugin_id, item)
      if (isErr(contracts)) return contracts
      if (item.exchange !== undefined) {
        if (item.exchange !== 'call' && item.exchange !== 'serve')
          return new Error('Invalid plugin service role.')
        contracts.exchange = item.exchange
      }
      if (item.signature !== undefined) {
        if (typeof item.signature !== 'string' || item.signature.length > 16000)
          return new Error('Invalid saved plugin interface.')
        const parsed = extractInterfaces(item.signature, contracts)
        if (!parsed || isErr(parsed) || parsed.signature !== item.signature)
          return new Error('Invalid saved plugin interface.')
        contracts.interfaces = parsed
      }
      installations.set(item.id, {
        grants: [],
        ...contracts,
        id: item.id,
        pluginId: item.plugin_id,
        name: item.name,
        ...(item.version ? { version: item.version } : {}),
        ...(typeof item.description === 'string' && item.description.trim()
          ? { description: item.description.trim() }
          : {}),
        enabled: item.enabled,
        source,
      })
    }
    const granted = new Set<string>()
    for (const grant of value.grants) {
      if (
        !isRecord(grant) ||
        typeof grant.installation_id !== 'string' ||
        granted.has(grant.installation_id) ||
        !isArray(grant.permissions) ||
        !grant.permissions.every(isPluginPermission)
      )
        return new Error('Invalid plugin permission grant.')
      const installation = installations.get(grant.installation_id)
      if (!installation) return new Error('Invalid plugin permission grant.')
      granted.add(installation.id)
      installation.grants = [...new Set(grant.permissions)]
    }
    const settings: PluginPreferences['settings'][number][] = []
    const configured = new Set<string>()
    if (value.settings !== undefined && !isArray(value.settings))
      return new Error('Invalid plugin settings collection.')
    for (const record of value.settings ?? []) {
      if (
        !isRecord(record) ||
        typeof record.installation_id !== 'string' ||
        !installations.has(record.installation_id) ||
        configured.has(record.installation_id) ||
        !isRecord(record.values) ||
        Object.keys(record.values).length > 128 ||
        Object.entries(record.values).some(
          ([key, value]) => !isSettingKey(key) || !isSettingValue(value)
        )
      )
        return new Error('Invalid plugin setting overrides.')
      configured.add(record.installation_id)
      const values: [string, SettingValue][] = []
      for (const [key, value] of Object.entries(record.values)) {
        if (isSettingValue(value)) values.push([key, value])
      }
      settings.push({
        installationId: record.installation_id,
        values: Object.fromEntries(values),
      })
    }
    return { version: 1, installations: [...installations.values()], settings }
  } catch (cause) {
    return new Error(
      `Cannot read plugin preferences: ${isErr(cause) ? cause.message : String(cause)}`
    )
  }
}

export function serializePluginPreferences(
  preferences: PluginPreferences
): string {
  return stringifyToml({
    version: preferences.version,
    installations: preferences.installations.map(
      ({ grants: _grants, pluginId, interfaces, ...item }) => ({
        ...(interfaces ? { signature: interfaces.signature } : {}),
        ...item,
        plugin_id: pluginId,
      })
    ),
    grants: preferences.installations.flatMap(({ id, grants }) =>
      grants.length ? [{ installation_id: id, permissions: [...grants] }] : []
    ),
    settings: preferences.settings.map(({ installationId, values }) => ({
      installation_id: installationId,
      values: { ...values },
    })),
  })
}

/** The user's configuration filesystem owns this document; no project settings participate. */
export function createFilePluginStorage(
  operations: Pick<
    FileOperationsRegistryService,
    'readFile' | 'writeFile' | 'remove'
  > & { replace: (temporary: string, destination: string) => Promise<void> },
  path: string,
  snapshotPath: (reference: SnapshotReference) => string,
  scope = path
): PluginStorage {
  const sender = crypto.randomUUID()
  const channelName = `zds.personalPlugins:${scope}`
  const read = async (): Promise<string | null | Error> => {
    try {
      return new TextDecoder().decode(await operations.readFile(path))
    } catch (cause) {
      return cause instanceof FileNotFound
        ? null
        : new Error(
            `Cannot read installed plugins: ${isErr(cause) ? cause.message : String(cause)}`
          )
    }
  }
  // Never open a live file for truncation, even when reinstalling the same digest.
  async function publishFile(
    destination: string,
    contents: string | Uint8Array
  ) {
    const temporary = destination + '.' + crypto.randomUUID() + '.tmp'
    try {
      await operations.writeFile(temporary, contents)
      await operations.replace(temporary, destination)
    } catch (cause) {
      await removeFile(temporary)
      return Promise.reject(cause)
    }
  }
  async function removeFile(file: string) {
    try {
      await operations.remove(file)
    } catch (cause) {
      if (!(cause instanceof FileNotFound)) reportRejection(cause)
    }
  }

  const load = async (): Promise<PluginPreferencesSnapshot | Error> => {
    const token = await read()
    if (isErr(token)) return token
    const preferences =
      token === null ? emptyPluginPreferences() : parsePluginPreferences(token)
    return isErr(preferences) ? preferences : { preferences, token }
  }
  return {
    load,
    async readSnapshot(reference) {
      const bytes = new Uint8Array(
        await operations.readFile(snapshotPath(reference), {
          maxBytes: 4 * MAX_PLUGIN_SOURCE_LENGTH,
        })
      )
      if ((await snapshotDigest(bytes)) !== reference)
        return Promise.reject(
          new Error(
            'The installed source differs from the approved copy. Reinstall the plugin.'
          )
        )
      return snapshotDecoder.decode(bytes)
    },
    subscribe: (changed) => {
      if (typeof BroadcastChannel === 'undefined') return () => {}
      const channel = new BroadcastChannel(channelName)
      channel.onmessage = (event: MessageEvent<unknown>) => {
        if (isRecord(event.data) && event.data.sender !== sender) changed()
      }
      return () => channel.close()
    },
    save: async (preferences, expectedToken, source) => {
      const write = async (): Promise<PluginPreferencesSnapshot | Error> => {
        const current = await read()
        if (isErr(current)) return current
        if (current !== expectedToken)
          return new Error(
            'Installed plugins changed elsewhere. Reload the list before saving.'
          )
        const token = serializePluginPreferences(preferences)
        const checked = parsePluginPreferences(token)
        if (isErr(checked)) return checked
        const previous =
          current === null
            ? emptyPluginPreferences()
            : parsePluginPreferences(current)
        if (isErr(previous)) return previous
        const oldReferences = referencedSnapshots(previous)
        const nextReferences = referencedSnapshots(checked)
        if (
          [...nextReferences].some(
            (reference) =>
              !oldReferences.has(reference) && reference !== source?.reference
          )
        )
          return new Error(
            'An installed plugin source is missing from this update.'
          )
        try {
          // Publish the reference only after the approved copy is on disk.
          if (source) {
            if (
              !nextReferences.has(source.reference) ||
              (await snapshotDigest(source.bytes)) !== source.reference
            )
              return new Error(
                'The installed plugin source does not match its reference.'
              )
            await publishFile(snapshotPath(source.reference), source.bytes)
          }
          await publishFile(path, token)
        } catch (cause) {
          if (
            source &&
            !oldReferences.has(source.reference) &&
            (await read()) === current
          )
            await removeFile(snapshotPath(source.reference))
          return new Error(
            `Cannot save installed plugins: ${isErr(cause) ? cause.message : String(cause)}`
          )
        }
        if (typeof BroadcastChannel !== 'undefined') {
          let channel: BroadcastChannel | undefined
          try {
            channel = new BroadcastChannel(channelName)
            channel.postMessage({ sender })
          } catch (cause) {
            reportRejection(cause)
          } finally {
            channel?.close()
          }
        }
        for (const reference of oldReferences) {
          if (nextReferences.has(reference)) continue
          await removeFile(snapshotPath(reference))
        }
        return { preferences: checked, token }
      }
      // Same-origin windows serialize the compare/write pair; the token also detects external edits.
      return globalThis.navigator?.locks
        ? navigator.locks.request(`zds.personalPlugins:${scope}`, write)
        : write()
    },
  }
}
