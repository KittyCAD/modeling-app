import { appHeaderEndItemsFacet } from '@src/lib/appHeader/registry/contract'
import { areaChoices } from '@src/lib/workspaces/matching'
import {
  workspaceAreasFacet,
  workspaceDefinitionsFacet,
} from '@src/lib/workspaces/registry/contract'
import { commandsFacet } from '@src/registry/contracts/commands'
import { settingsFacet } from '@src/registry/contracts/settings'
import { plugins, Registry } from 'plankton'
import { describe, expect, it, vi } from 'vitest'

describe('Version history preview plugin', () => {
  it('enhances the existing Area and preserves the project history reader when the plugin is switched off', async () => {
    vi.stubEnv('VERCEL_ENV', 'preview')
    const registry = new Registry()
    try {
      const { default: extension } = await import(
        '@src/lib/versionControl/registry'
      )
      await registry.configure([extension])
      const [plugin] = registry.get(plugins)
      expect(plugin).toMatchObject({
        id: 'versionHistory',
        title: 'Version history',
      })
      const toggle = registry.required(plugin.service)
      const check = () => {
        expect(toggle.active.value).toBe(true)
        expect(registry.get(appHeaderEndItemsFacet).map((i) => i.id)).toEqual([
          'versionHistory.open',
        ])
        expect(registry.get(commandsFacet)).toMatchObject([
          { name: 'Version history', id: 'zds.history.open' },
        ])
        const items = registry.get(workspaceAreasFacet)
        expect(items).toMatchObject([
          {
            id: 'versionControl.history',
            label: 'Version history',
            scope: 'project',
          },
        ])
        expect(areaChoices(items, 'project', []).choices).toHaveLength(1)
        expect(areaChoices(items, 'global', []).choices).toHaveLength(1)
        expect(
          registry
            .get(workspaceDefinitionsFacet)
            .map((item) => item.workspace.defaultScope)
        ).toEqual(['global', 'project'])
      }
      check()
      await toggle.disable()
      expect(registry.get(appHeaderEndItemsFacet)).toEqual([])
      expect(registry.get(commandsFacet)).toEqual([])
      const basic = registry.get(workspaceAreasFacet)
      expect(basic).toMatchObject([{ id: 'versionControl.history' }])
      expect(areaChoices(basic, 'project', []).choices).toHaveLength(1)
      expect(areaChoices(basic, 'global', []).choices).toHaveLength(0)
      expect(registry.get(workspaceDefinitionsFacet)).toEqual([])
      expect(
        registry.get(settingsFacet).plugins.versionHistory.createSetting()
          .default
      ).toBe(true)
      await toggle.enable()
      check()
    } finally {
      vi.unstubAllEnvs()
      await registry.dispose()
    }
  })
})
