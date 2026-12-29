import { runtimeAccess } from '@src/lib/personalPlugins/testCommand'
import { PluginCallback } from '@src/lib/personalPlugins/runtime'
import {
  type PersonalContributionAdapter,
  prepareContributions,
} from '@src/lib/personalPlugins/registry/contributions'
import { createPluginRuntime } from '@src/lib/personalPlugins/runtime'
import { compilePlugin } from '@src/lib/personalPlugins/source'
import { isErr } from '@src/lib/trap'
import { contribute, Facet, Registry } from 'plankton'
import { describe, expect, it, vi } from 'vitest'

describe('personal contribution adapters', () => {
  it('lets a core feature adapt its own shape and guest callback', async () => {
    const source = await compilePlugin(`export default {
  metadata: {
    id: "custom",
    name: "Custom",
    apiVersion: 1,
    permissions: ["ui.notify"],
  },
  activate: zds => zds.contribute('command', { label: 'Custom feature', onSelect: () => zds.ui.notify('Selected') }),
}`)
    if (isErr(source)) throw source
    const messages: string[] = []
    const runtime = await createPluginRuntime(
      runtimeAccess(source),
      (message) => messages.push(message)
    )
    if (isErr(runtime)) throw runtime
    const entries = new Facet(
      'example.entries',
      (values: readonly { label: string; select: () => Error | undefined }[]) =>
        values
    )
    const adapter: PersonalContributionAdapter = {
      contract: 'command@1',
      requiredPermissions: [],
      prepare: (value) => {
        if (
          !value ||
          typeof value !== 'object' ||
          !('label' in value) ||
          typeof value.label !== 'string' ||
          !('onSelect' in value) ||
          !(value.onSelect instanceof PluginCallback)
        )
          return new Error('Invalid example contribution')
        const label = value.label
        const select = value.onSelect.invoke
        return contribute(entries, () => ({
          label,
          select,
        }))
      },
    }
    const registry = new Registry()
    try {
      const items = prepareContributions(runtime, 'installation-1', [adapter])
      if (isErr(items)) throw items
      expect(
        prepareContributions(runtime, 'installation-1', [])
      ).toBeInstanceOf(Error)
      await registry.configure(items)
      const [entry] = registry.get(entries)
      expect(entry.label).toBe('Custom feature')
      expect(entry.select()).toBeUndefined()
      expect(messages).toEqual(['Selected'])
    } finally {
      await registry.dispose()
      runtime.dispose()
    }
  })

  it('checks effective grants before invoking an adapter', async () => {
    const source = await compilePlugin(`export default {
      metadata: {id:'test',name:'Test',apiVersion:1,permissions:[]},
      activate() {}
    }`)
    if (isErr(source)) throw source
    const prepare = vi.fn(() => [])
    expect(
      prepareContributions(
        {
          source,
          pluginName: source.manifest.name,
          allows: runtimeAccess(source, new Set(['ui.notify'])).allows,
          contributions: [{ kind: 'command', definition: {} }],
          dispose: () => {},
        },
        'test',
        [{ contract: 'command@1', requiredPermissions: ['ui.notify'], prepare }]
      )
    ).toBeInstanceOf(Error)
    expect(prepare).not.toHaveBeenCalled()
  })
})
