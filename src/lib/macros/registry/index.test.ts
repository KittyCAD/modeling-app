import { signal } from '@preact/signals-core'
import { provide, Registry } from 'plankton'
import { expect, it, vi, onTestFinished } from 'vitest'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { createMemoryFileSystem } from '@src/lib/fs-zds/memory'
import nodefs from '@src/lib/fs-zds/nodefs'
import { createFileOperationsScheduler } from '@src/lib/fileSystem/scheduler'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import {
  authService,
  type AuthRegistryService,
} from '@src/lib/auth/registry/contract'
import { composerBehaviorsFacet } from '@src/lib/composer/registry/contract'
import { personalCollectionsFacet } from '@src/lib/resources/registry/contract'
import { personalResources } from '@src/lib/zookeeper/registry/resources'
import macros from '@src/lib/macros/registry'
import type { Command } from '@src/lib/commandTypes'
import { GLOBAL_COMMAND_SCOPES } from '@src/registry/contracts/commands'

vi.mock('@src/env', async (original) => ({
  ...(await original()),
  getEnvironmentNameFromEnv: () => 'test',
}))

it('isolates the macro collection across account changes and rejects a stale save', async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  const registry = new Registry()
  const scheduler = createFileOperationsScheduler(
    createMemoryFileSystem(nodefs.impl)
  )
  onTestFinished(async () => {
    await registry.dispose()
    await scheduler.dispose()
  })
  const user = signal({ id: 'one' })
  await registry.configure([
    macros,
    personalResources,
    provide(authService, {
      isLoggedIn: signal(true),
      user,
    } as AuthRegistryService),
    provide(fileOperationsService, scheduler.operations),
  ])
  const collection = registry
    .observe(personalCollectionsFacet)
    .value.find((c) => c.id === 'commands.macros')!
  const behavior = () =>
    registry
      .observe(composerBehaviorsFacet)
      .value.find((b) => b.id === 'commands.macros')!
  const command: Command = {
    name: 'Example',
    groupId: 'test',
    needsReview: false,
    scopes: GLOBAL_COMMAND_SCOPES,
    onSubmit: vi.fn(),
  }
  const choose = vi.fn<(c: Command) => undefined>()
  const input = {
    surface: 'palette' as const,
    text: 'example then example',
    insert: vi.fn(),
    commands: {
      options: [command],
      disabled: () => false,
      choose,
      steps: [{ command }, { command }],
    },
  }
  await behavior().actions!(input)[0].run('')
  const save = choose.mock.calls[0][0]
  await save.onSubmit({ name: 'Test' })
  expect(await collection.directory()?.list()).toEqual(['test.json'])
  const list = () =>
    behavior().menu!({ ...input, text: '/macro' })?.map((row) => row.label)
  expect(list()).toEqual(['Macro · Test'])
  user.value = { id: 'two' }
  expect(list()).not.toContain('Macro · Test')
  expect(await save.onSubmit({ name: 'Stale' })).toBeInstanceOf(Error)
  expect(await collection.directory()?.list()).toEqual([])
  user.value = { id: 'one' }
  await vi.waitFor(() => expect(list()).toEqual(['Macro · Test']))
})
