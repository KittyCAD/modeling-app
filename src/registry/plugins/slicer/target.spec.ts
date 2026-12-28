import { runCommand } from '@src/lib/commands/operation'
import { signal } from '@preact/signals-core'
import { provide, plugins, Registry } from 'plankton'
import { expect, it, vi } from 'vitest'
import { openMachineTestView } from '@src/lib/kcl/machine/hostTestUtils'
import { createModelingEditor } from '@src/lib/kcl/modeling/document'
import { modelingViewContextsService } from '@src/lib/kcl/registry/contract'
import {
  commandSystemService,
  contextualCommandsService,
  commandsFacet,
} from '@src/registry/contracts/commands'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { exportCurrentPartToSlicer } from '@src/registry/plugins/slicer/exportCurrentPartToSlicer'
import slicer from '@src/registry/plugins/slicer'

vi.mock('@src/registry/plugins/slicer/exportCurrentPartToSlicer', () => ({
  exportCurrentPartToSlicer: vi.fn(),
}))

it('keeps slicer arguments bound to their original view until it closes', async () => {
  const registry = new Registry()
  const { owner, view, behavior, deps, commandEnv, dispose } =
    await openMachineTestView()
  const lifetime = new AbortController()
  const document = signal({
    editor: createModelingEditor(owner.model),
    output: {
      ast: owner.model.ast,
      currentFileName: owner.model.currentFileName,
      isExecutingSignal: owner.model.isExecutingSignal,
      hasErrors: owner.model.hasErrors,
      export: vi.fn(),
    },
    signal: lifetime.signal,
    selectionRanges: signal(owner.actor.selection.peek()),
  })
  try {
    await registry.configure([
      provide(commandSystemService, commandEnv.commands),
      provide(contextualCommandsService, commandEnv.contextualCommands),
      provide(fileOperationsService, deps.fileOperations),
      provide(
        modelingViewContextsService,
        signal(new Map([[behavior.view, { ...view.context, document }]]))
      ),
      slicer,
    ])
    const [plugin] = registry.get(plugins)
    await registry.required(plugin.service).enable()
    const [command] = registry.get(commandsFacet)
    owner.commandSource.activate()
    const prepared = command.prepare?.()
    if (!prepared) throw new Error('Missing slicer command for active view')
    commandEnv.contextualCommands.clear()
    expect(command.prepare?.()).toBeUndefined()
    const args = { slicer: 'cura' }
    await runCommand(prepared, args)
    expect(exportCurrentPartToSlicer).toHaveBeenCalledOnce()
    lifetime.abort()
    expect(await runCommand(prepared, args)).toBeInstanceOf(Error)
    expect(exportCurrentPartToSlicer).toHaveBeenCalledOnce()
  } finally {
    await registry.dispose()
    await dispose()
  }
})
