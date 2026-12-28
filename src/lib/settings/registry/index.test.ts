import { commandBarPreferences } from '@src/lib/commandBar/registry/preferences'
import { kclPreferences } from '@src/lib/kcl/registry/preferences'
import { contribute } from 'plankton'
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
  commandsFacet,
  commandSystemService,
} from '@src/registry/contracts/commands'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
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
      await registry.configure([
        settingsRegistryItem,
        contribute(settingsFacet, () => kclPreferences),
      ])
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
    await registry.configure([
      settingsRegistryItem,
      contribute(settingsFacet, () => kclPreferences),
    ])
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
  it('contributes commands without a command dispatcher and honors the visibility preference', async () => {
    const registry = new Registry()
    const owner = createSettingsExtension({
      files: factory({
        create: () => ({ exports: { operations: testFileOperations } }),
      }),
    })
    try {
      await registry.configure([
        owner,
        contribute(settingsFacet, () => commandBarPreferences),
        contribute(settingsFacet, () => kclPreferences),
      ])
      const context = registry
        .required(settingsService)
        .actor.getSnapshot().context
      const names = () =>
        registry.get(commandsFacet).map((command) => command.name)
      expect(names()).toContain('modeling.defaultUnit')
      context.commandBar.includeSettings.user = false
      expect(names()).toEqual([])
      context.commandBar.includeSettings.user = true
      expect(names()).toContain('modeling.defaultUnit')
      expect(context.fileOperations).toBe(testFileOperations)
      expect(registry.optional(commandSystemService)).toBeUndefined()
      expect(registry.optional(fileOperationsService)).toBeUndefined()
    } finally {
      await registry.dispose()
    }
  })
})
