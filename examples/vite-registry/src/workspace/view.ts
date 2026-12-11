import staticExtensions from 'virtual:static-contributions'
import { createPluginRuntime } from '../core/plugin-runtime.ts'
import { createRegistry } from '../core/registry.ts'
import { createDemoControls } from '../plugins/demo/controller.ts'
import { workspace } from './contract.ts'
import { createSettings } from '../settings/settings.ts'
import { createControlCommands, mountControlDialogs } from './control-dialogs.ts'
import { createExtensionApi } from './extension-api.ts'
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
  const settings = createSettings()
  const api = createExtensionApi(settings)
  let controls: ReturnType<typeof mountControlDialogs> | undefined
  const runtime = createPluginRuntime(api, (id, factory) => {
    registry.replaceLive(id, factory)
  })
  const registry = createRegistry(workspace, [
    ...staticExtensions.map(({ activate }) => activate(api)),
    createControlCommands({
      togglePalette: () => controls?.togglePalette(),
      openSettings: () => controls?.openSettings(),
    }),
    createDemoControls(runtime),
    createLayoutControls(layoutState, copyFullShareLink),
    createLeaveControl(leave),
  ])

  try {
    const layout = registry.read(workspace.layout)
    if (!layout) throw new Error('The workspace has no layout')
    const unmount = mountWorkspace(layout, registry, layoutState, settings)
    controls = mountControlDialogs(layout.root, layout.notice, registry, settings)

    host.replaceChildren(layout.root)
    layout.header.querySelector('button')?.focus()
    return () => {
      controls?.dispose()
      unmount()
      runtime.cancelPending()
      registry.dispose()
    }
  } catch (error) {
    controls?.dispose()
    registry.dispose()
    throw error
  }
}
