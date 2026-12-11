import staticFactories from 'virtual:static-contributions'
import { createPluginRuntime } from '../core/plugin-runtime.ts'
import { createRegistry } from '../core/registry.ts'
import { createDemoControls } from '../plugins/demo/controller.ts'
import { workspace } from './contract.ts'
import { extensionApi } from './extension-api.ts'
import { createLeaveControl } from './header.ts'
import { createLayoutControls } from './layout-controls.ts'
import type { WorkspaceLayoutState } from './layout-state.ts'
import { mountWorkspace } from './shell.ts'

export function mount(host: HTMLElement, {
  leave,
  layout: layoutState,
  copyFullShareLink,
}: {
  leave: () => void
  layout: WorkspaceLayoutState
  copyFullShareLink: () => Promise<void>
}) {
  const runtime = createPluginRuntime(extensionApi, (id, factory) => {
    registry.replaceLive(id, factory)
  })
  const registry = createRegistry(workspace, [
    ...staticFactories,
    createDemoControls(runtime),
    createLayoutControls(layoutState, copyFullShareLink),
    createLeaveControl(leave),
  ])

  try {
    const layout = registry.read(workspace.layout)
    if (!layout) throw new Error('The workspace has no layout')
    const unmount = mountWorkspace(layout, registry, layoutState)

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
