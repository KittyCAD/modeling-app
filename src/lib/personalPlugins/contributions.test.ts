import { createPersonalDocumentAdapters } from '@src/lib/personalPlugins/documentContributions'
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
  it('cannot use the renderer slot as a document edit handler', async () => {
    const source = await compilePlugin(`export default {
      metadata: {
        id: 'viewer', name: 'Viewer', apiVersion: 1,
        permissions: ['document.read', 'document.write'],
      },
      activate: zds => zds.contribute('editorView', {
        id: 'view', title: 'View', matches: '.md',
        render: () => ({ pages: [] }),
        edit: { title: 'Replace text', run: { callback: 0 } },
      }),
    }`)
    if (isErr(source)) throw source
    const grants = new Set(source.manifest.permissions.permissions)
    const runtime = await createPluginRuntime(
      runtimeAccess(source, grants),
      vi.fn()
    )
    if (isErr(runtime)) throw runtime
    try {
      const adapters = createPersonalDocumentAdapters({
        capabilities: () => [],
        executors: vi.fn(),
        projects: () => undefined,
      })
      expect(prepareContributions(runtime, 'test', adapters)).toEqual(
        new Error('Document handlers must be functions.')
      )
    } finally {
      runtime.dispose()
    }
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
    if (isErr(readOnly)) throw readOnly
    if (isErr(editable)) throw editable
    if (isErr(automatic)) throw automatic
    const read = new Set(['document.read'])
    const adapters = createPersonalDocumentAdapters({
      capabilities: () => [],
      executors: vi.fn(),
      projects: () => undefined,
    })
    const readRuntime = await createPluginRuntime(
      runtimeAccess(readOnly, read),
      vi.fn()
    )
    const writeRuntime = await createPluginRuntime(
      runtimeAccess(editable, read),
      vi.fn()
    )
    const automaticRuntime = await createPluginRuntime(
      runtimeAccess(automatic, read),
      vi.fn()
    )
    if (isErr(readRuntime)) throw readRuntime
    if (isErr(writeRuntime)) throw writeRuntime
    if (isErr(automaticRuntime)) throw automaticRuntime
    try {
      expect(prepareContributions(readRuntime, 'test', adapters)).toHaveLength(
        1
      )
      expect(prepareContributions(writeRuntime, 'test', adapters)).toEqual(
        new Error('Permission denied for editor view edits: document.write')
      )
      expect(prepareContributions(automaticRuntime, 'test', adapters)).toEqual(
        new Error(
          'Permission denied for automatic editor view runs: document.runAutomatically'
        )
      )
    } finally {
      readRuntime.dispose()
      writeRuntime.dispose()
      automaticRuntime.dispose()
    }
  })
})
