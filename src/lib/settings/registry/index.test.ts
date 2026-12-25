import { pathOf } from '@src/lib/navigation/entry'
import { selectionEntry } from '@src/lib/navigation/selection'
import { routerService } from '@src/lib/navigation/registry/contract'
import { openAccountSettings } from '@src/lib/settings/registry/accountSettings'
import { createNavigationService } from '@src/lib/navigation/registry/service'
import { statusBarGlobalItemsFacet } from '@src/lib/statusBar/registry/contract'
import { factory, provide, Registry } from 'plankton'
import { describe, expect, it } from 'vitest'
import settingsRegistryItem, {
  createSettingsExtension,
} from '@src/lib/settings/registry'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import {
  commandsFacet,
  type CommandSystemService,
  commandSystemService,
  getEffectiveCommandScopeSet,
  isCommandSearchable,
} from '@src/registry/contracts/commands'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { settingsService } from '@src/registry/contracts/settings'
import { provideWasmPromise } from '@src/registry/contracts/wasm'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { vi } from 'vitest'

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
  it.each([
    ['Keybinds', 'keybindings'],
    ['Plugins', 'plugins'],
  ])(
    'opens %s from the command palette on Home and in a project',
    async (label, tab) => {
      await using registry = new Registry()
      const router = createNavigationService()
      await registry.configure([
        settingsRegistryItem,
        provide(routerService, router),
      ])
      const scopes = getEffectiveCommandScopeSet([])
      const command = registry
        .get(commandsFacet)
        .find(
          (item) =>
            item.displayName === label && isCommandSearchable(item, scopes)
        )
      if (!command) throw new Error(`Missing palette command: ${label}`)

      for (const path of [
        '/home?library=team',
        '/project/part?file=plate.kcl',
      ]) {
        await router.navigate(path)
        await command.onSubmit()
        expect(pathOf(selectionEntry(router.selection.peek()))).toBe(
          `${path}&settings=${tab}`
        )
      }
    }
  )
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
