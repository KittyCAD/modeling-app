import { selectionEntry } from '@src/lib/navigation/selection'
import { openAccountSettings } from '@src/lib/settings/registry/accountSettings'
import { createNavigationService } from '@src/lib/navigation/registry/service'
import { statusBarGlobalItemsFacet } from '@src/lib/statusBar/registry/contract'
import { factory, Registry } from 'plankton'
import { describe, expect, it } from 'vitest'
import settingsRegistryItem, {
  createSettingsExtension,
} from '@src/lib/settings/registry'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import {
  type CommandSystemService,
  commandSystemService,
} from '@src/registry/contracts/commands'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { provideWasmPromise } from '@src/registry/contracts/wasm'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import {
  settingsFacet,
  settingsService,
} from '@src/lib/settings/registry/contract'
import { vi } from 'vitest'

// Toolbar commands load generated WASM; this suite exercises the extension's own behavior.
vi.mock('@src/registry/extensions/commands/toolbarCommands', () => ({
  createToolbarCommands: () => [],
}))

describe('settings extension', () => {
  it('publishes built-in fields as independent definitions before starting the actor', async () => {
    const registry = new Registry()
    try {
      await registry.configure([settingsRegistryItem])
      const unit = registry.get(settingsFacet).modeling.defaultUnit
      const first = unit.createSetting()
      first.project = 'cm'
      expect(unit.createSetting().project).toBeUndefined()
    } finally {
      await registry.dispose()
    }
  })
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
  it('constructs its actor from injected commands and files without global service providers', async () => {
    const registry = new Registry()
    const commands = {
      send: vi.fn(),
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
      expect(context.commandDispatch).toBe(commands)
      expect(context.fileOperations).toBe(testFileOperations)
      expect(registry.optional(commandSystemService)).toBeUndefined()
      expect(registry.optional(fileOperationsService)).toBeUndefined()
    } finally {
      await registry.dispose()
    }
  })
})
