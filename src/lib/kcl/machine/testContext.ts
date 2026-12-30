import type { Store } from '@src/machines/modelingSharedTypes'
import type { ModelingSessionInput } from '@src/lib/kcl/modeling/sessionController'
import type { CommandBar } from '@src/lib/commands/commandBar'
import type { EngineTestWorld } from '@src/test-setup/engineTestWorld'

/** These fixtures share one test execution between the controller, sketch and export. */
export function createTestModelingContext(
  systemDeps: Pick<
    ModelingSessionInput,
    'wasmInstance' | 'rustContext' | 'engineCommandManager' | 'machineManager'
  > & {
    kclManager: EngineTestWorld['kclManager']
    commandBar: CommandBar
  }
): ModelingSessionInput & { store: Store } {
  const { commandBar, kclManager, ...input } = systemDeps
  return {
    store: {},
    ...input,
    geometry: kclManager,
    sketchModel: kclManager,
    fields: kclManager,
    selectionEditor: kclManager,
    results: kclManager,
    sketchDocument: kclManager,
    captureOutput: () => () => true,
    output: kclManager,
    isCommandOpen: () => !(commandBar.phase.peek() === 'Closed'),
  }
}
