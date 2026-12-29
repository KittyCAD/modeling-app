import { workspaceDefinitionsFacet } from '@src/lib/workspaces/registry/contract'
import { signal } from '@preact/signals-core'
import { runCommand } from '@src/lib/commands/operation'
import { registryReplacements } from '@src/lib/registryReplacements/registry/coordination'
import { factory, Registry } from 'plankton'
import { expect, it, vi } from 'vitest'
import {
  personalDirectory,
  parseResourceName,
} from '@src/lib/resources/directory'
import { requireSuccess } from '@src/lib/editors/testViews'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  accountPlugins,
  resourcePluginStorage,
} from '@src/lib/personalPlugins/registry/index'
import { personalPluginsService } from '@src/lib/personalPlugins/registry/contract'
import { commandsFacet } from '@src/registry/contracts/commands'
import {
  compiledHello,
  installSnapshot,
} from '@src/lib/personalPlugins/testSupport'
let root: string
vi.mock('@src/lib/desktop', () => ({
  getAppSettingsFilePath: async () => join(root, 'settings.toml'),
}))
const owner = signal<
  { directory: ReturnType<typeof personalDirectory> } | undefined
>(undefined)
vi.mock('@src/lib/resources/registry/personal', async () => {
  const { factory } = await import('plankton')
  return {
    personalStorage: factory({ create: () => ({ exports: () => owner }) }),
  }
})
it('withdraws commands on sign-out and restores grants only for the original account', async () => {
  root = await mkdtemp(join(tmpdir(), 'plugin-accounts-'))
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  const directory = (id: string) =>
    personalDirectory(
      testFileOperations,
      requireSuccess(parseResourceName('personal-plugins')),
      requireSuccess(parseResourceName('test')),
      requireSuccess(parseResourceName(id))
    )
  const open = (id: string) => {
    owner.value = { directory: directory(id) }
  }
  const registry = new Registry()
  try {
    const release = Promise.withResolvers<undefined>()
    let block!: () => Promise<undefined>
    const blocker = factory({
      dependencies: { enqueue: registryReplacements },
      create({ enqueue }) {
        block = () => enqueue(() => release.promise)
        return {}
      },
    })
    await registry.configure([accountPlugins, blocker])
    requireSuccess(
      await installSnapshot(
        resourcePluginStorage(directory('alice')),
        requireSuccess(await compiledHello())
      )
    )
    open('alice')
    await vi.waitFor(() =>
      expect(registry.optional(personalPluginsService)?.ready.value).toBe(true)
    )
    await vi.waitFor(() =>
      expect(
        registry
          .get(commandsFacet)
          .filter((item) => item.groupId.startsWith('personal.installed-'))
      ).toHaveLength(1)
    )
    const offersPlugins = () =>
      registry
        .get(workspaceDefinitionsFacet)
        .some((candidate) => candidate.workspace.id === 'personalPlugins')
    expect(offersPlugins()).toBe(true)
    const [retained] = registry
      .get(commandsFacet)
      .filter((item) => item.groupId.startsWith('personal.installed-'))
    const waiting = block()
    try {
      owner.value = undefined
      expect(
        registry
          .get(commandsFacet)
          .filter((item) => item.groupId.startsWith('personal.installed-'))
      ).toContain(retained)
      expect(await runCommand(retained)).toBeInstanceOf(Error)
    } finally {
      release.resolve(undefined)
      await waiting
    }
    await vi.waitFor(() =>
      expect(registry.optional(personalPluginsService)).toBeUndefined()
    )
    expect(
      registry
        .get(commandsFacet)
        .filter((item) => item.groupId.startsWith('personal.installed-'))
    ).toHaveLength(0)
    expect(offersPlugins()).toBe(false)
    open('bob')
    await vi.waitFor(() =>
      expect(registry.optional(personalPluginsService)?.ready.value).toBe(true)
    )
    expect(
      registry.required(personalPluginsService).entries.value
    ).toHaveLength(0)
    open('alice')
    await vi.waitFor(() =>
      expect(
        registry
          .get(commandsFacet)
          .filter((item) => item.groupId.startsWith('personal.installed-'))
      ).toHaveLength(1)
    )
  } finally {
    await registry.dispose()
    await rm(root, { recursive: true, force: true })
  }
})
