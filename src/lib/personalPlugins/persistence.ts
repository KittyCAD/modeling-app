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
export const supportedPluginPermissions = ['ui.notify'] as const
export type PluginPermission = (typeof supportedPluginPermissions)[number]

/** ZDS assigns id. The author chooses pluginId and can reuse someone else's value. */
export interface PluginInstallation {
  id: string
  pluginId: string
  name: string
  description?: string
  version?: string
  enabled: boolean
  source:
    | { kind: 'snapshot'; reference: string }
    | { kind: 'development'; path: string }
}

/** Grants belong to installation identities and are removed with their installation. */
export interface PluginPreferences {
  version: 1
  installations: readonly PluginInstallation[]
  grants: readonly {
    installationId: string
    permissions: readonly PluginPermission[]
  }[]
}

// The token is the exact preferences text read from storage. A missing file
// has a null token so two first-time saves can detect a competing creation.
export interface PluginPreferencesSnapshot {
  preferences: PluginPreferences
  token: string | null
}

export interface PluginStorage {
  load: () => Promise<PluginPreferencesSnapshot | Error>
  readSnapshot: (reference: string) => Promise<string>
  save: (
    preferences: PluginPreferences,
    expectedToken: string | null,
    source?: ManagedPluginSnapshot
  ) => Promise<PluginPreferencesSnapshot | Error>
  subscribe?: (changed: () => void) => () => void
}

export interface ManagedPluginSnapshot {
  readonly reference: string
  readonly bytes: Uint8Array<ArrayBuffer>
}

// A stored reference becomes part of a filename. Accept only a digest here
// so a malformed record cannot supply a relative path.
const snapshotReference = /^[a-f0-9]{64}$/
// Preserve a leading byte order mark and reject invalid UTF-8. Substituting
// characters could change the code that runs after a restart.
const snapshotDecoder = new TextDecoder('utf-8', {
  fatal: true,
  ignoreBOM: true,
})

async function snapshotDigest(bytes: Uint8Array<ArrayBuffer>) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('')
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
  return { reference: await snapshotDigest(bytes), bytes }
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
  grants: [],
})

export function isPluginPermission(value: unknown): value is PluginPermission {
  return value === 'ui.notify'
}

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
    if (
      value.settings !== undefined &&
      (!isArray(value.settings) || value.settings.length > 0)
    )
      return new Error('This build cannot load plugin setting overrides.')
    if (value.installations.length > 32)
      return new Error('At most 32 plugins can be installed.')
    const installations: PluginInstallation[] = []
    const ids = new Set<string>()
    for (const item of value.installations) {
      if (
        !isRecord(item) ||
        typeof item.id !== 'string' ||
        !REGEXP_UUIDV4.test(item.id) ||
        ids.has(item.id) ||
        typeof item.plugin_id !== 'string' ||
        !/^[a-z][a-z0-9-]{0,63}$/.test(item.plugin_id) ||
        typeof item.name !== 'string' ||
        !item.name.trim() ||
        item.name.length > 120 ||
        (item.version !== undefined && !isReleaseVersion(item.version)) ||
        (item.description !== undefined &&
          (typeof item.description !== 'string' ||
            item.description.length > 2000)) ||
        typeof item.enabled !== 'boolean' ||
        !isRecord(item.source)
      )
        return new Error('Invalid or duplicate plugin installation.')
      let source: PluginInstallation['source']
      if (
        item.source.kind === 'snapshot' &&
        typeof item.source.reference === 'string' &&
        snapshotReference.test(item.source.reference)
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
      ids.add(item.id)
      installations.push({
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
    // Resolve grants only after collecting all installation IDs. Reject duplicate
    // and orphaned rows so there is exactly one interpretation of each approval.
    const grants: PluginPreferences['grants'][number][] = []
    const granted = new Set<string>()
    for (const grant of value.grants) {
      if (
        !isRecord(grant) ||
        typeof grant.installation_id !== 'string' ||
        !ids.has(grant.installation_id) ||
        granted.has(grant.installation_id) ||
        !isArray(grant.permissions) ||
        !grant.permissions.every(isPluginPermission)
      )
        return new Error('Invalid plugin permission grant.')
      granted.add(grant.installation_id)
      grants.push({
        installationId: grant.installation_id,
        permissions: [...new Set(grant.permissions)],
      })
    }
    return { version: 1, installations, grants }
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
    installations: preferences.installations.map(({ pluginId, ...item }) => ({
      ...item,
      plugin_id: pluginId,
    })),
    grants: preferences.grants.map(({ installationId, permissions }) => ({
      installation_id: installationId,
      permissions: [...permissions],
    })),
  })
}

/** Store each account's grants alongside its snapshots, outside project files. */
export function createFilePluginStorage(
  operations: Pick<
    FileOperationsRegistryService,
    'readFile' | 'writeFile' | 'remove'
  > & { replace: (temporary: string, destination: string) => Promise<void> },
  path: string,
  snapshotPath: (reference: string) => string,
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
      if (!snapshotReference.test(reference))
        return Promise.reject(
          new Error('Invalid installed plugin source reference.')
        )
      const bytes = new Uint8Array(
        await operations.readFile(snapshotPath(reference), {
          maxBytes: 4 * MAX_PLUGIN_SOURCE_LENGTH,
        })
      )
      // Verify the bytes before compilation. This detects a changed copy as long
      // as the account's stored reference is intact. It cannot identify an author.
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
      // Treat messages as a reason to reload. Never accept grants from a message.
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
        // An update may keep an existing reference or introduce the source supplied
        // with this save. A leftover file in the directory is insufficient approval.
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
        // Several installations can share a copy. Remove it only after publishing
        // preferences that no longer refer to it.
        for (const reference of oldReferences) {
          if (nextReferences.has(reference)) continue
          await removeFile(snapshotPath(reference))
        }
        return { preferences: checked, token }
      }
      // Web Locks keep cooperating windows from passing the same token check.
      // Without a lock, a writer can still race us between the check and replace.
      return globalThis.navigator?.locks
        ? navigator.locks.request(`zds.personalPlugins:${scope}`, write)
        : write()
    },
  }
}
