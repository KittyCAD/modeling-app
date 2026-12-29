import type { ResourceDirectory } from '@src/lib/resources/directory'
import { createFilePluginStorage } from '@src/lib/personalPlugins/persistence'

// Use the directory key for locks and notifications. Two accounts can have
// the same preferences filename without sharing updates.
export function resourcePluginStorage(directory: ResourceDirectory) {
  return createFilePluginStorage(
    directory.managed,
    'personal-plugins.toml',
    (reference) => `${reference}.zds.ts`,
    directory.managed.key
  )
}
