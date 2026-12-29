import type { ResourceDirectory } from '@src/lib/resources/directory'
import { createFilePluginStorage } from '@src/lib/personalPlugins/persistence'

export function resourcePluginStorage(directory: ResourceDirectory) {
  return createFilePluginStorage(
    directory.managed,
    'personal-plugins.toml',
    (reference) => `${reference}.zds.ts`,
    directory.managed.key
  )
}
