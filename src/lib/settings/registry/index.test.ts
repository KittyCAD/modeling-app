import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import { createNavigationService } from '@src/lib/navigation/registry/service'
import { selectionEntry } from '@src/lib/navigation/selection'
import settingsRegistryItem, {
  createSettingsExtension,
} from '@src/lib/settings/registry'
import { openAccountSettings } from '@src/lib/settings/registry/accountSettings'
import { statusBarGlobalItemsFacet } from '@src/lib/statusBar/registry/contract'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import {
  type CommandSystemService,
  commandSystemService,
} from '@src/registry/contracts/commands'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { settingsService } from '@src/registry/contracts/settings'
import { provideWasmPromise } from '@src/registry/contracts/wasm'
import { factory, Registry } from 'plankton'
import { describe, expect, it, vi } from 'vitest'

// Toolbar commands load generated WASM; this suite exercises the extension's own behavior.
vi.mock('@src/registry/extensions/commands/toolbarCommands', () => ({
  createToolbarCommands: () => [],
}))

describe('settings extension', () => {
  it('leaves the status bar free of Settings controls', async () => {
    const registry = new Registry()
    await registry.configure([settingsRegistryItem])
    expect(registry.get(statusBarGlobalItemsFacet)).toEqual([])
    await registry.dispose()
  })
  it('keeps the selected library when Help opens Keyboard shortcuts', () => {
    const router = createNavigationService()
    const navigate = vi.fn()
    router.commit({
      ...selectionEntry(router.selection.peek()),
      pathname: '/home',
      search: '?library=team&pool=existing',
    })
    router.connect(navigate)
    openAccountSettings('keybindings', router)
    expect(navigate).toHaveBeenCalledWith(
      '/home?library=team&pool=existing&settings=keybindings',
      expect.objectContaining({ replace: false })
    )
  })
  it('keeps one theme watcher when registering commands reads settings during startup', async () => {
    const registry = new Registry()
    const send = vi
      .fn()
      .mockImplementationOnce(() => registry.required(settingsService).actor)
    const observe = vi
      .fn()
      .mockImplementationOnce(() => registry.required(settingsService).current)
    const owner = createSettingsExtension({
      commands: factory({
        create: () => ({
          exports: {
            get actor() {
              observe()
              return { send }
            },
          } as unknown as CommandSystemService,
        }),
      }),
      files: factory({
        create: () => ({ exports: { operations: testFileOperations } }),
      }),
    })
    try {
      await registry.configure([
        owner,
        provideWasmPromise(() => new Promise<ModuleType>(() => {})),
      ])
      const actor = registry.required(settingsService).actor
      expect(observe).toHaveBeenCalledOnce()
      expect(observe.mock.results[0].value).toBe(
        registry.required(settingsService).current
      )
      expect(send).toHaveBeenCalledOnce()
      expect(send.mock.results[0].value).toBe(actor)
    } finally {
      await registry.dispose()
    }
  })
  it('constructs its actor from injected commands and files without global service providers', async () => {
    const registry = new Registry()
    const commands = {
      actor: { send: vi.fn() },
    } as unknown as CommandSystemService
    const owner = createSettingsExtension({
      commands: factory({ create: () => ({ exports: commands }) }),
      files: factory({
        create: () => ({ exports: { operations: testFileOperations } }),
      }),
    })
    try {
      await registry.configure([
        owner,
        provideWasmPromise(() => new Promise<ModuleType>(() => {})),
      ])
      const context = registry
        .required(settingsService)
        .actor.getSnapshot().context
      expect(context.commandBarActor).toBe(commands.actor)
      expect(context.fileOperations).toBe(testFileOperations)
      expect(registry.optional(commandSystemService)).toBeUndefined()
      expect(registry.optional(fileOperationsService)).toBeUndefined()
    } finally {
      await registry.dispose()
    }
  })
})
