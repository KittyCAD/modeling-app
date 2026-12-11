import staticExtensions from 'virtual:static-contributions'
import { computed, effect } from '@preact/signals-core'
import type { AuthService } from '../auth/contract.ts'
import { createAuthExtension } from '../auth/extension.ts'
import { zooIdentity } from '../auth/zoo.ts'
import '../auth/style.css'
import { contribute, factory } from '../core/architecture.ts'
import { createCloudLibrariesExtension } from '../cloud-libraries/extension.ts'
import { createRecentsExtension } from '../recents/extension.ts'
import type { Recents } from '../recents/model.ts'
import type { GlobalWorkspace } from '../layout/model.ts'
import { createPluginRuntime } from '../core/plugin-runtime.ts'
import { createRegistry } from '../core/registry.ts'
import { createWorkspaceCatalog } from '../layout/catalog.ts'
import { createLayoutExtension } from '../layout/extension.ts'
import { mountLayout } from '../layout/render.ts'
import '../layout/style.css'
import { createDemoControls } from '../plugins/demo/controller.ts'
import { workspace } from './contract.ts'
import { createSettings } from '../settings/settings.ts'
import { createControlCommands, mountControlDialogs } from './control-dialogs.ts'
import { createExtensionApi } from './extension-api.ts'
import { createLeaveControl } from './header.ts'
import { createLayoutControls } from './layout-controls.ts'
import type { WorkspaceLayoutState } from './layout-state.ts'
import { homebase } from './homebase.ts'
import { mountWorkspace } from './shell.ts'

const signedOutWorkspace: GlobalWorkspace = {
  id: 'signed-out', name: 'Signed out', scope: 'global',
  root: {
    kind: 'split', id: 'signed-out-split', orientation: 'horizontal', ratio: .5,
    first: { kind: 'area', id: 'recent-resources', areaType: 'recent-resources' },
    second: { kind: 'area', id: 'sign-in', areaType: 'sign-in' },
  },
}

export function mount(host: HTMLElement, {
  leave,
  layout: layoutState,
  copyFullShareLink,
  auth,
  recents,
}: {
  leave: () => void
  layout: WorkspaceLayoutState
  copyFullShareLink: () => Promise<void>
  auth: AuthService
  recents: Recents
}) {
  const settings = createSettings()
  const guest = computed(() => auth.state.value.status === 'signed-in' ? undefined : signedOutWorkspace)
  const catalog = createWorkspaceCatalog(undefined, guest, homebase)
  let report: (error: unknown) => void = () => {}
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
    createLayoutExtension(catalog),
    createCloudLibrariesExtension(auth),
    createRecentsExtension(recents),
    factory({
      create: () => ({ exports: undefined, items: [contribute(workspace.identityProviders, zooIdentity)] }),
    }),
    createAuthExtension(auth, () => registry.read(workspace.identityProviders), (error) => report(error)),
    createLayoutControls(layoutState, copyFullShareLink),
    createLeaveControl(leave),
  ])

  const stopHomebase = effect(() => {
    if (auth.state.value.status === 'signed-in') catalog.openDefault()
  })
  let unmountLayout: (() => void) | undefined
  let unmountShell: (() => void) | undefined
  try {
    const layout = registry.read(workspace.layout)
    if (!layout) throw new Error('The workspace has no layout')
    unmountShell = mountWorkspace(layout, registry, layoutState, settings)
    report = (error) => {
      layout.notice.textContent = error instanceof Error ? error.message : String(error)
      layout.notice.hidden = false
    }
    unmountLayout = mountLayout(layout.layoutHost, catalog, registry.observe(workspace.areaTypes), report)
    controls = mountControlDialogs(layout.root, layout.notice, registry, settings)

    host.replaceChildren(layout.root)
    layout.header.querySelector('button')?.focus()
    return () => {
      stopHomebase()
      controls?.dispose()
      unmountLayout?.()
      unmountShell?.()
      runtime.cancelPending()
      auth.cancel()
      registry.dispose()
    }
  } catch (error) {
    stopHomebase()
    controls?.dispose()
    unmountLayout?.()
    unmountShell?.()
    registry.dispose()
    throw error
  }
}
