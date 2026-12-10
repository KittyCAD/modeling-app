import { signal } from '@preact/signals-core'
import {
  prepareContributions,
  type CommunityContributionAdapter,
} from '@src/lib/communityPlugins/contributions'
import { createPluginRuntime } from '@src/lib/communityPlugins/runtime'
import { compilePlugin } from '@src/lib/communityPlugins/source'
import { createCommunityDocumentAdapters } from '@src/lib/communityPlugins/documentContributions'
import { contribute, Facet, Registry } from 'plankton'
import { describe, expect, it, vi } from 'vitest'

describe('community contribution adapters', () => {
  it('lets a core feature adapt its own shape and guest callback', async () => {
    const source = await compilePlugin(`export default {
  metadata: {
    id: "custom",
    name: "Custom",
    apiVersion: 1,
    permissions: ["ui.notify"],
  },
  activate: zds => zds.contribute('example', { label: 'Custom feature', onSelect: () => zds.ui.notify('Selected') }),
}`)
    if (source instanceof Error) throw source
    const messages: string[] = []
    const runtime = await createPluginRuntime(
      source,
      new Set(['ui.notify']),
      (message) => messages.push(message)
    )
    if (runtime instanceof Error) throw runtime
    const entries = new Facet(
      'example.entries',
      (values: readonly { label: string; select: () => Error | undefined }[]) =>
        values
    )
    const adapter: CommunityContributionAdapter = {
      kind: 'example',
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
      if (items instanceof Error) throw items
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
      contributions: [{ kind: 'example', definition: {} }],
      hasCallback: () => false,
      observedPermissions: signal(new Map()),
      invoke: () => undefined,
      invokeData: () => ({ value: null }),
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
      kind: 'example',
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

  it('requires separate grants to run a document view automatically or edit its buffer', async () => {
    const plugin = `export default {
  metadata: {
    id: "viewer",
    name: "Viewer",
    apiVersion: 1,
    permissions: ["document.read", "document.runAutomatically", "document.write"],
  },
  activate: zds => zds.contribute('editorView', {
  id: 'view',
  title: 'View',
  matches: '.md',
  render: () => ({ pages: [] }),
  edit: { title: 'Replace text', run: () => ({ revision: '', changes: [] }) },
}),
}`
    const readOnly = await compilePlugin(plugin.replace(/^  edit:.*\n/m, ''))
    const editable = await compilePlugin(plugin)
    const automatic = await compilePlugin(
      plugin.replace(/^  edit:.*$/m, '  runAutomatically: true,')
    )
    const inline = await compilePlugin(
      plugin.replace(/^  edit:.*$/m, '  inlineEditing: true,')
    )
    if (readOnly instanceof Error) throw readOnly
    if (editable instanceof Error) throw editable
    if (automatic instanceof Error) throw automatic
    if (inline instanceof Error) throw inline
    const read = new Set(['document.read'])
    const adapters = createCommunityDocumentAdapters({
      capabilities: () => [],
      executors: vi.fn(),
      projects: () => undefined,
      markdownFiles: {
        projects: { current: signal(undefined) },
        operations: { current: signal(undefined) },
      },
    })
    const readRuntime = await createPluginRuntime(readOnly, read, vi.fn())
    const writeRuntime = await createPluginRuntime(editable, read, vi.fn())
    const automaticRuntime = await createPluginRuntime(automatic, read, vi.fn())
    const inlineRuntime = await createPluginRuntime(inline, read, vi.fn())
    if (readRuntime instanceof Error) throw readRuntime
    if (writeRuntime instanceof Error) throw writeRuntime
    if (automaticRuntime instanceof Error) throw automaticRuntime
    if (inlineRuntime instanceof Error) throw inlineRuntime
    try {
      expect(
        prepareContributions(
          readRuntime,
          readOnly.manifest,
          'test',
          read,
          adapters
        )
      ).toHaveLength(1)
      expect(
        prepareContributions(
          writeRuntime,
          editable.manifest,
          'test',
          read,
          adapters
        )
      ).toEqual(
        new Error('Permission denied for editor view edits: document.write')
      )
      expect(
        prepareContributions(
          automaticRuntime,
          automatic.manifest,
          'test',
          read,
          adapters
        )
      ).toEqual(
        new Error(
          'Permission denied for automatic editor view runs: document.runAutomatically'
        )
      )
      expect(
        prepareContributions(
          inlineRuntime,
          inline.manifest,
          'test',
          read,
          adapters
        )
      ).toEqual(
        new Error(
          'Permission denied for inline editor view edits: document.write'
        )
      )
    } finally {
      readRuntime.dispose()
      writeRuntime.dispose()
      automaticRuntime.dispose()
      inlineRuntime.dispose()
    }
  })
})
