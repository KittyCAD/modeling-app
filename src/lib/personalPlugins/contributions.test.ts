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
      source,
      new Set(['ui.notify']),
      (message) => messages.push(message)
    )
    if (isErr(runtime)) throw runtime
    const entries = new Facet(
      'example.entries',
      (values: readonly { label: string; select: () => Error | undefined }[]) =>
        values
    )
    const adapter: PersonalContributionAdapter = {
      contract: 'command@1' as const,
      requiredPermissions: [],
      prepare: (value, { invoke }) => {
        if (
          !value ||
          typeof value !== 'object' ||
          !('label' in value) ||
          typeof value.label !== 'string' ||
          !('onSelect' in value) ||
          !value.onSelect ||
          typeof value.onSelect !== 'object' ||
          !('callback' in value.onSelect) ||
          typeof value.onSelect.callback !== 'number'
        )
          return new Error('Invalid example contribution')
        const label = value.label
        const callback = value.onSelect.callback
        return contribute(entries, () => ({
          label,
          select: () => invoke(callback),
        }))
      },
    }
    const registry = new Registry()
    try {
      const items = prepareContributions(
        runtime,
        source.manifest,
        'installation-1',
        new Set(['ui.notify']),
        [adapter]
      )
      if (isErr(items)) throw items
      const incompatible = {
        ...adapter,
        contract: 'command@2' as const,
        prepare: vi.fn(() => []),
      }
      expect(
        prepareContributions(
          runtime,
          source.manifest,
          'installation-1',
          new Set(['ui.notify']),
          [incompatible]
        )
      ).toBeInstanceOf(Error)
      expect(incompatible.prepare).not.toHaveBeenCalled()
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

  it('rejects unknown contribution kinds and checks grants before invoking an adapter', () => {
    const runtime = {
      contributions: [{ kind: 'command', definition: {} }],
      hasCallback: () => false,
      invoke: () => undefined,
      dispose: () => {},
    }
    const manifest = {
      id: 'test',
      name: 'Test',
      apiVersion: 1 as const,
      permissions: ['example.access'],
    }
    const prepare = vi.fn(() => [])
    const adapter = {
      contract: 'command@1' as const,
      requiredPermissions: ['example.access'],
      prepare,
    }
    expect(
      prepareContributions(runtime, manifest, 'test', new Set(), [])
    ).toBeInstanceOf(Error)
    expect(
      prepareContributions(runtime, manifest, 'test', new Set(), [adapter])
    ).toBeInstanceOf(Error)
    expect(prepare).not.toHaveBeenCalled()
  })
})
