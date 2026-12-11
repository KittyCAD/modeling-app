import staticFactories from 'virtual:static-contributions'
import { createPluginRuntime } from '../core/plugin-runtime.ts'
import { createRegistry } from '../core/registry.ts'
import { demoAction } from '../plugins/demo/contributions.ts'
import { createDemoAction } from '../plugins/demo/controller.ts'
import { workspace } from './contract.ts'
import { extensionApi } from './extension-api.ts'
import { leaveAction } from './header.ts'
import { mountWorkspace } from './shell.ts'

export function mount(host: HTMLElement, leave: () => void) {
  const registry = createRegistry(workspace, staticFactories)
  const runtime = createPluginRuntime(extensionApi, registry.replaceLive)
  try {
    const layout = registry.read(workspace.layout)
    if (!layout) throw new Error('The workspace has no layout')
    const unmount = mountWorkspace(layout, registry, new Map([
      [leaveAction, { run: leave }],
      [demoAction, createDemoAction(runtime)],
    ]))

    host.replaceChildren(layout.root)
    layout.header.querySelector('button')?.focus()
    return () => {
      unmount()
      runtime.cancelPending()
      registry.dispose()
    }
  } catch (error) {
    registry.dispose()
    throw error
  }
}
