import { afterEach, expect, it, vi } from 'vitest'
vi.mock('@src/lib/desktop', () => ({
  getAppSettingsFilePath: async () => settingsPath,
}))
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Registry } from 'plankton'
import { createPersonalPluginsExtension } from '@src/lib/personalPlugins/registry'
import { personalPluginsService } from '@src/lib/personalPlugins/registry/contract'
import { parsePluginPreferences } from '@src/lib/personalPlugins/persistence'
import { compiledHello } from '@src/lib/personalPlugins/testSupport'
import { requireSuccess } from '@src/lib/editors/testViews'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import {
  personalDirectory,
  parseResourceName,
} from '@src/lib/resources/directory'
import { resourcePluginStorage } from '@src/lib/personalPlugins/registry/storage'

let settingsPath = ''
let directory: string | undefined
let registry: Registry | undefined
afterEach(async () => {
  await registry?.dispose()
  if (directory) await rm(directory, { recursive: true, force: true })
})
it('saves the first installation and later changes when the personal directory does not exist', async () => {
  directory = await mkdtemp(join(tmpdir(), 'zds-first-plugin-'))
  settingsPath = join(directory, 'settings.toml')
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  registry = new Registry()
  await registry.configure([
    createPersonalPluginsExtension(
      resourcePluginStorage(
        personalDirectory(
          testFileOperations,
          requireSuccess(parseResourceName('personal-plugins')),
          requireSuccess(parseResourceName('test')),
          requireSuccess(parseResourceName('alice'))
        )
      )
    ),
  ])
  const manager = registry.required(personalPluginsService)
  await manager.settled()
  const reviewed = requireSuccess(await compiledHello())
  requireSuccess(
    await manager.install(
      reviewed,
      { kind: 'snapshot' },
      new Set(['ui.notify'])
    )
  )
  const preferencesPath = join(
    directory,
    'resources',
    'personal-plugins',
    'test',
    'alice',
    'personal-plugins.toml'
  )
  const installed = requireSuccess(
    parsePluginPreferences(await readFile(preferencesPath, 'utf8'))
  )
  expect(installed.installations.map((item) => item.pluginId)).toEqual([
    'hello',
  ])
  const source = installed.installations[0].source
  if (source.kind !== 'snapshot') throw new Error('Expected a snapshot')
  const managedPath = join(
    directory,
    'resources',
    'personal-plugins',
    'test',
    'alice',
    `${source.reference}.zds.ts`
  )
  expect(await readFile(managedPath, 'utf8')).toBe(reviewed.source)
  expect(await readFile(preferencesPath, 'utf8')).not.toContain('contents =')
  const id = installed.installations[0].id
  requireSuccess(await manager.setEnabled(id, false))
  expect(
    requireSuccess(
      parsePluginPreferences(await readFile(preferencesPath, 'utf8'))
    ).installations[0].enabled
  ).toBe(false)
})
